import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const here = dirname(fileURLToPath(import.meta.url));
const CSS = readFileSync(join(here, "tokens.css"), "utf8");

/**
 * Contraste dos tokens, medido.
 *
 * Acessibilidade costuma virar intencao num documento e nada no codigo. Aqui e
 * verificacao: cada par texto/fundo que a interface usa cumpre WCAG AA, nos dois
 * temas, e um token novo que reprove derruba o build.
 *
 * Nao e formalidade. Um ERP e usado oito horas por dia, e texto de baixo
 * contraste cansa quem o le mesmo quando ninguem sabe dizer por que. Tres
 * valores do documento de marca reprovaram na medicao e foram ajustados - se
 * este teste nao existisse, teriam entrado.
 */

/** Le um bloco `:root...{ }` e devolve as variaveis dele, ja resolvidas. */
function tokensDoBloco(seletor: string): Map<string, string> {
  const inicio = CSS.indexOf(seletor);
  if (inicio === -1) throw new Error(`bloco nao encontrado: ${seletor}`);
  const abre = CSS.indexOf("{", inicio);
  const fecha = CSS.indexOf("\n}", abre);
  const corpo = CSS.slice(abre + 1, fecha);

  const mapa = new Map<string, string>();
  for (const [, nome, valor] of corpo.matchAll(/(--[\w-]+):\s*([^;]+);/g)) {
    mapa.set(nome!, valor!.trim());
  }
  return mapa;
}

const base = tokensDoBloco(":root {");
const escuro = tokensDoBloco(':root[data-theme="dark"] {');

/** Resolve `var(--x)` ate chegar a um hexadecimal. */
function cor(nome: string, tema: Map<string, string>): string {
  const visitados = new Set<string>();
  let atual = tema.get(nome) ?? base.get(nome);
  while (atual?.startsWith("var(")) {
    const referencia = /var\((--[\w-]+)\)/.exec(atual)?.[1];
    if (!referencia || visitados.has(referencia)) {
      throw new Error(`referencia circular ou invalida em ${nome}`);
    }
    visitados.add(referencia);
    atual = tema.get(referencia) ?? base.get(referencia);
  }
  if (!atual || !/^#[0-9a-f]{6}$/i.test(atual)) {
    throw new Error(`token ${nome} nao resolve para hexadecimal: ${atual ?? "ausente"}`);
  }
  return atual;
}

