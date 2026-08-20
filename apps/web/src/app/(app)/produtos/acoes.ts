"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import {
  createCategorySchema,
  createProductSchema,
  createUnitSchema,
  updateCategorySchema,
  updateProductSchema,
} from "@nexora/module-registry/contracts";
import { chamarApi, falha } from "../../../lib/acoes";
import { TRACE_LOCAL, type EstadoDeFormulario } from "../../../lib/formulario";

/**
 * Produtos, categorias e unidades.
 *
 * Os schemas vem do MODULO. Duplicar a regra entre tela e API e o caminho mais
 * curto para as duas discordarem: a tela aceita, a API recusa, e o operador ve
 * uma mensagem sobre um campo que ele preencheu como a tela pediu.
 */

/**
 * Um campo do formulario, como esta.
 *
 * Campo vazio e enviado VAZIO, e nao omitido: o vazio e o que apaga o valor
 * gravado. Enquanto ele virava `undefined`, a chave sumia do corpo e o PATCH
 * lia "nao mexa" - nao havia como apagar pela tela um codigo de barras errado
 * nem um documento digitado por engano. O schema do modulo converte o vazio em
 * `null`, que e o "apague" do lado da API.
 */
function texto(dados: FormData, campo: string): string {
  const valor = dados.get(campo);
  return typeof valor === "string" ? valor.trim() : "";
}

/**
 * As unidades alternativas vem como listas paralelas.
 *
 * A linha em branco que a tela sempre oferece no fim e descartada: envia-la
 * faria o formulario recusar por "unidade obrigatoria" um campo que ninguem
 * quis preencher.
 */
function unidadesAlternativas(dados: FormData) {
  const ids = dados.getAll("units.unitId").map(String);
  return ids
    .map((unitId, i) => ({
      unitId: unitId.trim(),
      factor: String(dados.getAll("units.factor")[i] ?? "").trim(),
      barcode: String(dados.getAll("units.barcode")[i] ?? "").trim(),
    }))
    .filter((u) => u.unitId.length > 0 && u.factor.length > 0);
}

function corpoDoProduto(dados: FormData) {
  return {
    sku: texto(dados, "sku"),
    name: texto(dados, "name"),
    barcode: texto(dados, "barcode"),
    description: texto(dados, "description"),
    kind: texto(dados, "kind") || "product",
    categoryId: texto(dados, "categoryId"),
    unitId: texto(dados, "unitId"),
    costPrice: texto(dados, "costPrice"),
    salePrice: texto(dados, "salePrice"),
    netWeight: texto(dados, "netWeight"),
    grossWeight: texto(dados, "grossWeight"),
    width: texto(dados, "width"),
    height: texto(dados, "height"),
    depthCm: texto(dados, "depthCm"),
    ncm: texto(dados, "ncm"),
    cest: texto(dados, "cest"),
    taxOrigin: texto(dados, "taxOrigin"),
    units: unidadesAlternativas(dados),
  };
}

export async function criarProduto(
  _anterior: EstadoDeFormulario,
  dados: FormData,
): Promise<EstadoDeFormulario> {
  const entrada = createProductSchema.safeParse({ ...corpoDoProduto(dados), isActive: true });
  if (!entrada.success) return doZod(entrada.error);

  const resultado = await chamarApi<{ id: string }>("/registry/products", {
    method: "POST",
    body: entrada.data,
  });
  if (!resultado.ok) return falha(resultado.error);

  revalidatePath("/produtos");
  // Vai para a ficha do que foi criado: campos limpos com uma mensagem verde em
  // cima leem como "nao salvou".
  redirect(`/produtos/${resultado.data.id}`);
}

export async function atualizarProduto(
  _anterior: EstadoDeFormulario,
  dados: FormData,
): Promise<EstadoDeFormulario> {
  const id = texto(dados, "productId");
  if (!id) return falha(erroLocal("Produto não informado."));

  const entrada = updateProductSchema.safeParse({
    ...corpoDoProduto(dados),
    isActive: dados.get("isActive") === "on",
  });
  if (!entrada.success) return doZod(entrada.error);

  const resultado = await chamarApi(`/registry/products/${id}`, {
    method: "PATCH",
    body: entrada.data,
  });
  if (!resultado.ok) return falha(resultado.error);

  revalidatePath("/produtos");
  return { ok: true, mensagem: "Produto atualizado." };
}

