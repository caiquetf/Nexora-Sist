"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { chamarApi, falha } from "../../../lib/acoes";
import { TRACE_LOCAL, type EstadoDeFormulario } from "../../../lib/formulario";

/**
 * Vendas: criar, editar e mover o documento.
 *
 * A validacao de forma acontece na API - os schemas do modulo sao os mesmos dos
 * dois lados. Aqui a tela apenas monta o corpo a partir das listas paralelas do
 * formulario, que e o que um `<form>` sem JavaScript consegue enviar.
 */

function texto(dados: FormData, campo: string): string {
  const valor = dados.get(campo);
  return typeof valor === "string" ? valor.trim() : "";
}

/**
 * Os itens vem como listas paralelas: `items.productCode` repetido N vezes,
 * `items.quantity` repetido N vezes, e a POSICAO amarra as duas.
 *
 * O produto e digitado - codigo ou codigo de barras -, e nao escolhido numa
 * lista com o catalogo inteiro: numa instalacao com 200 mil produtos, uma lista
 * com os 200 primeiros esconde o resto.
 */
async function itensDoFormulario(dados: FormData): Promise<
  | {
      readonly ok: true;
      readonly items: {
        productId: string;
        quantity: string;
        unitPrice?: string;
        discount?: string;
      }[];
    }
  | EstadoDeFormulario
> {
  const codigos = dados.getAll("items.productCode").map(String);
  const quantidades = dados.getAll("items.quantity").map(String);
  const precos = dados.getAll("items.unitPrice").map(String);
  const descontos = dados.getAll("items.discount").map(String);

  const items: { productId: string; quantity: string; unitPrice?: string; discount?: string }[] =
    [];
  for (const [i, codigo] of codigos.entries()) {
    const termo = codigo.trim();
    const quantidade = (quantidades[i] ?? "").trim();
    // A linha em branco que a tela sempre oferece no fim e descartada: envia-la
    // faria o formulario recusar por "produto obrigatorio" um campo que ninguem
    // quis preencher.
    if (!termo && !quantidade) continue;

    const achado = await acharProduto(termo);
    if (!achado.ok) {
      return {
        ok: false,
        mensagem: "Confira os itens marcados.",
        campos: { [`items.${i}.productCode`]: achado.mensagem },
        traceId: TRACE_LOCAL,
      };
    }
    items.push({
      productId: achado.id,
      quantity: quantidade,
      ...((precos[i] ?? "").trim() ? { unitPrice: (precos[i] ?? "").trim() } : {}),
      ...((descontos[i] ?? "").trim() ? { discount: (descontos[i] ?? "").trim() } : {}),
    });
  }

  return { ok: true, items };
}

/** Correspondencia EXATA de codigo ou codigo de barras. */
async function acharProduto(
  termo: string,
): Promise<{ ok: true; id: string } | { ok: false; mensagem: string }> {
  if (!termo) return { ok: false, mensagem: "Informe o código do produto." };

  // `code`, e nao `q`: a consulta por codigo casa EXATO no banco, sobre coluna
  // indexada. Com `q` a tela pedia os 50 primeiros resultados de uma busca por
  // palavra e comparava aqui - e um codigo curto que fosse prefixo do NOME de
  // muitos produtos ficava de fora dos 50, com a tela dizendo "nenhum produto
  // com o codigo" para um produto que existe.
  const resposta = await chamarApi<{
    items: { id: string; sku: string; barcode: string | null }[];
  }>(`/registry/products?code=${encodeURIComponent(termo)}&pageSize=5`);
  if (!resposta.ok) return { ok: false, mensagem: resposta.error.message };

  const alvo = termo.toUpperCase();
  const exatos = resposta.data.items.filter(
    (p) => p.sku.toUpperCase() === alvo || (p.barcode ?? "").toUpperCase() === alvo,
  );
  // Aproximacao NAO serve: vender o produto errado e o pior desfecho aqui.
  if (exatos.length === 1) return { ok: true, id: exatos[0]!.id };
  if (exatos.length > 1) {
    return { ok: false, mensagem: "Mais de um produto com este código. Use o código de barras." };
  }
  return { ok: false, mensagem: `Nenhum produto com o código "${termo}".` };
}

function corpo(dados: FormData, items: unknown[]) {
  return {
    branchId: texto(dados, "branchId"),
    customerId: texto(dados, "customerId"),
    ...(texto(dados, "warehouseId") ? { warehouseId: texto(dados, "warehouseId") } : {}),
    commissionRate: texto(dados, "commissionRate"),
    discount: texto(dados, "discount"),
    addition: texto(dados, "addition"),
    freight: texto(dados, "freight"),
    notes: texto(dados, "notes"),
    expectedDate: texto(dados, "expectedDate"),
    items,
  };
}

