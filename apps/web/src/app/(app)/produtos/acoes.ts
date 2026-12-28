"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import {
  createAttributeSchema,
  createAttributeValueSchema,
  createCategorySchema,
  createProductSchema,
  createUnitSchema,
  updateAttributeValueSchema,
  updateCategorySchema,
  updateProductSchema,
} from "@nexora/module-registry/contracts";
import { chamarApi, falha } from "../../../lib/acoes";
import { TRACE_LOCAL, type EstadoDeFormulario } from "../../../lib/formulario";
import { tetoDoFormulario } from "./teto";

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

/**
 * Os atributos vem como listas paralelas, um par por atributo da ficha.
 *
 * O vazio VAI junto: e o que tira a caracteristica do produto, porque na
 * edicao a lista substitui a anterior inteira.
 */
function atributosDoProduto(dados: FormData) {
  const ids = dados.getAll("attributes.attributeId").map(String);
  const valores = dados.getAll("attributes.value").map(String);
  return ids.map((attributeId, i) => ({ attributeId, value: (valores[i] ?? "").trim() }));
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
    labelName: texto(dados, "labelName"),
    labelModel: texto(dados, "labelModel") === "roupa" ? "roupa" : "produto",
    purchasePrice: texto(dados, "purchasePrice"),
    // Desligado sem preco de compra, o campo nao vai no formulario - e vazio
    // tira o percentual, que sozinho nao significa nada.
    costExtraPercent: texto(dados, "costExtraPercent"),
    costPrice: texto(dados, "costPrice"),
    salePrice: texto(dados, "salePrice"),
    // Um teto so: o escolhido leva o valor, o outro vai vazio e e limpo.
    ...tetoDoFormulario(dados),
    netWeight: texto(dados, "netWeight"),
    grossWeight: texto(dados, "grossWeight"),
    width: texto(dados, "width"),
    height: texto(dados, "height"),
    depthCm: texto(dados, "depthCm"),
    ncm: texto(dados, "ncm"),
    cest: texto(dados, "cest"),
    taxOrigin: texto(dados, "taxOrigin"),
    units: unidadesAlternativas(dados),
    attributes: atributosDoProduto(dados),
    variantOf: texto(dados, "variantOf"),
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
  // Volta para a lista, com o produto salvo ja selecionado: e de la que a loja
  // cadastra o proximo, copia ou imprime a etiqueta. Ficar na ficha com campos
  // limpos e mensagem verde lia como "nao salvou".
  redirect(`/produtos?salvo=${resultado.data.id}`);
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
  redirect(`/produtos?salvo=${id}`);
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

// --- Atributos ---------------------------------------------------------------

/**
 * Cria o atributo com os valores, um por linha. Vazio e repetido sao
 * descartados no servidor, sem distinguir caixa.
 */
export async function criarAtributo(
  _anterior: EstadoDeFormulario,
  dados: FormData,
): Promise<EstadoDeFormulario> {
  const entrada = createAttributeSchema.safeParse({
    name: texto(dados, "name"),
    values: texto(dados, "values")
      .split(/\r?\n/)
      .map((v) => v.trim())
      .filter((v) => v.length > 0),
  });
  if (!entrada.success) return doZod(entrada.error);

  const resultado = await chamarApi("/registry/attributes", { method: "POST", body: entrada.data });
  if (!resultado.ok) return falha(resultado.error);

  revalidatePath("/atributos");
  return { ok: true, mensagem: "Característica criada." };
}

export async function acrescentarValor(
  _anterior: EstadoDeFormulario,
  dados: FormData,
): Promise<EstadoDeFormulario> {
  const id = texto(dados, "attributeId");
  if (!id) return falha(erroLocal("Atributo não informado."));
  const entrada = createAttributeValueSchema.safeParse({ value: texto(dados, "value") });
  if (!entrada.success) return doZod(entrada.error);

  const resultado = await chamarApi(`/registry/attributes/${id}/values`, {
    method: "POST",
    body: entrada.data,
  });
  if (!resultado.ok) return falha(resultado.error);

  revalidatePath("/atributos");
  return { ok: true, mensagem: "Valor acrescentado." };
}

/**
 * Renomeia ou liga/desliga um valor. Renomear corrige todos os produtos que o
 * usam; desativar so tira o valor das sugestoes - quem ja o tem, continua.
 */
export async function alterarValor(
  _anterior: EstadoDeFormulario,
  dados: FormData,
): Promise<EstadoDeFormulario> {
  const atributo = texto(dados, "attributeId");
  const valor = texto(dados, "valueId");
  if (!atributo || !valor) return falha(erroLocal("Valor não informado."));
  const ligar = texto(dados, "isActive");
  const entrada = updateAttributeValueSchema.safeParse({
    ...(texto(dados, "value") ? { value: texto(dados, "value") } : {}),
    ...(ligar ? { isActive: ligar === "true" } : {}),
  });
  if (!entrada.success) return doZod(entrada.error);

  const resultado = await chamarApi(`/registry/attributes/${atributo}/values/${valor}`, {
    method: "PATCH",
    body: entrada.data,
  });
  if (!resultado.ok) return falha(resultado.error);

  revalidatePath("/atributos");
  revalidatePath("/produtos");
  return { ok: true, mensagem: "Valor atualizado." };
}

export async function aplicarPacote(
  _anterior: EstadoDeFormulario,
  dados: FormData,
): Promise<EstadoDeFormulario> {
  const id = texto(dados, "packId");
  if (!/^[a-z0-9-]+$/.test(id)) return falha(erroLocal("Pacote não informado."));

  const resultado = await chamarApi<{
    categoriesCreated: number;
    attributesCreated: number;
    valuesCreated: number;
  }>(`/registry/segment-packs/${id}/apply`, { method: "POST" });
  if (!resultado.ok) return falha(resultado.error);

  revalidatePath("/atributos");
  revalidatePath("/categorias");
  const r = resultado.data;
  const nada = r.categoriesCreated + r.attributesCreated + r.valuesCreated === 0;
  return {
    ok: true,
    mensagem: nada
      ? "O pacote já estava aplicado: nada novo a acrescentar."
      : `Pacote aplicado: ${r.categoriesCreated} categoria(s), ${r.attributesCreated} atributo(s) e ${r.valuesCreated} valor(es) novos.`,
  };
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