function luminancia(hex: string): number {
  const n = parseInt(hex.slice(1), 16);
  const canal = (c: number): number => {
    const s = c / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * canal((n >> 16) & 255) + 0.7152 * canal((n >> 8) & 255) + 0.0722 * canal(n & 255);
}

function contraste(a: string, b: string): number {
  const [claro, escuroL] = [luminancia(a), luminancia(b)].sort((x, y) => y - x) as [number, number];
  return (claro + 0.05) / (escuroL + 0.05);
}

/** Texto sobre fundo: minimo 4.5 (WCAG AA, texto normal). */
const PARES_DE_TEXTO: readonly [string, string][] = [
  ["--color-text", "--color-background"],
  ["--color-text", "--color-surface"],
  ["--color-text", "--color-surface-raised"],
  ["--color-text-muted", "--color-background"],
  ["--color-text-muted", "--color-surface"],
  // O azul de TEXTO, contra o fundo. O de preenchimento tem outro criterio,
  // logo abaixo: la o que importa e o branco SOBRE ele.
  ["--color-primary-text", "--color-background"],
  ["--color-primary-text", "--color-surface"],
  ["--color-primary-foreground", "--color-primary"],
  ["--color-primary-foreground", "--color-primary-hover"],
  ["--color-accent-foreground", "--color-accent"],
  ["--color-success-foreground", "--color-success"],
  ["--color-warning-foreground", "--color-warning"],
  ["--color-danger-foreground", "--color-danger"],
  ["--color-info-foreground", "--color-info"],
];

/**
 * Elemento de interface sobre seu fundo: minimo 3 (WCAG AA, componente).
 *
 * Borda e anel de foco nao sao texto - o criterio e outro, e mais baixo. Mas nao
 * e zero: borda que ninguem enxerga nao separa nada, e anel de foco invisivel
 * deixa quem navega por teclado sem saber onde esta.
 */
const PARES_DE_INTERFACE: readonly [string, string][] = [
  // `--color-border` NAO entra: ele separa, nao delimita controle. Divisoria de
  // linha de tabela e decoracao, e o WCAG nao exige contraste dela - exigir
  // produziria a interface pesada que o documento de marca quer evitar.
  ["--color-border-control", "--color-surface"],
  ["--color-border-control", "--color-background"],
  ["--color-border-strong", "--color-surface"],
  ["--color-focus-ring", "--color-background"],
  ["--color-focus-ring", "--color-surface"],
];

const temas: readonly [string, Map<string, string>][] = [
  ["claro", new Map<string, string>()],
  ["escuro", escuro],
];

describe("contraste dos tokens", () => {
  for (const [nomeTema, tema] of temas) {
    describe(`tema ${nomeTema}`, () => {
      it.each(PARES_DE_TEXTO)("texto %s sobre %s cumpre AA (4.5)", (frente, fundo) => {
        const medido = contraste(cor(frente, tema), cor(fundo, tema));
        expect(
          medido,
          `${frente} sobre ${fundo} no tema ${nomeTema}: ${medido.toFixed(2)}`,
        ).toBeGreaterThanOrEqual(4.5);
      });

      it.each(PARES_DE_INTERFACE)("elemento %s sobre %s cumpre AA (3.0)", (frente, fundo) => {
        const medido = contraste(cor(frente, tema), cor(fundo, tema));
        expect(
          medido,
          `${frente} sobre ${fundo} no tema ${nomeTema}: ${medido.toFixed(2)}`,
        ).toBeGreaterThanOrEqual(3);
      });
    });
  }

  it("todo token de cor resolve para um hexadecimal", () => {
    // Pega `var(--nao-existe)` e referencia circular antes de virarem uma cor
    // que o navegador simplesmente ignora, deixando o elemento sem estilo.
    const cores = [...base.keys()].filter((k) => k.startsWith("--color-"));
    expect(cores.length).toBeGreaterThan(15);
    for (const nome of cores) {
      expect(() => cor(nome, new Map())).not.toThrow();
      expect(() => cor(nome, escuro)).not.toThrow();
    }
  });

  it("o tema escuro redefine TODO token semantico de cor", () => {
    // Um token que so existe no claro herdaria o valor claro no escuro - e o
    // resultado seria texto escuro sobre fundo escuro, sem ninguem perceber ate
    // alguem trocar o tema.
    const doClaro = [...base.keys()].filter(
      (k) => k.startsWith("--color-") && !k.startsWith("--color-focus"),
    );
    const ausentes = doClaro.filter((k) => !escuro.has(k));
    expect(ausentes).toEqual([]);
  });
});

describe("ponte entre os tokens e o Tailwind", () => {
  const GLOBALS = readFileSync(join(here, "../app/globals.css"), "utf8");

  it("todo token semantico de cor esta exposto ao tema", () => {
    // Um token que existe no CSS mas nao no bloco `@theme` nao vira utilitario:
    // `bg-surface-nova` simplesmente nao gera regra, e o elemento fica sem
    // fundo. Nao ha erro - so um retangulo transparente que alguem descobre
    // olhando a tela.
    const bloco = GLOBALS.slice(
      GLOBALS.indexOf("@theme inline"),
      GLOBALS.indexOf("\n}", GLOBALS.indexOf("@theme inline")),
    );
    const expostos = new Set([...bloco.matchAll(/(--color-[\w-]+):/g)].map((m) => m[1]!));

    const semanticos = [...base.keys()].filter((k) => k.startsWith("--color-"));
    const ausentes = semanticos.filter((k) => !expostos.has(k));
    expect(ausentes).toEqual([]);
  });

  it("o tema aponta para a variavel, e nunca copia o valor", () => {
    // Copiar significaria dois lugares para mudar e um deles esquecido - e o
    // esquecido seria o tema escuro, que so alguem que troca o tema perceberia.
    const bloco = GLOBALS.slice(
      GLOBALS.indexOf("@theme inline"),
      GLOBALS.indexOf("\n}", GLOBALS.indexOf("@theme inline")),
    );
    const literais = [...bloco.matchAll(/(--[\w-]+):\s*(#[0-9a-f]{3,8}|\d)/gi)];
    expect(literais.map((m) => m[0])).toEqual([]);
  });
});
