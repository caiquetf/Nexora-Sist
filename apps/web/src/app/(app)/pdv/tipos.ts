/** O formato que a API do PDV devolve. */

export interface TerminalResumo {
  readonly id: string;
  readonly code: string;
  readonly name: string;
  readonly branchId: string;
  readonly warehouseId: string | null;
  readonly isActive: boolean;
  /** O id da sessão aberta, ou `null`. É o que decide abrir ou continuar. */
  readonly sessaoAberta: string | null;
}

export interface ConferenciaDeCaixa {
  readonly abertura: string;
  readonly vendasEmEspecie: string;
  readonly vendasEletronicas: string;
  readonly suprimentos: string;
  readonly sangrias: string;
  readonly trocos: string;
  readonly esperado: string;
  readonly contado: string | null;
  readonly diferenca: string | null;
}

export interface MovimentoResumo {
  readonly id: string;
  readonly kind: "withdrawal" | "supply";
  readonly amount: string;
  readonly reason: string;
  readonly occurredAt: string;
}

export interface PagamentoResumo {
  readonly id: string;
  readonly saleId: string;
  readonly method: string;
  readonly amount: string;
  readonly changeAmount: string;
  readonly occurredAt: string;
}

export interface SessaoResumo {
  readonly id: string;
  readonly number: string;
  readonly terminalId: string;
  readonly terminalName?: string;
  readonly status: "open" | "closed";
  readonly openedAt: string;
  readonly closedAt: string | null;
  readonly openingAmount: string;
  readonly differenceAmount: string | null;
}

export interface SessaoDetalhe extends SessaoResumo {
  readonly branchId: string;
  readonly openedBy: string;
  readonly closedBy: string | null;
  readonly differenceReason: string | null;
  readonly notes: string | null;
  readonly movimentos: readonly MovimentoResumo[];
  readonly pagamentos: readonly PagamentoResumo[];
  readonly conferencia: ConferenciaDeCaixa;
}

export interface ProdutoNoBalcao {
  readonly id: string;
  readonly sku: string;
  readonly name: string;
  readonly unitCode: string;
  readonly casasDaUnidade: number;
  readonly salePrice: string | null;
  readonly teto?: { readonly tipo: "percent" | "amount"; readonly valor: string } | null;
}

/** O desconto de pagamento da loja, como o caixa o oferece. */
export interface DescontoDePagamento {
  readonly percentual: string;
  readonly formas: readonly string[];
}

/**
 * A PREVIA do desconto de pagamento de uma linha, em centavos.
 *
 * Mesma regra de Vendas: percentual da linha, para baixo no centavo, e nunca
 * acima do teto do produto. E so previa - o total que vale vem da API, que
 * confere o pagamento ANTES de gravar e diz o total certo se este divergir.
 */
export function descontoDaLinhaEmCentavos(
  linhaEmCentavos: number,
  quantidade: number,
  percentual: number,
  teto: ProdutoNoBalcao["teto"],
  /** A parte desta linha no desconto do documento (o premio do cartao). */
  parteDoDocumento = 0,
): number {
  const base = linhaEmCentavos - parteDoDocumento;
  if (!(base > 0) || !(percentual > 0)) return 0;
  let valor = Math.floor((base * percentual) / 100 + 1e-9);
  if (teto) {
    const limite =
      (teto.tipo === "amount"
        ? Math.round(Number(teto.valor) * 100 * quantidade)
        : Math.floor((linhaEmCentavos * Number(teto.valor)) / 100 + 1e-9)) - parteDoDocumento;
    if (Number.isFinite(limite)) valor = Math.min(valor, Math.max(0, limite));
  }
  return valor;
}

export interface PreferenciasDoBalcao {
  readonly defaultCustomerId: string | null;
  readonly defaultCustomerName: string | null;
  /** Até quanto de diferença fecha o caixa sem justificativa. */
  readonly differenceTolerance: string;
}

