import { createReadStream } from "node:fs";
import { open, rename, rm, stat } from "node:fs/promises";
import { pipeline } from "node:stream/promises";
import { Writable } from "node:stream";
import { sql } from "drizzle-orm";
import { createDatabase, createPool, type Database } from "../persistence/db.js";
import {
  CUSTO_PADRAO,
  cifrador,
  decifrador,
  derivarChave,
  ivDoCabecalho,
  novosParametros,
  parametrosDoCabecalho,
} from "./cifra.js";
import { SeparadorDeTag, anexarTag } from "./fluxos.js";
import {
  FORMATO_ATUAL,
  cabecalhoSchema,
  dadosAutenticados,
  lerCabecalho,
  serializarCabecalho,
  type CabecalhoDeBackup,
  type LeituraDeCabecalho,
  type MigracaoAplicada,
} from "./format.js";
import { FERRAMENTAS_PADRAO, rodar, type Ferramentas } from "./postgres.js";

/**
 * Backup, verificacao e restauracao.
 *
 * Tres regras moldam tudo aqui:
 *
 * 1. **Backup configurado nao e backup valido.** A diferenca so aparece no dia
 *    em que ele e necessario, e nesse dia ja e tarde. Por isso `verificar`
 *    existe como operacao de primeira classe, roda no CI e pode - deve - rodar
 *    depois de todo backup agendado.
 * 2. **Os dados sao do cliente.** Nada aqui depende de estado de licenca, e
 *    nao ha chave mestra: quem tem a senha abre o arquivo, quem nao tem nao
 *    abre, inclusive o fabricante.
 * 3. **Nunca sobrescrever em silencio.** Restaurar por cima de um banco com
 *    dados e a operacao mais destrutiva do produto; ela exige um banco vazio, e
 *    recusa em vez de decidir sozinha.
 */

export interface Origem {
  /** URL de conexao. Nunca vai para a linha de comando (ver `postgres.ts`). */
  readonly databaseUrl: string;
}

export interface OpcoesDeBackup extends Origem {
  readonly destino: string;
  readonly senha: string;
  readonly instalacao: string;
  readonly versaoApp: string;
  readonly migrations: readonly MigracaoAplicada[];
  readonly ferramentas?: Ferramentas;
  /** Sobrescrever custo do scrypt. Existe para teste; producao usa o padrao. */
  readonly custo?: { N: number; r: number; p: number };
}

export interface ResultadoDeBackup {
  readonly arquivo: string;
  readonly bytes: number;
  readonly cabecalho: CabecalhoDeBackup;
}

/**
 * Variaveis de conexao a partir da URL.
 *
 * A senha vai por AMBIENTE, nunca em argumento: `ps` de qualquer usuario da
 * maquina mostraria a linha de comando inteira, com a senha do banco, para
 * quem estivesse olhando na hora do backup.
 */
