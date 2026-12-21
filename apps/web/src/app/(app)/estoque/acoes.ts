"use server";

import { revalidatePath } from "next/cache";
import {
  createMoveSchema,
  createWarehouseSchema,
  lossSchema,
  openCountSchema,
  setLimitsSchema,
  transferSchema,
} from "@nexora/module-inventory/contracts";
import { chamarApi, falha } from "../../../lib/acoes";
import { acharProdutoPorCodigo } from "../../../lib/produto-por-codigo";
import { TRACE_LOCAL, type EstadoDeFormulario } from "../../../lib/formulario";

/**
 * Estoque: lancamento, transferencia, deposito, limites e contagem.
 *
 * Os schemas vem do MODULO. Duplicar a regra entre tela e API e o caminho mais
 * curto para as duas discordarem: a tela aceita, a API recusa, e o operador ve
 * uma mensagem sobre um campo que ele preencheu como a tela pediu.
 */

/**
 * Um campo do formulario, como esta.
 *
 * Vazio e enviado VAZIO, e nao omitido: o vazio e o que apaga o valor gravado.
 */
function texto(dados: FormData, campo: string): string {
  const valor = dados.get(campo);
  return typeof valor === "string" ? valor.trim() : "";
}

/**
 * O produto do formulario: id escolhido na lista, ou codigo digitado.
 *
 * Nada de `<select>` com o catalogo inteiro: com 200 mil produtos, os 200
 * primeiros escondem o resto e a pessoa conclui que o produto nao existe. No
 * deposito, alias, o caminho natural e bipar o codigo de barras.
 */
async function produtoDoFormulario(
  dados: FormData,
): Promise<{ readonly ok: true; readonly id: string } | EstadoDeFormulario> {
  const escolhido = texto(dados, "productId");
  if (escolhido) return { ok: true, id: escolhido };

  const achado = await acharProdutoPorCodigo(texto(dados, "productCode"));
  if (achado.ok) return achado;
  return {
    ok: false,
    mensagem: "Confira os campos marcados.",
    campos: { productCode: achado.mensagem },
    traceId: TRACE_LOCAL,
  };
}

export async function lancarMovimento(
  _anterior: EstadoDeFormulario,
  dados: FormData,
): Promise<EstadoDeFormulario> {
  const produto = await produtoDoFormulario(dados);
  if (!("id" in produto)) return produto;

  const entrada = createMoveSchema.safeParse({
    warehouseId: texto(dados, "warehouseId"),
    productId: produto.id,
    kind: texto(dados, "kind"),
    quantity: texto(dados, "quantity"),
    unitCost: texto(dados, "unitCost"),
    notes: texto(dados, "notes"),
  });
  if (!entrada.success) return doZod(entrada.error);

  const resultado = await chamarApi<{ saldoDepois: string }>("/inventory/moves", {
    method: "POST",
    body: entrada.data,
  });
  if (!resultado.ok) return falha(resultado.error);

  revalidatePath("/estoque");
  return { ok: true, mensagem: `Lançado. Saldo agora: ${resultado.data.saldoDepois}.` };
}

export async function transferir(
  _anterior: EstadoDeFormulario,
  dados: FormData,
): Promise<EstadoDeFormulario> {
  const produto = await produtoDoFormulario(dados);
  if (!("id" in produto)) return produto;

  const entrada = transferSchema.safeParse({
    origemId: texto(dados, "origemId"),
    destinoId: texto(dados, "destinoId"),
    productId: produto.id,
    quantity: texto(dados, "quantity"),
    notes: texto(dados, "notes"),
  });
  if (!entrada.success) return doZod(entrada.error);

  const resultado = await chamarApi<{ saida: { saldoDepois: string } }>("/inventory/transfers", {
    method: "POST",
    body: entrada.data,
  });
  if (!resultado.ok) return falha(resultado.error);

  revalidatePath("/estoque");
  return { ok: true, mensagem: "Transferência lançada nos dois depósitos." };
}

/**
 * Quebra ou avaria: a peca saiu do estoque sem ser vendida.
 *
 * O custo NAO vai no corpo: e o banco que o fixa pelo custo medio do momento.
 * Se a tela mandasse, quem lanca a quebra escolheria quanto ela custou.
 */
export async function registrarQuebra(
  _anterior: EstadoDeFormulario,
  dados: FormData,
): Promise<EstadoDeFormulario> {
  const produto = await produtoDoFormulario(dados);
  if (!("id" in produto)) return produto;

  const entrada = lossSchema.safeParse({
    warehouseId: texto(dados, "warehouseId"),
    productId: produto.id,
    quantity: texto(dados, "quantity"),
    reason: texto(dados, "reason"),
  });
  if (!entrada.success) return doZod(entrada.error);

  const resultado = await chamarApi<{ saldoDepois: string }>("/inventory/losses", {
    method: "POST",
    body: entrada.data,
  });
  if (!resultado.ok) return falha(resultado.error);

  revalidatePath("/estoque/quebras");
  revalidatePath("/estoque");
  return { ok: true, mensagem: `Quebra registrada. Saldo agora: ${resultado.data.saldoDepois}.` };
}

