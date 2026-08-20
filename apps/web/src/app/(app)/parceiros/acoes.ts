"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createPartnerSchema, updatePartnerSchema } from "@nexora/module-registry/contracts";
import { chamarApi, falha } from "../../../lib/acoes";
import { TRACE_LOCAL, type EstadoDeFormulario } from "../../../lib/formulario";

/**
 * Criacao e edicao de parceiro.
 *
 * Os schemas vem do MODULO, e nao sao reescritos aqui. Duplicar a regra de
 * validacao entre tela e API e o caminho mais curto para as duas discordarem: a
 * tela aceita, a API recusa, e o operador ve uma mensagem sobre um campo que
 * ele preencheu como a tela pediu. Aqui o Zod evita uma ida a rede; la ele e o
 * que vale, porque a API e publica e nao pode confiar em nada que chegue pronto
 * desta tela.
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
 * Enderecos e contatos vem do formulario como listas paralelas.
 *
 * `addresses.street` repetido N vezes, `addresses.city` repetido N vezes, e a
 * posicao amarra os dois. E o que um `<form>` sem JavaScript consegue enviar - e
 * a tela precisa funcionar assim, porque a rede de uma loja cai e o operador
 * continua tendo cliente na frente dele.
 */
function listaDeEnderecos(dados: FormData) {
  const ruas = dados.getAll("addresses.street").map(String);
  const padrao = texto(dados, "addresses.default");
  return (
    ruas
      .map((street, i) => ({
        street: street.trim(),
        number: String(dados.getAll("addresses.number")[i] ?? "").trim(),
        district: String(dados.getAll("addresses.district")[i] ?? "").trim(),
        city: String(dados.getAll("addresses.city")[i] ?? "").trim(),
        state: String(dados.getAll("addresses.state")[i] ?? "").trim(),
        zipCode: String(dados.getAll("addresses.zipCode")[i] ?? "").trim(),
        complement: String(dados.getAll("addresses.complement")[i] ?? "").trim(),
        kind: String(dados.getAll("addresses.kind")[i] ?? "main"),
        country: "BR",
        // Um radio so: dois checkboxes marcados seriam recusados pelo banco, e a
        // recusa chegaria depois de a pessoa preencher tudo.
        isDefault: padrao === String(i),
      }))
      // Linha em branco e a linha vazia que a tela sempre oferece no fim. Envia-la
      // faria o formulario recusar por "rua obrigatoria" um campo que ninguem
      // quis preencher.
      .filter((e) => e.street.length > 0)
  );
}

function listaDeContatos(dados: FormData) {
  const nomes = dados.getAll("contacts.name").map(String);
  return nomes
    .map((name, i) => ({
      name: name.trim(),
      role: String(dados.getAll("contacts.role")[i] ?? "").trim(),
      email: String(dados.getAll("contacts.email")[i] ?? "").trim(),
      phone: String(dados.getAll("contacts.phone")[i] ?? "").trim(),
    }))
    .filter((c) => c.name.length > 0);
}

function corpo(dados: FormData) {
  return {
    roles: dados.getAll("roles").filter((v): v is string => typeof v === "string"),
    personType: texto(dados, "personType"),
    legalName: texto(dados, "legalName"),
    tradeName: texto(dados, "tradeName"),
    document: texto(dados, "document"),
    stateRegistration: texto(dados, "stateRegistration"),
    municipalRegistration: texto(dados, "municipalRegistration"),
    icmsTaxpayer: texto(dados, "icmsTaxpayer") || "not_contributor",
    email: texto(dados, "email"),
    phone: texto(dados, "phone"),
    notes: texto(dados, "notes"),
    addresses: listaDeEnderecos(dados),
    contacts: listaDeContatos(dados),
  };
}

export async function criarParceiro(
  _anterior: EstadoDeFormulario,
  dados: FormData,
): Promise<EstadoDeFormulario> {
  const entrada = createPartnerSchema.safeParse({ ...corpo(dados), isActive: true });
  if (!entrada.success) return doZod(entrada.error);

  const resultado = await chamarApi<{ id: string }>("/registry/partners", {
    method: "POST",
    body: entrada.data,
  });
  if (!resultado.ok) return falha(resultado.error);

  revalidatePath("/parceiros");
  // Vai para a ficha do que acabou de ser criado, e nao fica no formulario.
  //
  // Ficar produzia o pior desfecho possivel de um cadastro: os campos limpos e
  // uma mensagem verde em cima - que le como "nao salvou" para qualquer pessoa
  // que nao esteja lendo a mensagem com atencao. A ficha preenchida e a prova
  // de que salvou, e ja e o lugar de corrigir o que ficou errado.
  //
  // `redirect` lanca uma excecao de controle do Next: nada abaixo dele roda, e
  // ele nao pode estar dentro de um `try`.
  redirect(`/parceiros/${resultado.data.id}`);
}

export async function atualizarParceiro(
  _anterior: EstadoDeFormulario,
  dados: FormData,
): Promise<EstadoDeFormulario> {
  const id = texto(dados, "partnerId");
  if (!id) return falha(erroLocal("Parceiro não informado."));

  const entrada = updatePartnerSchema.safeParse({
    ...corpo(dados),
    isActive: dados.get("isActive") === "on",
  });
  if (!entrada.success) return doZod(entrada.error);

  const resultado = await chamarApi(`/registry/partners/${id}`, {
    method: "PATCH",
    body: entrada.data,
  });
  if (!resultado.ok) return falha(resultado.error);

  revalidatePath("/parceiros");
  return { ok: true, mensagem: "Parceiro atualizado." };
}

/**
 * Remocao LOGICA.
 *
 * Cadastro se desativa; movimento se estorna. O parceiro sai da lista e o
 * registro fica - toda venda e nota que apontam para ele continuam legiveis, e
 * o mesmo documento pode ser cadastrado de novo.
 */
export async function removerParceiro(
  _anterior: EstadoDeFormulario,
  dados: FormData,
): Promise<EstadoDeFormulario> {
  const id = texto(dados, "partnerId");
  if (!id) return falha(erroLocal("Parceiro não informado."));

  const resultado = await chamarApi(`/registry/partners/${id}`, { method: "DELETE" });
  if (!resultado.ok) return falha(resultado.error);

  revalidatePath("/parceiros");
  return { ok: true, mensagem: "Parceiro removido da lista. O histórico dele continua inteiro." };
}

function erroLocal(mensagem: string) {
  return { code: "VALIDATION_FAILED", message: mensagem, details: [], traceId: TRACE_LOCAL };
}

/** Mesma forma de erro do envelope da API, para a tela nao ter dois tratamentos. */
function doZod(erro: {
  issues: readonly { path: PropertyKey[]; message: string }[];
}): EstadoDeFormulario {
  return falha({
    code: "VALIDATION_FAILED",
    message: "Confira os campos destacados.",
    // Caminho inteiro: `addresses.0.state` precisa chegar diferente de
    // `document`, senao a tela marca o campo errado - e a pessoa corrige o que
    // estava certo.
    details: erro.issues.map((i) => ({
      field: i.path.map(String).join("."),
      message: i.message,
    })),
    traceId: TRACE_LOCAL,
  });
}
