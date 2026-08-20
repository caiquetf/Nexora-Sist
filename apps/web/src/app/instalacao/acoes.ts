"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { chamarApi, falha } from "../../lib/acoes";
import { TRACE_LOCAL, type EstadoDeFormulario } from "../../lib/formulario";

/**
 * Instalacao inicial: a empresa e o primeiro proprietario.
 *
 * A rota da API e publica por necessidade - um sistema recem-instalado nao tem
 * ninguem autenticado para criar o primeiro alguem - e so responde enquanto a
 * tabela de usuarios esta vazia. A janela se fecha para sempre no instante em
 * que o primeiro usuario existe.
 */

const entradaSchema = z.object({
  company: z.object({
    legalName: z.string().trim().min(1, "informe a razão social").max(300),
    tradeName: z.string().trim().max(300).optional(),
    document: z
      .string()
      .trim()
      // Pontuacao entra no que se digita e nao no que se guarda: o banco guarda
      // so digitos, e `12.345.678/0001-90` e `12345678000190` gravados como
      // valores diferentes cadastrariam a mesma empresa duas vezes.
      .transform((v) => v.replace(/\D/g, ""))
      .refine(
        (v) => v.length === 11 || v.length === 14,
        "informe um CPF (11) ou CNPJ (14 dígitos)",
      ),
    baseCurrency: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z]{3}$/, "moeda no formato ISO 4217, como BRL"),
  }),
  owner: z.object({
    name: z.string().trim().min(1, "informe o nome").max(200),
    email: z.string().trim().toLowerCase().email("e-mail inválido").max(320),
    password: z.string().min(12, "a senha precisa de pelo menos 12 caracteres").max(1024),
  }),
  branchName: z.string().trim().min(1, "informe o nome da primeira filial").max(200),
});

function texto(dados: FormData, campo: string): string {
  const valor = dados.get(campo);
  return typeof valor === "string" ? valor : "";
}

export async function instalar(
  _anterior: EstadoDeFormulario,
  dados: FormData,
): Promise<EstadoDeFormulario> {
  const nomeFantasia = texto(dados, "tradeName").trim();
  const entrada = entradaSchema.safeParse({
    company: {
      legalName: texto(dados, "legalName"),
      ...(nomeFantasia.length > 0 ? { tradeName: nomeFantasia } : {}),
      document: texto(dados, "document"),
      baseCurrency: texto(dados, "baseCurrency") || "BRL",
    },
    owner: {
      name: texto(dados, "name"),
      email: texto(dados, "email"),
      password: texto(dados, "password"),
    },
    branchName: texto(dados, "branchName") || "Matriz",
  });

  if (!entrada.success) {
    return falha({
      code: "VALIDATION_FAILED",
      message: "Confira os campos destacados.",
      details: entrada.error.issues.map((i) => ({
        // O caminho e aninhado (`company.document`); a tela nomeia os campos
        // pela ULTIMA parte, que e o que o formulario conhece.
        field: String(i.path[i.path.length - 1] ?? ""),
        message: i.message,
      })),
      traceId: TRACE_LOCAL,
    });
  }

  const resultado = await chamarApi("/bootstrap", { method: "POST", body: entrada.data });
  if (!resultado.ok) return falha(resultado.error);

  // Vai para a entrada em vez de abrir a sessao sozinho: a primeira coisa que o
  // proprietario faz e provar que a senha que ele acabou de definir funciona.
  // Descobrir que ela nao funciona so no dia seguinte, sem nenhuma outra conta
  // na instalacao, seria o pior comeco possivel.
  redirect("/entrar?instalado=1");
}