export async function removerProduto(
  _anterior: EstadoDeFormulario,
  dados: FormData,
): Promise<EstadoDeFormulario> {
  const id = texto(dados, "productId");
  if (!id) return falha(erroLocal("Produto não informado."));

  const resultado = await chamarApi(`/registry/products/${id}`, { method: "DELETE" });
  if (!resultado.ok) return falha(resultado.error);

  revalidatePath("/produtos");
  redirect("/produtos");
}

export async function criarCategoria(
  _anterior: EstadoDeFormulario,
  dados: FormData,
): Promise<EstadoDeFormulario> {
  const entrada = createCategorySchema.safeParse({
    name: texto(dados, "name"),
    parentId: texto(dados, "parentId"),
    isActive: true,
  });
  if (!entrada.success) return doZod(entrada.error);

  const resultado = await chamarApi("/registry/categories", {
    method: "POST",
    body: entrada.data,
  });
  if (!resultado.ok) return falha(resultado.error);

  revalidatePath("/categorias");
  revalidatePath("/produtos");
  return { ok: true, mensagem: "Categoria criada." };
}

export async function moverCategoria(
  _anterior: EstadoDeFormulario,
  dados: FormData,
): Promise<EstadoDeFormulario> {
  const id = texto(dados, "categoryId");
  if (!id) return falha(erroLocal("Categoria não informada."));

  const pai = texto(dados, "parentId");
  const entrada = updateCategorySchema.safeParse({
    ...(texto(dados, "name") ? { name: texto(dados, "name") } : {}),
    // Vazio significa RAIZ, e nao "nao mexa": sao coisas diferentes, e
    // confundi-las deixaria a categoria presa onde esta para sempre.
    parentId: pai.length > 0 ? pai : null,
  });
  if (!entrada.success) return doZod(entrada.error);

  const resultado = await chamarApi(`/registry/categories/${id}`, {
    method: "PATCH",
    body: entrada.data,
  });
  if (!resultado.ok) return falha(resultado.error);

  revalidatePath("/categorias");
  revalidatePath("/produtos");
  return { ok: true, mensagem: "Categoria atualizada." };
}

export async function removerCategoria(
  _anterior: EstadoDeFormulario,
  dados: FormData,
): Promise<EstadoDeFormulario> {
  const id = texto(dados, "categoryId");
  if (!id) return falha(erroLocal("Categoria não informada."));

  const resultado = await chamarApi(`/registry/categories/${id}`, { method: "DELETE" });
  if (!resultado.ok) return falha(resultado.error);

  revalidatePath("/categorias");
  revalidatePath("/produtos");
  return { ok: true, mensagem: "Categoria apagada." };
}

export async function criarUnidade(
  _anterior: EstadoDeFormulario,
  dados: FormData,
): Promise<EstadoDeFormulario> {
  const entrada = createUnitSchema.safeParse({
    code: texto(dados, "code"),
    name: texto(dados, "name"),
    decimals: texto(dados, "decimals") || "0",
    isActive: true,
  });
  if (!entrada.success) return doZod(entrada.error);

  const resultado = await chamarApi("/registry/units", { method: "POST", body: entrada.data });
  if (!resultado.ok) return falha(resultado.error);

  revalidatePath("/categorias");
  revalidatePath("/produtos");
  return { ok: true, mensagem: "Unidade criada." };
}

function erroLocal(mensagem: string) {
  return { code: "VALIDATION_FAILED", message: mensagem, details: [], traceId: TRACE_LOCAL };
}

function doZod(erro: {
  issues: readonly { path: PropertyKey[]; message: string }[];
}): EstadoDeFormulario {
  return falha({
    code: "VALIDATION_FAILED",
    message: "Confira os campos destacados.",
    // Caminho inteiro: `units.0.factor` precisa chegar diferente de `sku`,
    // senao a tela marca o campo errado e a pessoa corrige o que estava certo.
    details: erro.issues.map((i) => ({
      field: i.path.map(String).join("."),
      message: i.message,
    })),
    traceId: TRACE_LOCAL,
  });
}