export async function criarVenda(
  _anterior: EstadoDeFormulario,
  dados: FormData,
): Promise<EstadoDeFormulario> {
  const itens = await itensDoFormulario(dados);
  if (!("items" in itens)) return itens;

  const resultado = await chamarApi<{ id: string }>("/sales/orders", {
    method: "POST",
    body: corpo(dados, itens.items),
  });
  if (!resultado.ok) return falha(resultado.error);

  revalidatePath("/vendas");
  // Vai para a ficha do que acabou de ser criado: formulario limpo com faixa
  // verde em cima le como "nao salvou".
  redirect(`/vendas/${resultado.data.id}`);
}

export async function atualizarVenda(
  _anterior: EstadoDeFormulario,
  dados: FormData,
): Promise<EstadoDeFormulario> {
  const id = texto(dados, "orderId");
  const itens = await itensDoFormulario(dados);
  if (!("items" in itens)) return itens;

  const resultado = await chamarApi(`/sales/orders/${id}`, {
    method: "PUT",
    body: corpo(dados, itens.items),
  });
  if (!resultado.ok) return falha(resultado.error);

  revalidatePath(`/vendas/${id}`);
  return { ok: true, mensagem: "Orçamento atualizado." };
}

/**
 * Move o documento para o proximo estado.
 *
 * Uma acao para as quatro transicoes, como a API: a regra de quais existem mora
 * na tabela do dominio, e uma acao por transicao faria a tela e a tabela
 * divergirem no dia em que um estado novo aparecesse.
 */
export async function moverVenda(
  _anterior: EstadoDeFormulario,
  dados: FormData,
): Promise<EstadoDeFormulario> {
  const id = texto(dados, "orderId");
  const to = texto(dados, "to");

  const resultado = await chamarApi<{ status: string }>(`/sales/orders/${id}/transitions`, {
    method: "POST",
    body: { to, reason: texto(dados, "reason") },
  });
  if (!resultado.ok) return falha(resultado.error);

  revalidatePath(`/vendas/${id}`);
  revalidatePath("/vendas");
  revalidatePath("/estoque");
  return { ok: true, mensagem: MENSAGEM[to] ?? "Documento atualizado." };
}

const MENSAGEM: Readonly<Record<string, string>> = Object.freeze({
  confirmed: "Pedido confirmado. A mercadoria está reservada para o cliente.",
  fulfilled: "Venda concluída. O estoque foi baixado.",
  cancelled: "Documento cancelado.",
  returned: "Devolução registrada. O estoque voltou.",
});

/**
 * Sinal da encomenda: receber, ou devolver.
 *
 * Quando cabe e quanto se pode devolver e o BANCO que decide; a tela so manda
 * e mostra a frase que volta. Conferir aqui seria uma segunda regra para
 * divergir da primeira.
 */
export async function lancarSinal(
  _anterior: EstadoDeFormulario,
  dados: FormData,
): Promise<EstadoDeFormulario> {
  const id = texto(dados, "orderId");
  const devolucao = texto(dados, "kind") === "refund";
  const resultado = await chamarApi(
    `/sales/orders/${id}/${devolucao ? "deposit-refunds" : "deposits"}`,
    {
      method: "POST",
      body: {
        amount: texto(dados, "amount"),
        method: texto(dados, "method"),
        notes: texto(dados, "notes"),
      },
    },
  );
  if (!resultado.ok) return falha(resultado.error);

  revalidatePath(`/vendas/${id}`);
  revalidatePath("/vendas");
  revalidatePath("/vendas/encomendas");
  return {
    ok: true,
    mensagem: devolucao
      ? "Devolução do sinal registrada."
      : "Sinal recebido. O que falta pagar está na ficha.",
  };
}

export async function definirPrevisao(
  _anterior: EstadoDeFormulario,
  dados: FormData,
): Promise<EstadoDeFormulario> {
  const id = texto(dados, "orderId");
  const resultado = await chamarApi(`/sales/orders/${id}/expected-date`, {
    method: "PUT",
    body: { expectedDate: texto(dados, "expectedDate") },
  });
  if (!resultado.ok) return falha(resultado.error);

  revalidatePath(`/vendas/${id}`);
  revalidatePath("/vendas");
  revalidatePath("/vendas/encomendas");
  return { ok: true, mensagem: "Data prometida atualizada." };
}
