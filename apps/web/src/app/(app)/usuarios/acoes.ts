"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createUserSchema, updateUserSchema } from "@nexora/contracts";
import { chamarApi, falha } from "../../../lib/acoes";
import { TRACE_LOCAL, type EstadoDeFormulario } from "../../../lib/formulario";

/**
 * Criacao e edicao de usuario.
 *
 * A validacao com Zod acontece nos DOIS lados, e nao por descuido: aqui ela
 * evita uma ida a rede para receber a mesma recusa, e la ela e a que vale -
 * a API e publica (briefing 17) e nao pode confiar em nada que chegue pronto
 * desta tela.
 */

function texto(dados: FormData, campo: string): string {
  const valor = dados.get(campo);
  return typeof valor === "string" ? valor : "";
}

export async function criarUsuario(
  _anterior: EstadoDeFormulario,
  dados: FormData,
): Promise<EstadoDeFormulario> {
  const entrada = createUserSchema.safeParse({
    email: texto(dados, "email"),
    name: texto(dados, "name"),
    password: texto(dados, "password"),
    role: texto(dados, "role"),
    branchIds: dados.getAll("branchIds").filter((v): v is string => typeof v === "string"),
  });
  if (!entrada.success) return doZod(entrada.error);

  const resultado = await chamarApi<{ id: string }>("/users", {
    method: "POST",
    body: entrada.data,
  });
  if (!resultado.ok) return falha(resultado.error);

  revalidatePath("/usuarios");
  // Vai para a ficha de quem acabou de ser criado, e nao fica no formulario:
  // campos limpos com uma mensagem verde em cima leem como "nao salvou".
  redirect(`/usuarios/${resultado.data.id}`);
}

export async function atualizarUsuario(
  _anterior: EstadoDeFormulario,
  dados: FormData,
): Promise<EstadoDeFormulario> {
  const id = texto(dados, "userId");
  if (!id) return { ok: false, mensagem: "Usuário não informado." };

  const entrada = updateUserSchema.safeParse({
    name: texto(dados, "name"),
    role: texto(dados, "role"),
    isActive: dados.get("isActive") === "on",
    branchIds: dados.getAll("branchIds").filter((v): v is string => typeof v === "string"),
  });
  if (!entrada.success) return doZod(entrada.error);

  const resultado = await chamarApi(`/users/${id}`, { method: "PATCH", body: entrada.data });
  if (!resultado.ok) return falha(resultado.error);

  revalidatePath("/usuarios");
  return { ok: true, mensagem: "Usuário atualizado." };
}

/** Mesma forma de erro do envelope da API, para a tela nao ter dois tratamentos. */
function doZod(erro: {
  issues: readonly { path: PropertyKey[]; message: string }[];
}): EstadoDeFormulario {
  return falha({
    code: "VALIDATION_FAILED",
    message: "Confira os campos destacados.",
    details: erro.issues.map((i) => ({ field: String(i.path[0] ?? ""), message: i.message })),
    traceId: TRACE_LOCAL,
  });
}
