import { describe, expect, it } from "vitest";
import { z } from "zod";
import { parcialParaPatch } from "./patch.js";

describe("parcialParaPatch", () => {
  const criacao = z.object({
    nome: z.string().min(1),
    ativo: z.boolean().default(true),
    enderecos: z
      .array(z.object({ rua: z.string(), padrao: z.boolean().default(false) }))
      .default([]),
    apelido: z.string().optional(),
  });

  it("nao inventa campo que o corpo nao mandou", () => {
    // O caso que apagava enderecos: com `partial()`, `ativo` e `enderecos`
    // voltavam com o padrao e o servico gravava os dois.
    expect(parcialParaPatch(criacao).parse({ nome: "ACME" })).toEqual({ nome: "ACME" });
  });

  it("e o `partial()` do Zod ainda faz o contrario - a razao desta funcao existir", () => {
    expect(criacao.partial().parse({ nome: "ACME" })).toEqual({
      nome: "ACME",
      ativo: true,
      enderecos: [],
    });
  });

  it("preserva a validacao do campo por baixo do padrao", () => {
    const parcial = parcialParaPatch(z.object({ codigo: z.string().max(3).default("AAA") }));
    expect(parcial.safeParse({ codigo: "AB" }).success).toBe(true);
    expect(parcial.safeParse({ codigo: "ABCD" }).success).toBe(false);
  });

  it("mantem o padrao do objeto aninhado, que chega inteiro", () => {
    const parcial = parcialParaPatch(criacao);
    expect(parcial.parse({ enderecos: [{ rua: "Rua A" }] })).toEqual({
      enderecos: [{ rua: "Rua A", padrao: false }],
    });
  });

  it("aceita o campo quando ele vem, inclusive com o valor que era o padrao", () => {
    expect(parcialParaPatch(criacao).parse({ ativo: false })).toEqual({ ativo: false });
    expect(parcialParaPatch(criacao).parse({ enderecos: [] })).toEqual({ enderecos: [] });
  });
});
