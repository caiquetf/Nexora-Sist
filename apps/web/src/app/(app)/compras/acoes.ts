"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { chamarApi, falha } from "../../../lib/acoes";
import { TRACE_LOCAL, type EstadoDeFormulario } from "../../../lib/formulario";

/**
 * Compras: criar, editar, emitir o pedido e registrar a remessa.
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
 * Os itens vem como listas paralelas: `items.productCode` repetido N vezes, e a
 * POSICAO amarra os campos.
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
  // indexada. Com `q` a tela pediria os primeiros resultados de uma busca por
  // palavra e compararia aqui - e um codigo que fosse prefixo do NOME de muitos
  // produtos ficaria de fora da janela, com a tela dizendo "nenhum produto com
  // o codigo" para um produto que existe (CLAUDE.md, defeito 3).
  const resposta = await chamarApi<{
    items: { id: string; sku: string; barcode: string | null }[];
  }>(`/registry/products?code=${encodeURIComponent(termo)}&pageSize=5`);
  if (!resposta.ok) return { ok: false, mensagem: resposta.error.message };

  const alvo = termo.toUpperCase();
  const exatos = resposta.data.items.filter(
    (p) => p.sku.toUpperCase() === alvo || (p.barcode ?? "").toUpperCase() === alvo,
  );
  // Aproximacao NAO serve: comprar o produto errado e o pior desfecho aqui.
  if (exatos.length === 1) return { ok: true, id: exatos[0]!.id };
  if (exatos.length > 1) {
    return { ok: false, mensagem: "Mais de um produto com este código. Use o código de barras." };
  }
  return { ok: false, mensagem: `Nenhum produto com o código "${termo}".` };
}

/**
 * O fornecedor: o escolhido na lista, ou o resolvido pelo documento.
 *
 * A lista traz os primeiros duzentos, e num cadastro maior o duzentos-e-um
 * simplesmente nao podia ser escolhido - a tela nao dizia isso, e quem
 * procurava concluia que o fornecedor nao existe. Afirmar que o dado sumiu e
 * pior do que nao mostra-lo (CLAUDE.md, defeito 3).
 *
 * O campo de documento e a saida, e a correspondencia e EXATA: aproximacao nao
 * serve, porque comprar do fornecedor errado poe um titulo a pagar no nome de
 * quem nao vendeu nada.
 */
async function resolverFornecedor(
  dados: FormData,
): Promise<{ ok: true; id: string } | EstadoDeFormulario> {
  const escolhido = texto(dados, "supplierId");
  if (escolhido) return { ok: true, id: escolhido };

  const documento = texto(dados, "supplierDocument");
  if (!documento) {
    return {
      ok: false,
      mensagem: "Escolha o fornecedor na lista, ou informe o CNPJ/CPF dele.",
      campos: { supplierId: "Obrigatório." },
      traceId: TRACE_LOCAL,
    };
  }

  const limpo = documento.replace(/[^0-9A-Za-z]/g, "").toUpperCase();
  const resposta = await chamarApi<{ items: { id: string; document: string | null }[] }>(
    `/registry/partners?role=supplier&q=${encodeURIComponent(limpo)}&pageSize=5`,
  );
  if (!resposta.ok) {
    return { ok: false, mensagem: resposta.error.message, traceId: resposta.error.traceId };
  }

  const exatos = resposta.data.items.filter((p) => (p.document ?? "").toUpperCase() === limpo);
  if (exatos.length === 1) return { ok: true, id: exatos[0]!.id };
  return {
    ok: false,
    mensagem:
      exatos.length > 1
        ? "Mais de um fornecedor com este documento."
        : `Nenhum fornecedor com o documento "${documento}". Confira o cadastro.`,
    campos: { supplierDocument: "Não encontrado." },
    traceId: TRACE_LOCAL,
  };
}

function corpo(dados: FormData, items: unknown[], supplierId: string) {
  return {
    branchId: texto(dados, "branchId"),
    supplierId,
    ...(texto(dados, "warehouseId") ? { warehouseId: texto(dados, "warehouseId") } : {}),
    paymentTerms: texto(dados, "paymentTerms"),
    expectedAt: texto(dados, "expectedAt"),
    discount: texto(dados, "discount"),
    freight: texto(dados, "freight"),
    insurance: texto(dados, "insurance"),
    otherCosts: texto(dados, "otherCosts"),
    notes: texto(dados, "notes"),
    items,
  };
}

export async function criarCompra(
  _anterior: EstadoDeFormulario,
  dados: FormData,
): Promise<EstadoDeFormulario> {
  const itens = await itensDoFormulario(dados);
  if (!("items" in itens)) return itens;
  const fornecedor = await resolverFornecedor(dados);
  if (!("id" in fornecedor)) return fornecedor;

  const resultado = await chamarApi<{ id: string }>("/purchases/orders", {
    method: "POST",
    body: corpo(dados, itens.items, fornecedor.id),
  });
  if (!resultado.ok) return falha(resultado.error);

  revalidatePath("/compras");
  // Vai para a ficha do que acabou de ser criado: formulario limpo com faixa
  // verde em cima le como "nao salvou".
  redirect(`/compras/${resultado.data.id}`);
}

