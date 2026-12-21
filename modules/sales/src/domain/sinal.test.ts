import { describe, expect, it } from "vitest";
import { saldoAPagar, sinaisPorDia } from "./sinal.js";

describe("o sinal", () => {
  it("o saldo a pagar e o total menos o sinal, e nunca negativo", () => {
    expect(saldoAPagar("150.000000", "50.000000")).toBe("100.000000");
    expect(saldoAPagar("150", "150")).toBe("0.000000");
    expect(saldoAPagar("100", "120")).toBe("0.000000");
  });

  it("agrupa por dia, cada parte na data em que entrou", () => {
    expect(
      sinaisPorDia([
        { kind: "deposit", amount: "30", date: "2026-12-10" },
        { kind: "deposit", amount: "20", date: "2026-12-10" },
        { kind: "deposit", amount: "40", date: "2026-12-15" },
      ]),
    ).toEqual([
      { date: "2026-12-10", amount: "50.000000" },
      { date: "2026-12-15", amount: "40.000000" },
    ]);
  });

  it("a devolucao abate o proprio dia e depois o sinal mais RECENTE", () => {
    const resultado = sinaisPorDia([
      { kind: "deposit", amount: "50", date: "2026-12-01" },
      { kind: "deposit", amount: "30", date: "2026-12-05" },
      { kind: "refund", amount: "40", date: "2026-12-07" },
    ]);
    // 40 devolvidos: 30 saem do dia 5, 10 do dia 1.
    expect(resultado).toEqual([{ date: "2026-12-01", amount: "40.000000" }]);
  });

  it("a soma e sempre o liquido, em qualquer ordem de chegada", () => {
    const lancamentos = [
      { kind: "refund" as const, amount: "5", date: "2026-12-09" },
      { kind: "deposit" as const, amount: "12.5", date: "2026-12-03" },
      { kind: "deposit" as const, amount: "7.25", date: "2026-12-09" },
      { kind: "refund" as const, amount: "10", date: "2026-12-11" },
    ];
    const total = sinaisPorDia(lancamentos).reduce((t, d) => t + Number(d.amount), 0);
    expect(total).toBeCloseTo(4.75, 6);
  });

  it("tudo devolvido nao gera baixa nenhuma", () => {
    expect(
      sinaisPorDia([
        { kind: "deposit", amount: "50", date: "2026-12-01" },
        { kind: "refund", amount: "50", date: "2026-12-02" },
      ]),
    ).toEqual([]);
  });
});
