import { z } from "zod";

/**
 * Formato do arquivo de backup.
 *
 * Um backup e a coisa que so se descobre estar errada no pior dia possivel.
 * Por isso o arquivo carrega tudo o que a restauracao precisa saber SOBRE SI
 * MESMO, em texto puro, antes do primeiro byte cifrado:
 *
 *   NEXORABK1\n
 *   {"formato":1,"criadoEm":"...","migrations":[...],...}\n
 *   <corpo cifrado em AES-256-GCM><tag de 16 bytes>
 *
 * O cabecalho e legivel sem a chave DE PROPOSITO. Quem tem o arquivo e nao tem
 * a senha precisa conseguir responder "de quando e este backup? de qual
 * instalacao? de qual versao do schema?" - senao a unica forma de escolher
 * entre tres arquivos e tentar restaurar os tres. O cabecalho nao contem dado
 * de negocio: nome de cliente, valor e documento estao todos do lado cifrado.
 *
 * O cabecalho entra no calculo da autenticacao (AAD do GCM), entao trocar o
 * conteudo de um backup pelo de outro - ou mentir sobre a versao do schema -
 * quebra a verificacao em vez de produzir uma restauracao silenciosamente
 * errada.
 */

export const MAGIA = "NEXORABK1";
export const FORMATO_ATUAL = 1;
/** AES-GCM: 12 bytes e o tamanho recomendado, e o unico que nao exige rehash. */
export const TAMANHO_IV = 12;
export const TAMANHO_TAG = 16;
export const TAMANHO_SAL = 16;

/**
 * Uma migration aplicada no momento do backup.
 *
 * O checksum viaja junto do nome porque nome igual nao significa conteudo
 * igual: uma migration editada depois de aplicada - o que o runner ja proibe -
 * produziria um schema diferente com o mesmo nome, e a restauracao carregaria
 * dados numa estrutura que nao e a deles.
 */
export const migracaoAplicadaSchema = z.object({
  name: z.string().min(1),
  checksum: z.string().min(1),
});
export type MigracaoAplicada = z.infer<typeof migracaoAplicadaSchema>;

export const cabecalhoSchema = z.object({
  formato: z.literal(FORMATO_ATUAL),
  criadoEm: z.string().refine((v) => !Number.isNaN(Date.parse(v)), "data ISO invalida"),
  /** Codigo da instalacao de origem. Restaurar noutra instalacao e permitido, e avisado. */
  instalacao: z.string().min(1),
  /** Versao do kernel que gerou. Restauracao para versao POSTERIOR e suportada. */
  versaoApp: z.string().min(1),
  /** O schema exato ao qual estes dados pertencem. */
  migrations: z.array(migracaoAplicadaSchema),
  /**
   * O que ha no corpo. Hoje so `pg_dump` no formato custom, SEM schema: o
   * schema vem das migrations, e e o que torna possivel restaurar num banco
   * vazio de uma versao mais nova - aplica-se ate a migration registrada aqui,
   * carregam-se os dados, e so entao seguem as migrations mais recentes.
   */
  conteudo: z.literal("pg_dump-custom-data-only"),
  kdf: z.object({
    algoritmo: z.literal("scrypt"),
    /** Custo de CPU e memoria. Guardado para que um backup antigo continue abrindo. */
    N: z.number().int().positive(),
    r: z.number().int().positive(),
    p: z.number().int().positive(),
    sal: z.string().min(1),
  }),
  cifra: z.object({
    algoritmo: z.literal("aes-256-gcm"),
    iv: z.string().min(1),
  }),
});
export type CabecalhoDeBackup = z.infer<typeof cabecalhoSchema>;

/** O cabecalho como ele viaja: uma linha de JSON, sem espacos, em UTF-8. */
export function serializarCabecalho(cabecalho: CabecalhoDeBackup): Buffer {
  return Buffer.from(`${MAGIA}\n${JSON.stringify(cabecalho)}\n`, "utf8");
}

export type LeituraDeCabecalho =
  | { readonly ok: true; readonly cabecalho: CabecalhoDeBackup; readonly offset: number }
  | { readonly ok: false; readonly motivo: MotivoDeRecusa; readonly detalhe?: string };

export type MotivoDeRecusa =
  | "nao_e_backup_nexora"
  | "formato_desconhecido"
  | "cabecalho_truncado"
  | "cabecalho_ilegivel"
  | "cabecalho_invalido";

/**
 * Le o cabecalho de um pedaco inicial do arquivo.
 *
 * Recebe apenas o comeco, e nao o arquivo inteiro, porque um backup pode ter
 * gigabytes e a pergunta "de quando e este arquivo?" nao pode exigir le-lo
 * todo. `offset` diz onde o corpo cifrado comeca.
 *
 * Recusa por motivo TIPADO, e nao por excecao com texto: quem chama precisa
 * distinguir "isto nao e um backup" de "isto e um backup de uma versao que eu
 * nao conheco" - a segunda pede atualizar o sistema, a primeira pede outro
 * arquivo.
 */
export function lerCabecalho(inicio: Buffer): LeituraDeCabecalho {
  const primeiraQuebra = inicio.indexOf(0x0a);
  if (primeiraQuebra === -1) return { ok: false, motivo: "cabecalho_truncado" };

  const magia = inicio.subarray(0, primeiraQuebra).toString("utf8");
  if (magia !== MAGIA) {
    // Um formato futuro comeca com outra magia. Distinguir os dois evita
    // mandar alguem procurar o arquivo certo quando o arquivo esta certo e o
    // sistema e que esta velho.
    return magia.startsWith("NEXORABK")
      ? { ok: false, motivo: "formato_desconhecido", detalhe: magia }
      : { ok: false, motivo: "nao_e_backup_nexora" };
  }

  const segundaQuebra = inicio.indexOf(0x0a, primeiraQuebra + 1);
  if (segundaQuebra === -1) return { ok: false, motivo: "cabecalho_truncado" };

  let cru: unknown;
  try {
    cru = JSON.parse(inicio.subarray(primeiraQuebra + 1, segundaQuebra).toString("utf8"));
  } catch {
    return { ok: false, motivo: "cabecalho_ilegivel" };
  }

  const analisado = cabecalhoSchema.safeParse(cru);
  if (!analisado.success) {
    return {
      ok: false,
      motivo: "cabecalho_invalido",
      detalhe: analisado.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "),
    };
  }

  return { ok: true, cabecalho: analisado.data, offset: segundaQuebra + 1 };
}

/**
 * O que autentica o corpo.
 *
 * O cabecalho INTEIRO, como bytes, entra como dado adicional autenticado do
 * GCM. Consequencia pratica: nao da para pegar o corpo de um backup e cola-lo
 * sob o cabecalho de outro - a verificacao falha em vez de restaurar dados de
 * ontem dizendo que sao de hoje.
 */
export function dadosAutenticados(cabecalho: CabecalhoDeBackup): Buffer {
  return Buffer.from(JSON.stringify(cabecalho), "utf8");
}