/**
 * As formas que mexem na gaveta. Segunda lista, e por um motivo concreto.
 *
 * O certo seria importar de `@nexora/module-pos/contracts`, como o
 * `MODULE_SYSTEM.md` §2.2 promete. Não dá: `domain/caixa.ts` importa
 * `@nexora/core` para a aritmética decimal, e o barril do kernel arrasta o
 * binário NATIVO do argon2 — o build do Next falha, e falharia igual para
 * Compras se alguém tentasse o mesmo. O caminho `/contracts` não é seguro para
 * o navegador enquanto o kernel não tiver uma entrada sem `identity/`.
 *
 * Copiar sem rede seria o defeito que o comentário do domínio existe para
 * evitar: uma forma nova em `FORMAS_DE_PAGAMENTO` faria as duas listas
 * divergirem, e a divergência apareceria como caixa que não fecha, sem erro
 * nenhum. Por isso `pdv.test.tsx` compara as duas — o teste roda em Node, onde
 * importar o módulo é inofensivo, e reprova no dia em que discordarem.
 */
export const FORMAS_EM_ESPECIE: readonly string[] = Object.freeze(["cash"]);

export const ROTULO_DA_FORMA: Readonly<Record<string, string>> = Object.freeze({
  cash: "Dinheiro",
  debit: "Cartão de débito",
  credit: "Cartão de crédito",
  pix: "Pix",
  voucher: "Vale",
  other: "Outra",
  exchange: "Crédito da troca",
  store_credit: "Crédito na loja",
  account: "Crediário",
});

/**
 * As formas que o operador escolhe sempre. Credito na loja e crediario so
 * aparecem com cliente que os tem, e o credito da troca o servidor lanca
 * sozinho - oferecer qualquer um dos tres sem condicao seria oferecer uma
 * recusa.
 */
export const FORMAS_COMUNS: readonly string[] = Object.freeze([
  "cash",
  "pix",
  "debit",
  "credit",
  "voucher",
  "other",
]);

/** A conta do cliente: credito na loja (saldo positivo) e crediario (negativo). */
export interface ContaDoCliente {
  readonly customerId: string;
  readonly nome: string;
  readonly saldo: string;
  readonly limite: string;
  readonly creditoDisponivel: string;
  readonly crediarioDisponivel: string;
}

export const ROTULO_DO_LANCAMENTO: Readonly<Record<string, string>> = Object.freeze({
  exchange_credit: "Crédito de troca",
  receipt: "Pagamento do crediário",
  store_credit_used: "Usou crédito na loja",
  account_sale: "Compra no crediário",
  adjust: "Acerto manual",
});

export const ROTULO_DO_MOVIMENTO: Readonly<Record<string, string>> = Object.freeze({
  withdrawal: "Sangria",
  supply: "Suprimento",
});

/**
 * Dinheiro na tela.
 *
 * O valor chega como STRING, e é assim que ele viaja: `Number` só entra aqui,
 * na formatação, e o resultado nunca volta para o servidor. Converter para
 * `number` no caminho de ida faria o centavo se perder onde ninguém procura.
 */
export function dinheiro(valor: string | null, moeda: string): string {
  if (valor === null) return "—";
  const numero = Number.parseFloat(valor);
  if (!Number.isFinite(numero)) return valor;
  return numero.toLocaleString("pt-BR", { style: "currency", currency: moeda });
}

/** Quantidade sem os zeros à direita que o `numeric(18,6)` sempre traz. */
export function quantidadeLegivel(valor: string): string {
  if (!valor.includes(".")) return valor;
  const limpo = valor.replace(/0+$/, "").replace(/\.$/, "");
  return limpo === "" ? "0" : limpo;
}

/** Uma venda do turno, para o monitor. Numero e total `null`: Vendas nao devolveu. */
export interface VendaDoTurno {
  readonly saleId: string;
  readonly numero: string | null;
  readonly total: string | null;
  readonly cliente: string | null;
  readonly status: string | null;
  readonly occurredAt: string;
  readonly formas: readonly {
    readonly method: string;
    readonly amount: string;
    readonly changeAmount: string;
  }[];
}

/**
 * Saldo positivo e credito; negativo e divida. Em frase, sem sinal solto.
 *
 * Aqui, e nao no componente do caixa: a pagina da conta e do SERVIDOR, e uma
 * funcao de arquivo "use client" chamada dali derruba a pagina inteira.
 */
export function saldoLegivel(conta: ContaDoCliente, moeda: string): string {
  const saldo = Number(conta.saldo);
  if (saldo > 0) return `${dinheiro(conta.saldo, moeda)} de crédito na loja`;
  if (saldo < 0) return `deve ${dinheiro(String(-saldo), moeda)} no crediário`;
  return "sem crédito e sem dívida";
}
