/**
 * O vocabulario fiscal que a TELA usa.
 *
 * IMPORTADO do modulo, e nao repetido. `@nexora/module-fiscal/contracts` reune
 * so os arquivos de dominio que nao tocam `@nexora/core` - e e por isso que ele
 * pode entrar no bundle do navegador, ao contrario do barril do modulo, que
 * arrastaria o binario nativo do argon2 e quebraria a build do Next.
 *
 * O PDV precisou repetir a lista dele porque o dominio de caixa faz conta com
 * dinheiro e importa a aritmetica do kernel. Aqui nao ha essa necessidade, e
 * repetir "por precaucao" so criaria uma segunda lista para divergir. Quem
 * garante que a fronteira continua valendo e um teste no proprio modulo, que
 * percorre o grafo de imports a partir do `contracts.ts`.
 */
import { ESTADOS_DO_DOCUMENTO } from "@nexora/module-fiscal/contracts";

export const SITUACOES = ESTADOS_DO_DOCUMENTO;

export type Situacao = (typeof SITUACOES)[number];

export const ROTULO_DA_SITUACAO: Readonly<Record<Situacao, string>> = Object.freeze({
  rascunho: "Rascunho",
  pendente: "Pronta para enviar",
  transmitido: "Enviada, sem resposta",
  autorizado: "Autorizada",
  rejeitado: "Recusada",
  denegado: "Denegada",
  cancelado: "Cancelada",
  inutilizado: "Número inutilizado",
});

/**
 * A cor do estado, e o que ela comunica.
 *
 * `transmitido` e AVISO, e nao neutro: e o estado que pede ação - consultar a
 * SEFAZ. Pinta-lo de cinza faria a nota mais urgente da lista parecer a mais
 * tranquila.
 */
export const TOM_DA_SITUACAO: Readonly<Record<Situacao, "neutro" | "aviso" | "bom" | "ruim">> =
  Object.freeze({
    rascunho: "neutro",
    pendente: "neutro",
    transmitido: "aviso",
    autorizado: "bom",
    rejeitado: "ruim",
    denegado: "ruim",
    cancelado: "neutro",
    inutilizado: "neutro",
  });

export interface DocumentoFiscal {
  readonly id: string;
  readonly modelo: string;
  readonly serie: number;
  readonly numero: number | null;
  readonly ambiente: string;
  readonly situacao: Situacao;
  readonly chave: string | null;
  readonly destinatario: string | null;
  readonly documentoDoDestinatario: string | null;
  readonly emitidoEm: string | null;
  readonly autorizadoEm: string | null;
  readonly protocolo: string | null;
  readonly codigoDaSefaz: string | null;
  readonly mensagemDaSefaz: string | null;
  readonly total: string;
  readonly origem: string | null;
  readonly origemId: string | null;
}

export interface ItemDaNota {
  readonly id: string;
  readonly lineNumber: number;
  readonly productCode: string;
  readonly description: string;
  readonly ncm: string | null;
  readonly cfop: string;
  readonly unit: string;
  readonly quantity: string;
  readonly unitPrice: string;
  readonly lineTotal: string;
  readonly icmsSituation: string;
  readonly icmsValue: string;
}

export interface EventoDaNota {
  readonly id: string;
  readonly kind: string;
  readonly sequence: number;
  readonly protocol: string | null;
  readonly sefazStatus: string | null;
  readonly sefazMessage: string | null;
  readonly reason: string | null;
  readonly occurredAt: string;
}

export const ROTULO_DO_EVENTO: Readonly<Record<string, string>> = Object.freeze({
  autorizacao: "Autorizada pela SEFAZ",
  rejeicao: "Recusada pela SEFAZ",
  denegacao: "Denegada pela SEFAZ",
  cancelamento: "Cancelada",
  carta_de_correcao: "Carta de correção",
  inutilizacao: "Número inutilizado",
});

/** Dinheiro legivel. `numeric(18,6)` guarda "100.000000". */
export function dinheiro(valor: string, moeda: string): string {
  const numero = Number.parseFloat(valor);
  if (!Number.isFinite(numero)) return "—";
  return new Intl.NumberFormat("pt-BR", { style: "currency", currency: moeda }).format(numero);
}

/** A chave de 44 digitos em blocos de quatro: e assim que se confere no papel. */
export function chaveLegivel(chave: string | null): string {
  if (!chave) return "—";
  return chave.replace(/(.{4})/g, "$1 ").trim();
}

export interface FichaDaNota extends DocumentoFiscal {
  readonly itens: readonly ItemDaNota[];
  readonly eventos: readonly EventoDaNota[];
  readonly editavel: boolean;
}
