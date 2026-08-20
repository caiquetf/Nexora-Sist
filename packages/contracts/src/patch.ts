import { z } from "zod";

/**
 * A versao PATCH de um schema de criacao.
 *
 * `schema.partial()` parece ser isto e NAO e. No Zod 4, `partial` so envolve
 * cada campo em `ZodOptional`: um `.default()` declarado no campo continua
 * disparando quando o campo nao vem. O corpo `{"legalName":"ACME"}` chegava ao
 * servico como
 *
 *     { legalName: "ACME", isActive: true, addresses: [], contacts: [] }
 *
 * e o servico, que grava o que for diferente de `undefined`, apagava todos os
 * enderecos e contatos do parceiro. Quem mandou o PATCH nao pediu nada disso e
 * nao tem como saber que aconteceu.
 *
 * O defeito nao aparecia na interface porque os formularios reenviam o corpo
 * inteiro. Aparece para quem integra com a API - e a API e produto
 * (briefing 17).
 *
 * Por isso o padrao e retirado do campo, e nao apenas tornado opcional: num
 * PATCH, campo ausente significa "nao mexa", nunca "volte ao padrao de
 * fabrica". Essa distincao e o contrato inteiro do metodo.
 *
 * O que NAO e removido: os padroes de objetos aninhados (um endereco dentro da
 * lista de enderecos). La o padrao esta certo, porque a lista chega inteira -
 * quem manda `addresses` esta declarando a lista toda, e cada item e novo.
 */
export function parcialParaPatch<T extends z.ZodRawShape>(
  objeto: z.ZodObject<T>,
): z.ZodObject<ParaPatch<T>> {
  const campos = Object.fromEntries(
    Object.entries(objeto.shape).map(([nome, campo]) => [nome, semPadrao(campo).optional()]),
  );
  return z.object(campos) as unknown as z.ZodObject<ParaPatch<T>>;
}

/** O campo sem a camada de padrao, preservando validacoes (`max`, `regex`, ...). */
function semPadrao(campo: z.core.$ZodType): z.ZodType {
  const tipado = campo as z.ZodType;
  return tipado instanceof z.ZodDefault ? (tipado.def.innerType as z.ZodType) : tipado;
}

type SemPadrao<T> = T extends z.ZodDefault<infer Interno> ? Interno : T;

export type ParaPatch<T extends z.ZodRawShape> = {
  [K in keyof T]: SemPadrao<T[K]> extends z.core.SomeType ? z.ZodOptional<SemPadrao<T[K]>> : never;
};
