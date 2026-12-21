import { describe, expect, it } from "vitest";
import {
  conferirDescontos,
  descontoDePagamentoPorLinha,
  type LinhaParaConferir,
} from "./desconto.js";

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

describe("o desconto de pagamento de cada linha", () => {
  const pix = (linhas: LinhaParaConferir[], doc = "0", pct = "10") =>
    descontoDePagamentoPorLinha(linhas, doc, pct).map(Number);

  it("10% de cada linha, arredondado para baixo no centavo", () => {
    expect(pix([terco({ unitPrice: "29.90", sugerido: "29.90" })])).toEqual([2.99]);
    // 10% de 3,55 = 0,355: o cliente ganha 0,35, nunca meio centavo.
    expect(pix([terco({ unitPrice: "3.55", sugerido: "3.55" })])).toEqual([0.35]);
    expect(pix([terco({ unitPrice: "10", sugerido: "10", quantity: "3" })])).toEqual([3]);
  });

  it("produto com teto fica com o que o teto deixa, e o resto do cupom com os 10%", () => {
    const vela = terco({ unitPrice: "5", sugerido: "5", teto: { tipo: "percent", valor: "0" } });
    const imagem = terco({
      unitPrice: "150",
      sugerido: "150",
      teto: { tipo: "amount", valor: "8" },
    });
    const terco1 = terco({ unitPrice: "20", sugerido: "20" });
    expect(pix([vela, imagem, terco1])).toEqual([0, 8, 2]);
  });

  it("calcula sobre o que sobra do desconto negociado, sem passar do teto junto com ele", () => {
    // Linha de 100 com 10 de desconto: 10% de 90.
    expect(pix([terco({ unitPrice: "100", sugerido: "100", discount: "10" })])).toEqual([9]);
    // Desconto de 20 no documento, rateado 10/10 em duas linhas de 100.
    const cem = terco({ unitPrice: "100", sugerido: "100" });
    expect(pix([cem, cem], "20")).toEqual([9, 9]);
    // Teto de 15 por unidade, 10 ja dados: sobram 5.
    expect(
      pix(
        [terco({ unitPrice: "100", sugerido: "100", teto: { tipo: "amount", valor: "15" } })],
        "10",
      ),
    ).toEqual([5]);
    // Teto ja estourado pelo desconto negociado: zero, e nunca negativo.
    expect(
      pix([terco({ unitPrice: "80", sugerido: "100", teto: { tipo: "percent", valor: "10" } })]),
    ).toEqual([0]);
  });

  it("linha zerada nao ganha desconto", () => {
    expect(pix([terco({ unitPrice: "10", sugerido: "10", discount: "10" })])).toEqual([0]);
  });

  it("a soma das linhas e o desconto de pagamento que a conferencia aceita", () => {
    const linhas = [
      terco({ unitPrice: "100", sugerido: "100", teto: { tipo: "percent", valor: "10" } }),
      terco({ unitPrice: "33.33", sugerido: "33.33" }),
    ];
    const total = descontoDePagamentoPorLinha(linhas, "0", "10")
      .reduce((s, v) => s + Number(v), 0)
      .toFixed(2);
    expect(total).toBe("13.33");
    // Quem tem limite 0 recebe o desconto da loja inteiro, e nada por cima.
    expect(conferir(linhas, "0", { pagamento: total }).ok).toBe(true);
  });
});
