/**
 * O vocabulario da Loja que a TELA usa.
 *
 * IMPORTADO do modulo, e nao repetido. `@nexora/module-ecommerce/contracts`
 * reune so os arquivos que nao tocam `@nexora/core` - e e por isso que ele pode
 * entrar no bundle do navegador, ao contrario do barril do modulo, que
 * arrastaria o binario nativo do argon2 e quebraria a build do Next.
 */
import { ESTADOS_DO_PEDIDO, ROTULO_DO_MOTIVO } from "@nexora/module-ecommerce/contracts";

export const SITUACOES = ESTADOS_DO_PEDIDO;
export type Situacao = (typeof SITUACOES)[number];

export { ROTULO_DO_MOTIVO };

export const ROTULO_DA_SITUACAO: Readonly<Record<Situacao, string>> = Object.freeze({
  recebido: "Aguardando decisão",
  aceito: "Virou venda",
  recusado: "Recusado por nós",
  cancelado: "Cancelado pelo cliente",
});

/**
 * A cor do estado, e o que ela comunica.
 *
 * `recebido` e AVISO, e nao neutro: e o unico estado que pede acao, e e o unico
 * que SEGURA ESTOQUE. Um pedido esquecido ali some da vitrine sem virar venda -
 * a loja para de anunciar mercadoria que esta na prateleira. Pinta-lo de cinza
 * faria a linha mais urgente da lista parecer a mais tranquila.
 */
export const TOM_DA_SITUACAO: Readonly<Record<Situacao, "neutro" | "aviso" | "bom" | "ruim">> =
  Object.freeze({
    recebido: "aviso",
    aceito: "bom",
    recusado: "ruim",
    cancelado: "neutro",
  });

export interface PedidoNaLista {
  readonly id: string;
  readonly channelId: string;
  readonly externalId: string;
  readonly externalNumber: string | null;
  readonly status: Situacao;
  readonly customerName: string;
  readonly total: string;
  readonly divergent: boolean;
  readonly placedAt: string;
  readonly saleId: string | null;
}

export interface ItemDoPedido {
  readonly id: string;
  readonly productId: string;
  readonly description: string;
  readonly unitCode: string;
  readonly quantity: string;
  readonly unitPrice: string;
  readonly discount: string;
  readonly total: string;
}

export interface PedidoDetalhado extends PedidoNaLista {
  readonly branchId: string;
  readonly customerDocument: string | null;
  readonly customerEmail: string | null;
  readonly customerPhone: string | null;
  readonly shippingAddress: string | null;
  readonly shippingCity: string | null;
  readonly shippingState: string | null;
  readonly shippingZip: string | null;
  readonly itemsTotal: string;
  readonly freight: string;
  readonly discount: string;
  readonly channelTotal: string | null;
  readonly refusalReason: string | null;
  readonly refusalNote: string | null;
  readonly acceptedAt: string | null;
  readonly items: readonly ItemDoPedido[];
}

export interface Canal {
  readonly id: string;
  readonly code: string;
  readonly name: string;
  readonly kind: string;
  readonly publicKey: string | null;
  readonly credentialRef: string | null;
  readonly safetyStock: string;
  readonly isActive: boolean;
  readonly warehouseId: string;
  readonly branchId: string;
}

export interface Anuncio {
  readonly id: string;
  readonly productId: string;
  readonly title: string | null;
  readonly description: string | null;
  readonly price: string | null;
  readonly safetyStock: string | null;
  readonly isPublished: boolean;
  readonly externalListingId: string | null;
}

/**
 * Dinheiro na tela.
 *
 * `Number.parseFloat` so para EXIBIR - nunca para comparar nem somar. A conta
 * acontece no servidor, na escala do banco; aqui o unico risco de ponto
 * flutuante seria um centavo na ultima casa da formatacao, e `Intl` ja arredonda
 * pela moeda.
 */
export function dinheiro(valor: string, moeda: string): string {
  const numero = Number.parseFloat(valor);
  if (!Number.isFinite(numero)) return "—";
  return new Intl.NumberFormat("pt-BR", { style: "currency", currency: moeda }).format(numero);
}

/** Quantidade sem casas sobrando: "3" e nao "3,000000". */
export function quantidade(valor: string): string {
  const numero = Number.parseFloat(valor);
  if (!Number.isFinite(numero)) return "—";
  return new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 6 }).format(numero);
}

export function dataHora(iso: string | null): string {
  if (!iso) return "—";
  const data = new Date(iso);
  // `new Date("2026-02-30")` NAO e Invalid Date - o JavaScript rola o dia e
  // devolve 2 de marco, calado (CLAUDE.md). Aqui a entrada vem do proprio
  // servidor em ISO, entao conferir por Invalid Date basta; para data digitada
  // pelo usuario, so a ida e volta pelo formato prova que ela existe.
  if (Number.isNaN(data.getTime())) return "—";
  return new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short" }).format(data);
}
