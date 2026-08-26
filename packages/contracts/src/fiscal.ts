import { z } from "zod";

/**
 * O vocabulario fiscal compartilhado entre a API e a tela.
 *
 * Mora em `@nexora/contracts`, e nao em `@nexora/core`, porque a TELA precisa
 * dele: o `<select>` de regime tributario e o de UF sao renderizados no
 * navegador, e `@nexora/core` arrasta drizzle e o binario nativo do argon2 -
 * importa-lo de um componente de cliente quebra a build do Next
 * (MODULE_SYSTEM.md, a divida do `/contracts`).
 */

/**
 * Regime tributario, nos codigos da PROPRIA NF-e (campo `CRT`).
 *
 * Nos codigos dela, e nao num enum inventado: traduzir de um vocabulario
 * proprio para o do XML na hora da emissao seria mais um lugar para errar, e o
 * erro sairia autorizado pela SEFAZ e glosado depois pelo fisco.
 */
export const REGIMES_TRIBUTARIOS = ["1", "2", "3", "4"] as const;
export type RegimeTributario = (typeof REGIMES_TRIBUTARIOS)[number];

export const ROTULO_DO_REGIME: Readonly<Record<RegimeTributario, string>> = Object.freeze({
  "1": "Simples Nacional",
  "2": "Simples Nacional — excesso de sublimite",
  "3": "Regime Normal",
  "4": "MEI",
});

/** As 27 unidades da federacao. Fora desta lista, a SEFAZ recusa. */
export const UNIDADES_DA_FEDERACAO = [
  "AC",
  "AL",
  "AP",
  "AM",
  "BA",
  "CE",
  "DF",
  "ES",
  "GO",
  "MA",
  "MT",
  "MS",
  "MG",
  "PA",
  "PB",
  "PR",
  "PE",
  "PI",
  "RJ",
  "RN",
  "RS",
  "RO",
  "RR",
  "SC",
  "SP",
  "SE",
  "TO",
] as const;
export type UnidadeDaFederacao = (typeof UNIDADES_DA_FEDERACAO)[number];

export const regimeTributarioSchema = z.enum(REGIMES_TRIBUTARIOS);

/**
 * A UF, em maiusculas.
 *
 * `toUpperCase()` ANTES do enum de proposito: "sp" digitado na tela e a mesma
 * UF, e recusar por caixa seria recusar o usuario por um detalhe que a tela
 * pode corrigir sozinha. Ja "XX" nao e corrigivel, e cai no enum.
 */
export const ufSchema = z.string().trim().toUpperCase().pipe(z.enum(UNIDADES_DA_FEDERACAO));

/**
 * CEP e codigo de municipio, so digitos.
 *
 * Mesmo motivo do CNPJ: pontuacao e formatacao de tela. `01310-100` e
 * `01310100` sao o mesmo CEP, e guardar os dois faria a comparacao mentir.
 */
export const cepSchema = z
  .string()
  .trim()
  .transform((v) => v.replace(/\D/g, ""))
  .refine((v) => v.length === 8, "informe um CEP com 8 digitos");

/**
 * Codigo do municipio no IBGE (`cMun` do XML), sete digitos.
 *
 * O nome da cidade e acompanhamento: "Santa Luzia" existe em oito estados, e
 * resolver pelo nome na hora da emissao erraria calado.
 */
export const codigoMunicipioSchema = z
  .string()
  .trim()
  .transform((v) => v.replace(/\D/g, ""))
  .refine((v) => v.length === 7, "informe o codigo IBGE do municipio, com 7 digitos");

/** CNAE principal, sete digitos, sem a pontuacao do formato `0000-0/00`. */
export const cnaeSchema = z
  .string()
  .trim()
  .transform((v) => v.replace(/\D/g, ""))
  .refine((v) => v.length === 7, "informe o CNAE com 7 digitos");

/**
 * Inscricao estadual.
 *
 * Texto, e nao numero, porque `ISENTO` e valor legitimo - e e o valor de boa
 * parte dos prestadores de servico. Aqui a caixa importa: o XML espera
 * `ISENTO` em maiusculas.
 */
export const inscricaoSchema = z
  .string()
  .trim()
  .toUpperCase()
  .max(20)
  .refine((v) => v.length > 0, "informe a inscricao ou deixe em branco");