export async function criarDeposito(
  _anterior: EstadoDeFormulario,
  dados: FormData,
): Promise<EstadoDeFormulario> {
  const entrada = createWarehouseSchema.safeParse({
    branchId: texto(dados, "branchId"),
    code: texto(dados, "code"),
    name: texto(dados, "name"),
    isDefault: dados.get("isDefault") === "on",
    isActive: true,
    allowNegative: dados.get("allowNegative") === "on",
  });
  if (!entrada.success) return doZod(entrada.error);

  const resultado = await chamarApi("/inventory/warehouses", {
    method: "POST",
    body: entrada.data,
  });
  if (!resultado.ok) return falha(resultado.error);

  revalidatePath("/estoque/depositos");
  revalidatePath("/estoque");
  return { ok: true, mensagem: "Depósito criado." };
}

export async function definirLimites(
  _anterior: EstadoDeFormulario,
  dados: FormData,
): Promise<EstadoDeFormulario> {
  const entrada = setLimitsSchema.safeParse({
    warehouseId: texto(dados, "warehouseId"),
    productId: texto(dados, "productId"),
    minimum: texto(dados, "minimum"),
    maximum: texto(dados, "maximum"),
  });
  if (!entrada.success) return doZod(entrada.error);

  const resultado = await chamarApi("/inventory/limits", { method: "POST", body: entrada.data });
  if (!resultado.ok) return falha(resultado.error);

  revalidatePath("/estoque");
  return { ok: true, mensagem: "Mínimo e máximo atualizados." };
}

export async function abrirContagem(
  _anterior: EstadoDeFormulario,
  dados: FormData,
): Promise<EstadoDeFormulario> {
  const entrada = openCountSchema.safeParse({
    warehouseId: texto(dados, "warehouseId"),
    notes: texto(dados, "notes"),
  });
  if (!entrada.success) return doZod(entrada.error);

  const resultado = await chamarApi("/inventory/counts", { method: "POST", body: entrada.data });
  if (!resultado.ok) return falha(resultado.error);

  revalidatePath("/estoque/contagem");
  return { ok: true, mensagem: "Contagem aberta." };
}

export async function anotarContagem(
  _anterior: EstadoDeFormulario,
  dados: FormData,
): Promise<EstadoDeFormulario> {
  const countId = texto(dados, "countId");
  const resultado = await chamarApi<{ difference: string; productName: string }>(
    `/inventory/counts/${countId}/items`,
    {
      method: "POST",
      body: {
        productId: texto(dados, "productId"),
        countedQuantity: texto(dados, "countedQuantity"),
        notes: texto(dados, "notes"),
      },
    },
  );
  if (!resultado.ok) return falha(resultado.error);

  revalidatePath(`/estoque/contagem/${countId}`);
  return {
    ok: true,
    mensagem: `${resultado.data.productName}: divergência de ${resultado.data.difference}.`,
  };
}

export async function fecharContagem(
  _anterior: EstadoDeFormulario,
  dados: FormData,
): Promise<EstadoDeFormulario> {
  const countId = texto(dados, "countId");
  const resultado = await chamarApi<{ divergentes: number; ajustes: number }>(
    `/inventory/counts/${countId}/close`,
    { method: "POST", body: {} },
  );
  if (!resultado.ok) return falha(resultado.error);

  revalidatePath(`/estoque/contagem/${countId}`);
  revalidatePath("/estoque");
  return {
    ok: true,
    mensagem: `Contagem fechada: ${resultado.data.divergentes} divergência(s), ${resultado.data.ajustes} ajuste(s) lançado(s).`,
  };
}

export async function cancelarContagem(
  _anterior: EstadoDeFormulario,
  dados: FormData,
): Promise<EstadoDeFormulario> {
  const countId = texto(dados, "countId");
  const resultado = await chamarApi(`/inventory/counts/${countId}/cancel`, {
    method: "POST",
    body: {},
  });
  if (!resultado.ok) return falha(resultado.error);

  revalidatePath(`/estoque/contagem/${countId}`);
  return { ok: true, mensagem: "Contagem cancelada. Nenhum ajuste foi lançado." };
}

/** Erro de validacao local, na mesma forma do envelope da API. */
function doZod(erro: { issues: readonly { path: readonly PropertyKey[]; message: string }[] }) {
  return falha({
    code: "VALIDATION_FAILED",
    message: "Confira os campos marcados.",
    details: erro.issues.map((i) => ({ field: i.path.join("."), message: i.message })),
    traceId: TRACE_LOCAL,
  });
}
