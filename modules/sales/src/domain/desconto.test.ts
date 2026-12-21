import { describe, expect, it } from "vitest";
import { conferirDescontos, type LinhaParaConferir } from "./desconto.js";

const terco = (parcial: Partial<LinhaParaConferir> = {}): LinhaParaConferir => ({
  descricao: "TER-01 — Terço",
  sugerido: "29.90",
  unitPrice: "29.90",
  quantity: "1",
  discount: "0",
  teto: null,
  ...parcial,
});

const conferir = (
  linhas: LinhaParaConferir[],
  limite: string | null,
  extra: { doc?: string; pagamento?: string } = {},
) =>
  conferirDescontos({
    linhas,
    descontoDoDocumento: extra.doc ?? "0",
    descontoDePagamento: extra.pagamento ?? "0",
    limiteDaPessoa: limite,
  });

describe("o desconto que a pessoa pode dar", () => {
  it("sem desconto, passa ate com limite zero", () => {
    expect(conferir([terco()], "0").ok).toBe(true);
  });

  it("preco digitado abaixo do sugerido E desconto - era o atalho de quem nao podia", () => {
    const r = conferir([terco({ unitPrice: "20" })], "0");
    expect(r).toMatchObject({ ok: false, motivo: expect.stringMatching(/limite de 0%/) });
  });

  it("preco acima do sugerido nao vira credito para desconto em outra linha", () => {
    const r = conferir([terco({ unitPrice: "39.90" }), terco({ discount: "10" })], "10");
    // Sugerido 59,80; 10% = 5,98; desconto real 10 > 5,98.
    expect(r.ok).toBe(false);
  });

  it("o limite e sobre o documento inteiro, desconto de linha e de total somados", () => {
    const dez = [terco({ quantity: "10" })]; // 299,00
    expect(conferir(dez, "20", { doc: "59.80" }).ok).toBe(true); // exatamente 20%
    expect(conferir(dez, "20", { doc: "59.81" }).ok).toBe(false);
    expect(conferir(dez, "20", { doc: "30" }).ok).toBe(true);
    expect(conferir([terco({ quantity: "10", discount: "30" })], "20", { doc: "29.80" }).ok).toBe(
      true,
    );
    expect(conferir([terco({ quantity: "10", discount: "30" })], "20", { doc: "29.81" }).ok).toBe(
      false,
    );
  });

  it("sem limite (null) passa qualquer desconto", () => {
    expect(conferir([terco({ unitPrice: "1" })], null).ok).toBe(true);
  });
});

describe("o teto do produto", () => {
  it("em reais POR UNIDADE", () => {
    const imagem = (unitPrice: string) =>
      terco({
        descricao: "IMG-30",
        sugerido: "150",
        unitPrice,
        quantity: "2",
        teto: { tipo: "amount", valor: "15" },
      });
    expect(conferir([imagem("135")], null).ok).toBe(true);
    const r = conferir([imagem("134.99")], null);
    expect(r).toMatchObject({
      ok: false,
      motivo: expect.stringMatching(/IMG-30.*R\$\s?15,00 por unidade/),
    });
  });

  it("em percentual, e vale ate para quem nao tem limite", () => {
    const vela = terco({
      descricao: "VEL-7",
      sugerido: "10",
      unitPrice: "9",
      teto: { tipo: "percent", valor: "5" },
    });
    expect(conferir([vela], null)).toMatchObject({
      ok: false,
      motivo: expect.stringMatching(/VEL-7.*5%/),
    });
  });

  it("o desconto no TOTAL entra rateado: nao da para contornar o teto pondo o desconto no total", () => {
    const vela = terco({
      descricao: "VEL-7",
      sugerido: "50",
      unitPrice: "50",
      teto: { tipo: "percent", valor: "0" },
    });
    const imagem = terco({ descricao: "IMG", sugerido: "50", unitPrice: "50" });
    // 10 no total = 5 em cada linha; a vela nao aceita nenhum.
    expect(conferir([vela, imagem], null, { doc: "10" }).ok).toBe(false);
    expect(conferir([imagem], null, { doc: "10" }).ok).toBe(true);
  });

  it("no limite exato do rateio, passa (sem arredondar contra a pessoa)", () => {
    const a = terco({
      descricao: "A",
      sugerido: "30",
      unitPrice: "30",
      teto: { tipo: "amount", valor: "1" },
    });
    const b = terco({ descricao: "B", sugerido: "60", unitPrice: "60" });
    // 3 no total: A leva 1 (30/90), exatamente o teto.
    expect(conferir([a, b], null, { doc: "3" }).ok).toBe(true);
    expect(conferir([a, b], null, { doc: "3.000003" }).ok).toBe(false);
  });
});

describe("o desconto de pagamento", () => {
  const cem = [terco({ sugerido: "100", unitPrice: "100" })];

  it("conta no limite: limite 20, Pix 10, sobra 10 para quem vende", () => {
    expect(conferir(cem, "20", { pagamento: "10", doc: "10" }).ok).toBe(true);
    expect(conferir(cem, "20", { pagamento: "10", doc: "10.01" }).ok).toBe(false);
  });

  it("limite menor que o desconto da loja: o da loja passa, e nada por cima", () => {
    expect(conferir(cem, "5", { pagamento: "10" }).ok).toBe(true);
    const r = conferir(cem, "5", { pagamento: "10", doc: "0.01" });
    expect(r).toMatchObject({ ok: false, motivo: expect.stringMatching(/desconto de pagamento/) });
  });
});

describe("os casos de borda da conferencia", () => {
  it("item sem preco sugerido: o preco digitado e a referencia, e so o desconto conta", () => {
    expect(conferir([terco({ sugerido: null, unitPrice: "5" })], "0").ok).toBe(true);
    expect(conferir([terco({ sugerido: null, unitPrice: "5", discount: "1" })], "0").ok).toBe(
      false,
    );
  });

  it("documento que zera tudo ainda respeita o teto de cada linha", () => {
    const zerado = terco({
      sugerido: "10",
      unitPrice: "10",
      discount: "10",
      teto: { tipo: "amount", valor: "10" },
    });
    expect(conferir([zerado], null).ok).toBe(true);
    const r = conferir([{ ...zerado, teto: { tipo: "percent", valor: "50" } }], null);
    expect(r).toMatchObject({ ok: false, motivo: expect.stringMatching(/limite do produto \(50/) });
  });
});
