import type { AmbienteFiscal, ModeloFiscal } from "../domain/documento.js";
import type { ResultadoDaTransmissao, ResultadoDeEvento } from "../domain/transmissao.js";

/**
 * O CONTRATO COM O SIDECAR FISCAL.
 *
 * A emissao de NF-e nao e escrita em Node (ARCHITECTURE.md 2.3): ela vive num
 * contêiner separado, com o certificado A1 num volume so dele, alcançavel
 * apenas pela rede interna. Este arquivo e a unica coisa que o modulo sabe
 * sobre ele.
 *
 * A interface e deliberadamente pequena e sem vocabulario de nenhuma
 * biblioteca: assinar, transmitir, consultar, cancelar, corrigir, inutilizar.
 * E o que mantem a decisao de runtime - Python, .NET/ACBr, ou um servico SaaS
 * fiscal - reversivel: troca-se o adaptador, e mais nada no sistema muda.
 *
 * ---------------------------------------------------------------------------
 * A unica regra que o adaptador NAO pode quebrar
 * ---------------------------------------------------------------------------
 *
 * `transmitir` e `enviarEvento` NAO LANCAM por falta de resposta. Tempo
 * esgotado, conexao recusada e sidecar fora do ar voltam como
 * `{ tipo: "indeterminado" }`, porque a nota pode ter sido autorizada do outro
 * lado. Um `throw` ali convidaria ao retry, e o retry duplica a nota.
 *
 * Lancar continua certo para o que e erro de PROGRAMACAO - corpo malformado,
 * documento sem itens. Esses nunca chegaram a SEFAZ.
 */

export interface DadosDoEmitente {
  readonly cnpj: string;
  readonly inscricaoEstadual: string | null;
  readonly razaoSocial: string;
  readonly nomeFantasia: string | null;
  readonly regimeTributario: string;
  readonly logradouro: string | null;
  readonly numero: string | null;
  readonly complemento: string | null;
  readonly bairro: string | null;
  readonly codigoMunicipio: string | null;
  readonly municipio: string | null;
  readonly uf: string | null;
  readonly cep: string | null;
  readonly telefone: string | null;
}

export interface DadosDoDestinatario {
  readonly documento: string | null;
  readonly nome: string | null;
  readonly inscricaoEstadual: string | null;
  readonly indicadorDeIe: "contribuinte" | "isento" | "nao_contribuinte";
  readonly logradouro: string | null;
  readonly numero: string | null;
  readonly bairro: string | null;
  readonly codigoMunicipio: string | null;
  readonly municipio: string | null;
  readonly uf: string | null;
  readonly cep: string | null;
}

export interface ItemParaTransmitir {
  readonly numeroDaLinha: number;
  readonly codigo: string;
  readonly descricao: string;
  readonly ncm: string | null;
  readonly cest: string | null;
  readonly cfop: string;
  readonly unidade: string;
  readonly quantidade: string;
  readonly valorUnitario: string;
  readonly valorTotal: string;
  readonly desconto: string;
  readonly origem: string;
  readonly situacaoIcms: string;
  readonly baseIcms: string;
  readonly aliquotaIcms: string;
  readonly valorIcms: string;
  readonly baseIcmsSt: string;
  readonly valorIcmsSt: string;
  readonly valorFcp: string;
  readonly baseIpi: string;
  readonly aliquotaIpi: string;
  readonly valorIpi: string;
  readonly valorPis: string;
  readonly valorCofins: string;
}

export interface DocumentoParaTransmitir {
  readonly chave: string;
  readonly modelo: ModeloFiscal;
  readonly serie: number;
  readonly numero: number;
  readonly ambiente: AmbienteFiscal;
  readonly emitidoEm: Date;
  readonly codigoNumerico: string;
  readonly emitente: DadosDoEmitente;
  readonly destinatario: DadosDoDestinatario | null;
  readonly itens: readonly ItemParaTransmitir[];
  readonly totais: {
    readonly produtos: string;
    readonly desconto: string;
    readonly frete: string;
    readonly seguro: string;
    readonly outras: string;
    readonly baseIcms: string;
    readonly icms: string;
    readonly icmsSt: string;
    readonly fcp: string;
    readonly ipi: string;
    readonly pis: string;
    readonly cofins: string;
    readonly documento: string;
  };
}

/** O que a consulta por chave devolve. E o caminho de saida do indeterminado. */
export type SituacaoNaSefaz =
  | {
      readonly tipo: "autorizado";
      readonly protocolo: string;
      readonly autorizadoEm: Date;
      readonly codigo: string;
      readonly mensagem: string;
      readonly xml: string;
    }
  | {
      readonly tipo: "cancelado";
      readonly protocolo: string;
      readonly codigo: string;
      readonly mensagem: string;
    }
  | { readonly tipo: "denegado"; readonly codigo: string; readonly mensagem: string }
  /** A SEFAZ nao conhece esta chave: a nota nunca chegou. Pode transmitir. */
  | { readonly tipo: "inexistente"; readonly codigo: string; readonly mensagem: string }
  | { readonly tipo: "indeterminado"; readonly motivo: string };

export interface PedidoDeCancelamento {
  readonly chave: string;
  readonly protocolo: string;
  readonly justificativa: string;
  readonly ambiente: AmbienteFiscal;
}

export interface PedidoDeCorrecao {
  readonly chave: string;
  readonly sequencia: number;
  readonly correcao: string;
  readonly ambiente: AmbienteFiscal;
}

export interface PedidoDeInutilizacao {
  readonly cnpj: string;
  readonly uf: string;
  readonly ano: number;
  readonly modelo: ModeloFiscal;
  readonly serie: number;
  readonly numeroInicial: number;
  readonly numeroFinal: number;
  readonly justificativa: string;
  readonly ambiente: AmbienteFiscal;
}

export interface EmissorFiscal {
  /**
   * Assina e transmite. Nunca lanca por falta de resposta - ver o topo.
   *
   * Recebe a chave JA MONTADA, e nao a monta: a chave depende do numero, e o
   * numero e da sequencia do banco. Deixar o sidecar numerar tiraria a
   * numeracao de onde ela e garantida sem lacuna.
   */
  transmitir(documento: DocumentoParaTransmitir): Promise<ResultadoDaTransmissao>;

  /**
   * A situacao de uma chave na SEFAZ.
   *
   * E a saida do `indeterminado`, e a unica. Sem ela, "nao sei" nao teria
   * conserto e alguem acabaria reenviando.
   */
  consultar(chave: string, ambiente: AmbienteFiscal): Promise<SituacaoNaSefaz>;

  cancelar(pedido: PedidoDeCancelamento): Promise<ResultadoDeEvento>;
  corrigir(pedido: PedidoDeCorrecao): Promise<ResultadoDeEvento>;
  inutilizar(pedido: PedidoDeInutilizacao): Promise<ResultadoDeEvento>;

  /**
   * O sidecar esta de pe e com certificado valido?
   *
   * Serve a tela de configuracao e ao diagnostico. Separado de propósito: um
   * certificado vencido descoberto na primeira venda do dia e um problema
   * muito maior do que um descoberto na tela de configuracao.
   */
  saude(): Promise<{
    readonly disponivel: boolean;
    readonly certificadoValidoAte: Date | null;
    readonly detalhe: string;
  }>;
}

/** O token de injecao. A aplicacao liga a implementacao a ele. */
export const EMISSOR_FISCAL = Symbol("NEXORA_EMISSOR_FISCAL");
