"use server";

import { revalidatePath } from "next/cache";
import { chamarApi } from "../../../../lib/acoes";
import type { ProdutoDetalhe } from "../../produtos/tipos";

/**
 * O produto como a nota precisa dele: identificacao e os precos de hoje, para
 * a tela mostrar o "anterior" ao lado do que a nota traz.
 */
export interface ProdutoDaNota {
  readonly id: string;
  readonly sku: string;
  readonly barcode: string | null;
  readonly name: string;
  readonly unitCode: string;
  readonly purchasePrice: string | null;
  readonly costExtraPercent: string | null;
  readonly costPrice: string | null;
  readonly salePrice: string | null;
}

function paraNota(p: ProdutoDetalhe & { unitCode?: string }): ProdutoDaNota {
  return {
    id: p.id,
    sku: p.sku,
    barcode: p.barcode,
    name: p.name,
    unitCode: p.unitCode ?? "",
    purchasePrice: p.purchasePrice,
    costExtraPercent: p.costExtraPercent,
    costPrice: p.costPrice,
    salePrice: p.salePrice,
  };
}

async function detalhes(ids: readonly string[]): Promise<Map<string, ProdutoDaNota>> {
  const unicos = [...new Set(ids)];
  const respostas = await Promise.all(
    unicos.map((id) => chamarApi<ProdutoDetalhe>(`/registry/products/${id}`)),
  );
  const mapa = new Map<string, ProdutoDaNota>();
  for (const r of respostas) if (r.ok) mapa.set(r.data.id, paraNota(r.data));
  return mapa;
}

/**
 * Busca para incluir item: o codigo ou o codigo de barras EXATO primeiro - o
 * leitor bipou, e e aquele -, e so sem acerto exato, pelo nome.
 */
export async function buscarProdutosDaNota(
  termo: string,
): Promise<{ ok: true; produtos: ProdutoDaNota[] } | { ok: false; mensagem: string }> {
  const limpo = termo.trim();
  if (limpo.length === 0)
    return { ok: false, mensagem: "Digite o código, o código de barras ou o nome." };

  const exato = await chamarApi<{ items: { id: string; sku: string; barcode: string | null }[] }>(
    `/registry/products?code=${encodeURIComponent(limpo)}&pageSize=5`,
  );
  if (!exato.ok) return { ok: false, mensagem: exato.error.message };
  const alvo = limpo.toUpperCase();
  const acertos = exato.data.items.filter(
    (p) => p.sku.toUpperCase() === alvo || (p.barcode ?? "").toUpperCase() === alvo,
  );
  let ids = acertos.map((p) => p.id);
  if (ids.length === 0) {
    const porNome = await chamarApi<{ items: { id: string }[] }>(
      `/registry/products?q=${encodeURIComponent(limpo)}&pageSize=10`,
    );
    if (!porNome.ok) return { ok: false, mensagem: porNome.error.message };
    ids = porNome.data.items.map((p) => p.id);
  }
  const mapa = await detalhes(ids);
  return { ok: true, produtos: ids.flatMap((id) => (mapa.has(id) ? [mapa.get(id)!] : [])) };
}

/**
 * O fornecedor e os produtos de uma NF-e lida na tela.
 *
 * O fornecedor, pelo CNPJ com correspondencia EXATA: lancar a nota no
 * fornecedor errado poe a conta a pagar no nome de quem nao vendeu nada. Cada
 * item, primeiro pelo codigo do fornecedor ja ligado numa nota anterior, depois
 * pelo codigo de barras exato. O que nao casar fica pendente, para quem lanca
 * escolher - nunca por aproximacao de nome.
 */
export async function reconhecerNfe(
  documento: string,
  itens: readonly { codigo: string; ean: string | null }[],
): Promise<{
  fornecedorId: string | null;
  produtos: (ProdutoDaNota | null)[];
}> {
  const limpo = documento.replace(/\D/g, "");
  let fornecedorId: string | null = null;
  if (limpo) {
    const r = await chamarApi<{ items: { id: string; document: string | null }[] }>(
      `/registry/partners?role=supplier&q=${encodeURIComponent(limpo)}&pageSize=5`,
    );
    if (r.ok) {
      const exatos = r.data.items.filter((p) => (p.document ?? "").replace(/\D/g, "") === limpo);
      if (exatos.length === 1) fornecedorId = exatos[0]!.id;
    }
  }

  const porCodigo = new Map<string, string>();
  if (fornecedorId) {
    const codigos = itens.map((i) => i.codigo).filter((c) => c.length > 0);
    if (codigos.length > 0) {
      const r = await chamarApi<{ products: Record<string, string> }>(
        `/purchases/suppliers/${fornecedorId}/codes?codes=${encodeURIComponent(codigos.join(","))}`,
      );
      if (r.ok) for (const [c, id] of Object.entries(r.data.products)) porCodigo.set(c, id);
    }
  }

  const ids: (string | null)[] = await Promise.all(
    itens.map(async (i) => {
      const ligado = porCodigo.get(i.codigo);
      if (ligado) return ligado;
      if (!i.ean) return null;
      const r = await chamarApi<{ items: { id: string; barcode: string | null }[] }>(
        `/registry/products?code=${encodeURIComponent(i.ean)}&pageSize=5`,
      );
      if (!r.ok) return null;
      const exatos = r.data.items.filter((p) => p.barcode === i.ean);
      return exatos.length === 1 ? exatos[0]!.id : null;
    }),
  );
  const mapa = await detalhes(ids.filter((id): id is string => id !== null));
  return { fornecedorId, produtos: ids.map((id) => (id ? (mapa.get(id) ?? null) : null)) };
}

export interface CorpoDaNota {
  readonly branchId: string;
  readonly supplierId: string;
  readonly warehouseId: string;
  readonly invoiceNumber: string;
  readonly invoiceSeries: string;
  readonly invoiceKey: string;
  readonly receivedAt: string;
  readonly freight: string;
  readonly insurance: string;
  readonly otherCosts: string;
  readonly discount: string;
  readonly generatePayable: boolean;
  readonly paymentTerms: string;
  readonly notes: string;
  readonly items: readonly {
    readonly productId: string;
    readonly quantity: string;
    readonly unitPrice: string;
    readonly discount: string;
    readonly supplierCode: string;
    readonly salePrice: string;
  }[];
}

export type ResultadoDoLancamento =
  | {
      readonly ok: true;
      readonly orderId: string;
      readonly recebimento: string;
      readonly avisos: readonly string[];
    }
  | {
      readonly ok: false;
      readonly mensagem: string;
      readonly campos?: Record<string, string>;
      readonly traceId?: string;
    };

export async function lancarNota(corpo: CorpoDaNota): Promise<ResultadoDoLancamento> {
  const r = await chamarApi<{
    compra: { id: string; recebimentos: { receiptNumber: string }[] };
    avisos: string[];
  }>("/purchases/invoice-entries", { method: "POST", body: corpo });
  if (!r.ok) {
    const campos: Record<string, string> = {};
    for (const d of r.error.details ?? []) campos[d.field] = d.message;
    return { ok: false, mensagem: r.error.message, campos, traceId: r.error.traceId };
  }
  revalidatePath("/compras");
  revalidatePath("/produtos");
  return {
    ok: true,
    orderId: r.data.compra.id,
    recebimento: r.data.compra.recebimentos[0]?.receiptNumber ?? "",
    avisos: r.data.avisos,
  };
}
