import { describe, expect, it } from "vitest";
import { FOLHA, MAXIMO_DE_ETIQUETAS, POR_FOLHA, letraQueCabe, posicoes } from "./folha";

describe("a folha de etiquetas", () => {
  it("as medidas fecham com a folha: nada passa da borda", () => {
    const direita =
      FOLHA.margemEsquerdaMm +
      FOLHA.colunas * FOLHA.etiquetaLarguraMm +
      (FOLHA.colunas - 1) * FOLHA.vaoEntreColunasMm;
    expect(direita + FOLHA.margemEsquerdaMm).toBe(FOLHA.larguraMm);
    expect(FOLHA.margemTopoMm + FOLHA.linhas * FOLHA.etiquetaAlturaMm).toBeLessThanOrEqual(
      FOLHA.alturaMm,
    );
    expect(POR_FOLHA).toBe(60);
  });

  it("a primeira vai no canto, a sexta desce uma linha, a 61ª abre outra folha", () => {
    const p = posicoes(61, 1);
    expect(p[0]).toEqual({ folha: 0, esquerdaMm: 7, topoMm: 13 });
    expect(p[1]).toEqual({ folha: 0, esquerdaMm: 48, topoMm: 13 });
    expect(p[5]).toEqual({ folha: 0, esquerdaMm: 7, topoMm: 34 });
    expect(p[59]).toEqual({ folha: 0, esquerdaMm: 171, topoMm: 244 });
    expect(p[60]).toEqual({ folha: 1, esquerdaMm: 7, topoMm: 13 });
  });

  it("começar na posição 58 aproveita o fim da folha usada", () => {
    const p = posicoes(4, 58);
    expect(p.map((x) => x.folha)).toEqual([0, 0, 0, 1]);
    expect(p[0]).toEqual({ folha: 0, esquerdaMm: 89, topoMm: 244 });
  });

  it("quantidade e posição inválidas são recusadas, nunca viram folha vazia", () => {
    for (const q of [0, -1, 1.5, Number.NaN, MAXIMO_DE_ETIQUETAS + 1]) {
      expect(() => posicoes(q, 1)).toThrow(RangeError);
    }
    for (const i of [0, 61, Number.NaN, 2.5]) {
      expect(() => posicoes(1, i)).toThrow(RangeError);
    }
  });

  it("nome comprido diminui a letra em vez de ser cortado, até o piso legível", () => {
    expect(letraQueCabe("ERVA BREU", 35, 7.5)).toBe(7.5);
    const longo = letraQueCabe("BAU MADAME NOVA ERA LARANJA GG", 35, 7.5);
    expect(longo).toBeLessThan(7.5);
    expect(longo).toBeGreaterThanOrEqual(5);
    expect(letraQueCabe("X".repeat(200), 35, 7.5)).toBe(5);
  });
});