export async function atualizarCompra(
  _anterior: EstadoDeFormulario,
  dados: FormData,
): Promise<EstadoDeFormulario> {
  const id = texto(dados, "orderId");
  const itens = await itensDoFormulario(dados);
  if (!("items" in itens)) return itens;
  const fornecedor = await resolverFornecedor(dados);
  if (!("id" in fornecedor)) return fornecedor;

  const resultado = await chamarApi(`/purchases/orders/${id}`, {
    method: "PUT",
    body: corpo(dados, itens.items, fornecedor.id),
  });
  if (!resultado.ok) return falha(resultado.error);

  revalidatePath(`/compras/${id}`);
  return { ok: true, mensagem: "Cotação atualizada." };
}

/**
 * Move o documento para o proximo estado.
 *
 * Uma acao para as transicoes manuais, como a API. Os estados de RECEBIMENTO
 * nao passam por aqui: eles sao consequencia do que entrou, e a API recusa
 * marca-los a mao.
 */
export async function moverCompra(
  _anterior: EstadoDeFormulario,
  dados: FormData,
): Promise<EstadoDeFormulario> {
  const id = texto(dados, "orderId");
  const to = texto(dados, "to");

  const resultado = await chamarApi<{ status: string }>(`/purchases/orders/${id}/transitions`, {
    method: "POST",
    body: { to, reason: texto(dados, "reason") },
  });
  if (!resultado.ok) return falha(resultado.error);

  revalidatePath(`/compras/${id}`);
  revalidatePath("/compras");
  return { ok: true, mensagem: MENSAGEM[to] ?? "Documento atualizado." };
}

/**
 * Registra a remessa que chegou.
 *
 * As quantidades vem como listas paralelas por item do pedido, e a linha com
 * quantidade em branco e DESCARTADA: numa remessa parcial a pessoa preenche so
 * o que veio, e mandar zero seria pedir a API para recusar o que ela nem quis
 * receber.
 */
export async function receberMercadoria(
  _anterior: EstadoDeFormulario,
  dados: FormData,
): Promise<EstadoDeFormulario> {
  const id = texto(dados, "orderId");
  const ids = dados.getAll("items.orderItemId").map(String);
  const quantidades = dados.getAll("items.quantity").map(String);
  const precos = dados.getAll("items.unitPrice").map(String);

  const items = ids
    .map((orderItemId, i) => ({
      orderItemId,
      quantity: (quantidades[i] ?? "").trim(),
      preco: (precos[i] ?? "").trim(),
    }))
    .filter((linha) => linha.quantity !== "" && Number.parseFloat(linha.quantity) > 0)
    .map((linha) => ({
      orderItemId: linha.orderItemId,
      quantity: linha.quantity,
      ...(linha.preco ? { unitPrice: linha.preco } : {}),
    }));

  if (items.length === 0) {
    return {
      ok: false,
      mensagem: "Informe a quantidade de ao menos um item que chegou.",
      traceId: TRACE_LOCAL,
    };
  }

  const resultado = await chamarApi<{
    recebimentos: readonly { estoquePendente: boolean }[];
  }>(`/purchases/orders/${id}/receipts`, {
    method: "POST",
    body: {
      warehouseId: texto(dados, "warehouseId"),
      supplierDocument: texto(dados, "supplierDocument"),
      receivedAt: texto(dados, "receivedAt"),
      freight: texto(dados, "freight"),
      insurance: texto(dados, "insurance"),
      otherCosts: texto(dados, "otherCosts"),
      discount: texto(dados, "discount"),
      notes: texto(dados, "notes"),
      items,
    },
  });
  if (!resultado.ok) return falha(resultado.error);

  revalidatePath(`/compras/${id}`);
  revalidatePath("/compras");
  revalidatePath("/compras/recebimentos");
  // O estoque mudou: a tela de saldos precisa refletir a entrada.
  revalidatePath("/estoque");
  // A mensagem NAO pode prometer o que talvez nao tenha acontecido.
  //
  // O recebimento e gravado numa transacao, e a entrada no estoque acontece
  // fora dela - se for recusada, a remessa fica registrada e a mercadoria nao
  // entra. Dizer "entrou no estoque" nesse caso e a mentira mais cara que uma
  // tela pode contar aqui: quem le nao vai conferir o saldo, e a divergencia
  // aparece no inventario, meses depois.
  const pendente = resultado.data.recebimentos.some((r) => r.estoquePendente);
  return {
    ok: true,
    mensagem: pendente
      ? "Recebimento registrado, mas a mercadoria NÃO entrou no estoque. Use “Aplicar no estoque” na remessa marcada."
      : "Recebimento registrado. A mercadoria entrou no estoque com o custo de aquisição.",
  };
}

/**
 * Retoma a entrada no estoque de um recebimento que ficou pendente.
 *
 * Existe porque a entrada acontece FORA da transacao que grava o recebimento:
 * se ela for recusada, o recebimento fica registrado sem estoque. Sem este
 * botao, o conserto so existiria no banco.
 */
export async function retomarEntrada(
  _anterior: EstadoDeFormulario,
  dados: FormData,
): Promise<EstadoDeFormulario> {
  const receiptId = texto(dados, "receiptId");
  const orderId = texto(dados, "orderId");

  const resultado = await chamarApi(`/purchases/receipts/${receiptId}/apply`, { method: "POST" });
  if (!resultado.ok) return falha(resultado.error);

  if (orderId) revalidatePath(`/compras/${orderId}`);
  revalidatePath("/compras/recebimentos");
  revalidatePath("/estoque");
  return { ok: true, mensagem: "Entrada aplicada. A mercadoria está no estoque." };
}

const MENSAGEM: Readonly<Record<string, string>> = Object.freeze({
  ordered: "Pedido emitido. A partir daqui é possível registrar o que chegar.",
  cancelled: "Compra cancelada. O que já tinha chegado continua no estoque.",
});
