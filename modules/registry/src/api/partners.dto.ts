import { booleanoDeQueryCom, parcialParaPatch } from "@nexora/contracts";
import { z } from "zod";
import { normalizarDocumento, validarDocumento } from "../domain/documento.js";

/**
 * O que entra pela borda HTTP.
 *
 * A validacao de documento acontece AQUI e tambem no dominio: aqui para devolver
 * o campo errado com a mensagem certa, la porque a importacao de CSV nao passa
 * por este schema e precisa da mesma regra. Duplicar a chamada e barato;
 * duplicar a regra seria o erro.
 */

const uf = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z]{2}$/, "use a sigla de duas letras, como SP");

const texto = (max: number) => z.string().trim().min(1).max(max);

/**
 * Texto opcional que pode ser LIMPO.
 *
 * Campo vazio vira `null`, e nao `undefined`. Num PATCH as duas coisas sao
 * diferentes: `undefined` e "nao mexa", `null` e "apague". Enquanto vazio virava
 * `undefined`, apagar um CPF gravado por engano era impossivel - a tela mandava
 * o campo vazio, a API entendia "nao mexa" e respondia 200 sem ter mudado nada.
 * O valor errado continuava la, e nada dizia isso a quem tentou.
 */
const opcional = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => (v.length === 0 ? null : v))
    .nullable()
    .optional();

/** E-mail opcional. Vazio limpa, em vez de ser recusado como e-mail invalido. */
const emailOpcional = () =>
  z
    .union([z.literal(""), z.email("e-mail inválido").max(320)])
    .transform((v) => (v === "" ? null : v))
    .nullable()
    .optional();

export const PERSON_TYPE = z.enum(["individual", "company", "foreign"]);
export const PARTNER_ROLE = z.enum(["customer", "supplier"]);

export const addressSchema = z.object({
  label: opcional(120),
  kind: z.enum(["main", "billing", "shipping"]).default("main"),
  zipCode: opcional(16),
  street: texto(200),
  number: opcional(32),
  complement: opcional(120),
  district: opcional(120),
  city: texto(120),
  state: uf,
  country: z.string().trim().toUpperCase().length(2).default("BR"),
  isDefault: z.boolean().default(false),
});
export type AddressInput = z.infer<typeof addressSchema>;

export const contactSchema = z.object({
  name: texto(120),
  role: opcional(80),
  email: emailOpcional(),
  phone: opcional(32),
  notes: opcional(500),
});
export type ContactInput = z.infer<typeof contactSchema>;

const base = z.object({
  // Nunca vazio: um parceiro que nao e cliente nem fornecedor nao tem por que
  // estar cadastrado, e viraria lixo que ninguem sabe de onde veio.
  roles: z.array(PARTNER_ROLE).min(1, "escolha ao menos cliente ou fornecedor"),
  personType: PERSON_TYPE,
  legalName: texto(200),
  tradeName: opcional(200),
  document: opcional(20),
  stateRegistration: opcional(32),
  municipalRegistration: opcional(32),
  icmsTaxpayer: z.enum(["contributor", "exempt", "not_contributor"]).default("not_contributor"),
  email: emailOpcional(),
  phone: opcional(32),
  notes: opcional(2000),
  isActive: z.boolean().default(true),
  addresses: z.array(addressSchema).max(50).default([]),
  contacts: z.array(contactSchema).max(50).default([]),
});

/**
 * Documento coerente com o tipo de pessoa.
 *
 * Trocar CPF por CNPJ e o engano de cadastro mais comum, e passa despercebido
 * porque os dois "parecem numero de documento". So aparece meses depois, quando
 * a nota e recusada - e ai ninguem lembra de onde aquele cliente veio.
 *
 * Estrangeiro nao tem nem um nem outro: exigir documento dele obrigaria a
 * inventar um numero falso para conseguir cadastrar, que e o que se ve em ERP
 * brasileiro e o que quebra na primeira exportacao.
 */
function conferirDocumento(
  dados: { personType: string; document?: string | null },
  ctx: z.RefinementCtx,
) {
  if (dados.personType === "foreign") return;
  if (!dados.document) return;
  if (!validarDocumento(dados.personType as "individual" | "company", dados.document)) {
    ctx.addIssue({
      code: "custom",
      path: ["document"],
      message:
        dados.personType === "individual"
          ? "CPF inválido: confira os dígitos"
          : "CNPJ inválido: confira os dígitos",
    });
  }
}

/** Um endereco padrao, no maximo. O banco tambem garante; aqui a mensagem e melhor. */
function conferirPadrao(dados: { addresses?: { isDefault: boolean }[] }, ctx: z.RefinementCtx) {
  const padroes = (dados.addresses ?? []).filter((e) => e.isDefault).length;
  if (padroes > 1) {
    ctx.addIssue({
      code: "custom",
      path: ["addresses"],
      message: "marque um único endereço como padrão",
    });
  }
}

export const createPartnerSchema = base.superRefine((dados, ctx) => {
  conferirDocumento(dados, ctx);
  conferirPadrao(dados, ctx);
});
export type CreatePartnerInput = z.infer<typeof createPartnerSchema>;

// PATCH manda so o que muda. `parcialParaPatch` e nao `base.partial()`: o
// `partial` do Zod deixa os `.default()` de pe, e o corpo `{"legalName":"..."}`
// chegava ao servico com `addresses: []` - apagando os enderecos de quem nunca
// pediu isso. Ver packages/contracts/src/patch.ts.
export const updatePartnerSchema = parcialParaPatch(base).superRefine((dados, ctx) => {
  if (dados.personType && dados.document !== undefined) {
    conferirDocumento(dados as { personType: string; document?: string | null }, ctx);
  }
  conferirPadrao(dados, ctx);
});
export type UpdatePartnerInput = z.infer<typeof updatePartnerSchema>;

export const listPartnersSchema = z.object({
  q: opcional(200),
  // Correspondencia EXATA, e nao busca: e por aqui que vendas e compras acham
  // o parceiro que ficou fora da lista de escolha. Com `q` - que e `%termo%` -
  // a tela pedia uma pagina e filtrava depois, e um documento contido no de
  // outros cadastros podia cair fora da pagina (CLAUDE.md, defeito 3).
  document: opcional(20),
  role: PARTNER_ROLE.optional(),
  // `booleanoDeQueryCom` e nao `z.coerce.boolean()`: `Boolean("false")` e
  // `true`, entao `?includeInactive=false` ligaria o filtro que pediu para
  // desligar. Ja custou um defeito no kernel.
  includeInactive: booleanoDeQueryCom(false),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(25),
});
export type ListPartnersQuery = z.infer<typeof listPartnersSchema>;

/** Documento sempre guardado sem pontuacao: e o que faz o indice unico valer. */
export function documentoParaGravar(valor: string | null | undefined): string | null {
  if (!valor) return null;
  const limpo = normalizarDocumento(valor);
  return limpo.length > 0 ? limpo : null;
}