export function ambienteDeConexao(databaseUrl: string): NodeJS.ProcessEnv {
  const url = new URL(databaseUrl);
  const ambiente: NodeJS.ProcessEnv = {
    PGHOST: decodeURIComponent(url.hostname),
    PGPORT: url.port || "5432",
    PGDATABASE: decodeURIComponent(url.pathname.replace(/^\//, "")),
  };
  if (url.username) ambiente.PGUSER = decodeURIComponent(url.username);
  if (url.password) ambiente.PGPASSWORD = decodeURIComponent(url.password);
  return ambiente;
}

/** As migrations aplicadas neste banco, para o cabecalho do backup. */
export async function migracoesAplicadas(db: Database): Promise<MigracaoAplicada[]> {
  const { rows } = await db.execute<{ id: string; checksum: string }>(
    sql`SELECT id, checksum FROM nexora_migrations ORDER BY id`,
  );
  return rows.map((r) => ({ name: r.id, checksum: r.checksum }));
}

/**
 * Tira um backup.
 *
 * `--data-only`: o schema vem das migrations, e e isso que torna possivel
 * restaurar num sistema de versao POSTERIOR - aplica-se ate a migration
 * registrada no cabecalho, carregam-se os dados, e so entao seguem as
 * migrations mais novas. Um dump com schema fixaria o backup na versao em que
 * foi tirado.
 *
 * `--no-owner --no-privileges`: os papeis sao criados pela instalacao de
 * destino, e podem ter outros nomes. Carregar dono e concessao de outra
 * maquina falharia na restauracao ou, pior, recriaria uma configuracao de
 * permissao que ninguem revisou.
 */
export async function criarBackup(opcoes: OpcoesDeBackup): Promise<ResultadoDeBackup> {
  const ferramentas = opcoes.ferramentas ?? FERRAMENTAS_PADRAO;
  const custo = opcoes.custo ?? CUSTO_PADRAO;
  const { sal, iv } = novosParametros();

  const cabecalho: CabecalhoDeBackup = cabecalhoSchema.parse({
    formato: FORMATO_ATUAL,
    criadoEm: new Date().toISOString(),
    instalacao: opcoes.instalacao,
    versaoApp: opcoes.versaoApp,
    migrations: [...opcoes.migrations],
    conteudo: "pg_dump-custom-data-only",
    kdf: { algoritmo: "scrypt", N: custo.N, r: custo.r, p: custo.p, sal: sal.toString("base64") },
    cifra: { algoritmo: "aes-256-gcm", iv: iv.toString("base64") },
  });

  const chave = await derivarChave(opcoes.senha, { ...custo, sal });
  const cifra = cifrador(chave, iv, cabecalho);

  // Publicacao ATOMICA. O arquivo cresce sob outro nome e so recebe o nome
  // final quando o `pg_dump` sai com zero.
  //
  // Sem isto, um `pg_dump` que morre no meio - conexao perdida, disco da origem
  // com defeito - deixava um backup COMPLETO e VALIDO com metade dos dados: o
  // `stdout` do filho fecha normalmente, o `pipe` encerra a cifra, o flush
  // grava a tag do GCM, e o arquivo passa em `verificar` dizendo "integro",
  // porque a integridade criptografica de fato esta correta. No laco do
  // agendamento o erro virava uma linha de log e o arquivo truncado ficava na
  // pasta contando como o mais recente - empurrando um backup bom para fora da
  // retencao. E exatamente o desfecho que este modulo existe para impedir.
  const parcial = `${opcoes.destino}.parcial`;
  // `rm` antes de abrir e `wx` (`O_CREAT|O_EXCL`) ao abrir: o `rm` apaga o LINK,
  // e nao o alvo dele, e o `O_EXCL` recusa se alguem recriar no meio - em vez de
  // seguir um link simbolico plantado na pasta de backup e escrever por cima do
  // que estiver do outro lado.
  await rm(parcial, { force: true });
  const alca = await open(parcial, "wx", 0o600);
  const arquivo = alca.createWriteStream();
  await new Promise<void>((ok, falhou) => {
    arquivo.write(serializarCabecalho(cabecalho), (e) => (e ? falhou(e) : ok()));
  });

  try {
    await Promise.all([
      rodar(
        ferramentas.pgDump,
        [
          "--format=custom",
          "--data-only",
          "--no-owner",
          "--no-privileges",
          "--compress=6",
          // O historico de migrations pertence a instalacao de DESTINO, e nao ao
          // arquivo. Leva-lo junto colidiria com as linhas que a preparacao do
          // schema acabou de gravar e, pior, restaurar num sistema mais novo
          // registraria um historico incompleto - o destino passaria a acreditar
          // que nunca aplicou as migrations mais recentes. Qual schema estes
          // dados pertencem ja esta dito no cabecalho.
          "--exclude-table=nexora_migrations",
        ],
        { saida: cifra, ambiente: ambienteDeConexao(opcoes.databaseUrl) },
      ),
      pipeline(cifra, anexarTag(cifra), arquivo),
    ]);
  } catch (e) {
    // Destruir antes de apagar: se a falha veio do `pg_dump`, o `pipeline` pode
    // ainda estar escrevendo, e apagar debaixo dele deixaria bytes indo para um
    // inode sem nome ate o processo sair.
    cifra.destroy();
    arquivo.destroy();
    await rm(parcial, { force: true });
    throw e;
  }

  await rename(parcial, opcoes.destino);
  const { size } = await stat(opcoes.destino);
  return { arquivo: opcoes.destino, bytes: size, cabecalho };
}

/**
 * Le so o cabecalho, sem senha e sem ler o arquivo inteiro.
 *
 * Responde "de quando e este backup, de qual instalacao e de qual schema" para
 * quem esta olhando uma pasta com trinta arquivos. Sem isto, escolher entre
 * eles exigiria tentar restaurar cada um.
 */
export async function lerMetadados(caminho: string): Promise<LeituraDeCabecalho> {
  const arquivo = await open(caminho, "r");
  try {
    // 64 KiB cobre um cabecalho com centenas de migrations com folga; ler o
    // arquivo todo para pegar duas linhas seria absurdo num backup de GBs.
    const inicio = Buffer.alloc(64 * 1024);
    const { bytesRead } = await arquivo.read(inicio, 0, inicio.length, 0);
    return lerCabecalho(inicio.subarray(0, bytesRead));
  } finally {
    await arquivo.close();
  }
}

export type ResultadoDeVerificacao =
  | { readonly ok: true; readonly cabecalho: CabecalhoDeBackup; readonly bytesDeDados: number }
  | { readonly ok: false; readonly motivo: MotivoDeFalha; readonly detalhe?: string };

export type MotivoDeFalha =
  "cabecalho" | "senha_ou_arquivo_alterado" | "arquivo_truncado" | "leitura";

/**
 * Verifica o arquivo sem escrever nada.
 *
 * Decifra tudo e confere a tag do GCM. Isso responde tres perguntas de uma vez:
 * a senha e esta, o arquivo nao foi corrompido, e o cabecalho nao foi trocado -
 * porque ele entra na autenticacao.
 *
 * O que NAO responde: se os dados restaurados formam um banco coerente. Essa e
 * a pergunta de `verificarRestaurando`, que so tem uma resposta honesta -
 * restaurar de verdade, num banco temporario.
 */
export async function verificarBackup(
  caminho: string,
  senha: string,
): Promise<ResultadoDeVerificacao> {
  const meta = await lerMetadados(caminho);
  if (!meta.ok) return { ok: false, motivo: "cabecalho", detalhe: meta.motivo };

  const chave = await derivarChave(senha, parametrosDoCabecalho(meta.cabecalho));
  const decifra = decifrador(chave, ivDoCabecalho(meta.cabecalho), meta.cabecalho);
  const separador = new SeparadorDeTag();

  let bytesDeDados = 0;
  const contador = new Writable({
    write(pedaco: Buffer, _c, pronto) {
      bytesDeDados += pedaco.length;
      pronto();
    },
  });

  try {
    await pipeline(
      createReadStream(caminho, { start: meta.offset }),
      separador,
      async function* (fonte) {
        for await (const pedaco of fonte) yield pedaco;
        // A tag so e conhecida no fim do fluxo, e precisa ser informada antes
        // do `final()` que o `pipeline` dispara ao encerrar a decifragem.
        decifra.setAuthTag(separador.tag);
      },
      decifra,
      contador,
    );
  } catch (e) {
    const mensagem = e instanceof Error ? e.message : String(e);
    if (mensagem.includes("truncado")) {
      return { ok: false, motivo: "arquivo_truncado", detalhe: mensagem };
    }
    // O Node nao distingue "senha errada" de "arquivo alterado": nos dois casos
    // a tag nao confere. Dizer as duas coisas e mais honesto do que escolher
    // uma - e a acao de quem le e a mesma: conferir a senha e a origem.
    if (/auth|tag|decrypt/i.test(mensagem)) {
      return { ok: false, motivo: "senha_ou_arquivo_alterado", detalhe: mensagem };
    }
    return { ok: false, motivo: "leitura", detalhe: mensagem };
  }

  return { ok: true, cabecalho: meta.cabecalho, bytesDeDados };
}

/**
 * Decifra para um arquivo temporario, ja verificado.
 *
 * Duas etapas em vez de uma, e de proposito: a tag do GCM so pode ser conferida
 * depois do ultimo byte, entao alimentar o `pg_restore` direto do fluxo
 * decifrado significaria escrever no banco dados que ainda nao foram
 * autenticados - e descobrir a corrupcao com metade da restauracao feita.
 *
 * O preco dessa escolha e este arquivo: o dump EM CLARO de toda a base do
 * cliente, no disco, enquanto o `pg_restore` o le. Por isso ele nasce com
 * `O_CREAT|O_EXCL` e modo 600, e nao com `createWriteStream`, que aplica o modo
 * apenas quando CRIA - com o caminho ja existente, ou sendo um link simbolico,
 * ele abriria o que estivesse la, mantendo a permissao que estivesse la.
 */
async function decifrarPara(
  caminho: string,
  senha: string,
  destino: string,
): Promise<CabecalhoDeBackup> {
  const meta = await lerMetadados(caminho);
  if (!meta.ok)
    throw new Error(`backup ilegivel (${meta.motivo}${meta.detalhe ? `: ${meta.detalhe}` : ""})`);

  const chave = await derivarChave(senha, parametrosDoCabecalho(meta.cabecalho));
  const decifra = decifrador(chave, ivDoCabecalho(meta.cabecalho), meta.cabecalho);
  const separador = new SeparadorDeTag();

  // Apaga o LINK, se houver, e recusa se alguem recriar entre uma coisa e
  // outra: o caminho e previsivel, e a pasta de backup costuma ser compartilhada.
  await rm(destino, { force: true });
  const alca = await open(destino, "wx", 0o600);

  await pipeline(
    createReadStream(caminho, { start: meta.offset }),
    separador,
    async function* (fonte) {
      for await (const pedaco of fonte) yield pedaco;
      decifra.setAuthTag(separador.tag);
    },
    decifra,
    alca.createWriteStream(),
  );

  return meta.cabecalho;
}

export class BancoNaoVazioError extends Error {
  constructor(readonly tabelas: readonly string[]) {
    super(
      "o banco de destino já tem dados (" +
        tabelas.slice(0, 5).join(", ") +
        (tabelas.length > 5 ? `, e mais ${tabelas.length - 5}` : "") +
        "). Restaurar por cima apagaria ou misturaria o que está lá; " +
        "crie um banco novo, restaure nele e faca a troca.",
    );
    this.name = "BancoNaoVazioError";
  }
}

/**
 * O destino precisa estar vazio.
 *
 * "Vazio" e literal: nenhuma tabela em `public` alem da tabela de controle das
 * migrations - que pode existir num banco recem-preparado. Uma regra mais
 * frouxa - "vazio se as tabelas nao tiverem linhas" - deixaria passar um banco
 * com schema de OUTRA versao, e os dados chegariam numa estrutura que nao e a
 * deles.
 */
async function exigirBancoVazio(databaseUrl: string): Promise<void> {
  const pool = createPool(databaseUrl, 1);
  try {
    const db = createDatabase(pool);
    const { rows } = await db.execute<{ tabela: string }>(sql`
      SELECT tablename AS tabela
      FROM pg_tables
      WHERE schemaname = 'public' AND tablename <> 'nexora_migrations'
      ORDER BY tablename
    `);
    if (rows.length > 0) throw new BancoNaoVazioError(rows.map((r) => r.tabela));
  } finally {
    await pool.end();
  }
}

export interface OpcoesDeRestauracao extends Origem {
  readonly arquivo: string;
  readonly senha: string;
  /** Onde o dump decifrado fica enquanto o `pg_restore` o le. */
  readonly temporario: string;
  readonly ferramentas?: Ferramentas;
  /**
   * Aplica o schema ate o estado que o backup registra. Chamado ANTES de
   * carregar os dados; quem chama decide como (o runner de migrations vive
   * noutra camada, e o backup nao precisa conhece-lo).
   */
  readonly prepararSchema: (migrations: readonly MigracaoAplicada[]) => Promise<void>;
  /** Migrations mais novas, aplicadas DEPOIS dos dados. Opcional. */
  readonly concluirSchema?: () => Promise<void>;
}

export interface ResultadoDeRestauracao {
  /** O cabecalho do arquivo restaurado: de quando, de qual instalacao, de qual schema. */
  readonly cabecalho: CabecalhoDeBackup;
}

/**
 * Restaura num banco VAZIO.
 *
 * A exigencia de banco vazio nao e conservadorismo: restaurar por cima de dados
 * existentes ou apaga o que estava la, ou mistura duas realidades num banco so.
 * As duas sao piores do que uma recusa - e quem realmente quer substituir uma
 * base tem um caminho explicito: criar outro banco, restaurar nele, e trocar.
 *
 * A ordem importa. Schema ate o estado do backup, dados, e so entao as
 * migrations mais novas: aplicar tudo antes faria uma migration que transforma
 * dados rodar contra tabelas vazias, e o dado chegaria depois, sem a
 * transformacao.
 */
export async function restaurarBackup(
  opcoes: OpcoesDeRestauracao,
): Promise<ResultadoDeRestauracao> {
  const ferramentas = opcoes.ferramentas ?? FERRAMENTAS_PADRAO;
  const ambiente = ambienteDeConexao(opcoes.databaseUrl);

  await exigirBancoVazio(opcoes.databaseUrl);

  try {
    const cabecalho = await decifrarPara(opcoes.arquivo, opcoes.senha, opcoes.temporario);

    await opcoes.prepararSchema(cabecalho.migrations);

    await rodar(
      ferramentas.pgRestore,
      [
        // O `pg_restore` exige o destino explicito - ele nao assume `PGDATABASE`
        // como o `pg_dump` faz. So o NOME vai na linha de comando; host, usuario
        // e senha continuam no ambiente, longe do `ps`.
        `--dbname=${ambiente.PGDATABASE ?? ""}`,
        "--data-only",
        // Uma transacao so: um erro no meio nao deixa metade dos dados dentro.
        "--single-transaction",
        // Desliga gatilhos - inclusive os de chave estrangeira - enquanto
        // carrega. Exige superusuario, e e por isso que restaurar e operacao
        // administrativa: sem isto, a ordem de carga teria de satisfazer todas
        // as dependencias, o que nenhum dump garante em todos os casos.
        "--disable-triggers",
        "--exit-on-error",
        opcoes.temporario,
      ],
      { ambiente },
    );

    if (opcoes.concluirSchema) await opcoes.concluirSchema();

    return { cabecalho };
  } finally {
    // O temporario e um dump EM CLARO dos dados do cliente. Fica no disco o
    // menor tempo possivel e sai mesmo se a restauracao falhar.
    await rm(opcoes.temporario, { force: true });
  }
}

export { dadosAutenticados };
