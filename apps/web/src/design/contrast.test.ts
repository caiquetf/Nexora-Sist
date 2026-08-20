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

/** Le um bloco `:root...{ }` e devolve as variaveis dele, já resolvidas. */
function tokensDoBloco(seletor: string): Map<string, string> {
  const inicio = CSS.indexOf(seletor);
  if (inicio === -1) throw new Error(`bloco não encontrado: ${seletor}`);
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

/** Resolve `var(--x)` até chegar a um hexadecimal. */
function cor(nome: string, tema: Map<string, string>): string {
  const visitados = new Set<string>();
  let atual = tema.get(nome) ?? base.get(nome);
  while (atual?.startsWith("var(")) {
    const referencia = /var\((--[\w-]+)\)/.exec(atual)?.[1];
    if (!referencia || visitados.has(referencia)) {
      throw new Error(`referência circular ou invalida em ${nome}`);
    }
    visitados.add(referencia);
    atual = tema.get(referencia) ?? base.get(referencia);
  }
  if (!atual || !/^#[0-9a-f]{6}$/i.test(atual)) {
    throw new Error(`token ${nome} não resolve para hexadecimal: ${atual ?? "ausente"}`);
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

/** Texto sobre fundo: mínimo 4.5 (WCAG AA, texto normal). */
const PARES_DE_TEXTO: readonly [string, string][] = [
  ["--nx-c-text", "--nx-c-background"],
  ["--nx-c-text", "--nx-c-surface"],
  ["--nx-c-text", "--nx-c-surface-raised"],
  ["--nx-c-text-muted", "--nx-c-background"],
  ["--nx-c-text-muted", "--nx-c-surface"],
  // O azul de TEXTO, contra o fundo. O de preenchimento tem outro criterio,
  // logo abaixo: la o que importa e o branco SOBRE ele.
  ["--nx-c-primary-text", "--nx-c-background"],
  ["--nx-c-primary-text", "--nx-c-surface"],
  ["--nx-c-primary-foreground", "--nx-c-primary"],
  ["--nx-c-primary-foreground", "--nx-c-primary-hover"],
  ["--nx-c-accent-foreground", "--nx-c-accent"],
  ["--nx-c-success-foreground", "--nx-c-success"],
  ["--nx-c-warning-foreground", "--nx-c-warning"],
  ["--nx-c-danger-foreground", "--nx-c-danger"],
  ["--nx-c-info-foreground", "--nx-c-info"],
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
  ["--nx-c-border-control", "--nx-c-surface"],
  ["--nx-c-border-control", "--nx-c-background"],
  ["--nx-c-border-strong", "--nx-c-surface"],
  ["--nx-c-focus-ring", "--nx-c-background"],
  ["--nx-c-focus-ring", "--nx-c-surface"],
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
    const cores = [...base.keys()].filter((k) => k.startsWith("--nx-c-"));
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
      (k) => k.startsWith("--nx-c-") && !k.startsWith("--nx-c-focus"),
    );
    expect(doClaro.length, "o filtro precisa encontrar tokens").toBeGreaterThan(15);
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
    // O que o `@theme` EXPOE sao os nomes do Tailwind (`--color-x`); o que ele
    // aponta sao os nossos tokens (`--nx-c-x`). Os dois prefixos precisam ser
    // diferentes: com o mesmo nome dos dois lados, a declaracao vira
    // `--color-x: var(--color-x)` - uma referencia circular que o navegador
    // trata como valor invalido. O sintoma nao e um erro: e `color` caindo
    // para o herdado, ou seja, texto escuro sobre botao azul. Foi assim que
    // TODO botao primario do sistema ficou ilegivel no tema claro.
    const apontados = new Set(
      [...bloco.matchAll(/--color-[\w-]+: var\((--nx-c-[\w-]+)\)/g)].map((m) => m[1]!),
    );

    const semanticos = [...base.keys()].filter((k) => k.startsWith("--nx-c-"));
    expect(semanticos.length).toBeGreaterThan(15);
    const ausentes = semanticos.filter((k) => !apontados.has(k));
    expect(ausentes).toEqual([]);
  });

  it("nenhuma regra fora de camada define aparencia de elemento", () => {
    // Declaracao FORA de `@layer` vence TODAS as camadas - inclusive
    // `utilities`, onde vivem `text-*` e `bg-*`. Especificidade nao entra na
    // conta: `button { color: inherit }` solto derruba
    // `.text-primary-foreground` mesmo tendo especificidade menor.
    //
    // Havia exatamente isso aqui, e o efeito era TODO botao primario com texto
    // escuro sobre azul no tema claro. Nenhum dos 40 testes de contraste pegou:
    // eles medem os VALORES dos tokens, e o token estava certo o tempo todo.
    //
    // A varredura conta CHAVES, e nao usa expressao regular: `@media` dentro de
    // `@layer` aninha, e um regex nao-guloso engole o bloco errado - a primeira
    // versao deste teste passava com a regra defeituosa de volta no arquivo.
    // Comentarios saem ANTES da contagem: os deste arquivo citam CSS de exemplo
    // com chaves dentro (`button { color: inherit }`), e elas desequilibrariam
    // a pilha - foi o que fez a segunda versao deste teste acusar o `body`, que
    // ja estava na camada certa.
    const css = GLOBALS.replace(/\/\*[\s\S]*?\*\//g, "");

    const foraDeCamada: string[] = [];
    const pilha: boolean[] = []; // true = o bloco veio de uma at-rule
    let prefixo = "";

    for (let i = 0; i < css.length; i += 1) {
      const c = css[i]!;
      if (c === "{") {
        pilha.push(prefixo.trimStart().startsWith("@"));
        prefixo = "";
      } else if (c === "}") {
        pilha.pop();
        prefixo = "";
      } else if (c === ";") {
        const declaracao = prefixo.trim();
        const dentroDeAtRule = pilha.some(Boolean);
        // Cor, tamanho, peso e familia: as quatro que os utilitarios do
        // Tailwind mais definem, e portanto as que mais doem quando uma regra
        // solta as vence. `font-size` fora de camada fez o rotulo de grupo do
        // menu, um `h2` com `text-xs`, aparecer em tamanho de titulo.
        if (
          !dentroDeAtRule &&
          /^(color|background-color|font-size|font-weight|font-family)\s*:/.test(declaracao)
        ) {
          foraDeCamada.push(declaracao);
        }
        prefixo = "";
      } else {
        prefixo += c;
      }
    }

    expect(
      foraDeCamada,
      "regra fora de @layer definindo aparencia: venceria os utilitarios do Tailwind",
    ).toEqual([]);
  });

  it("nenhuma entrada do tema referência a si mesma", () => {
    // `--color-x: var(--color-x)` e uma referencia CIRCULAR. O navegador nao
    // reclama: ele trata a variavel como invalida, e a propriedade que a usa
    // cai para o valor herdado. Em `color`, isso significa que o texto do
    // botao azul vira a cor do texto da pagina - escuro sobre azul, contraste
    // 2:1, ilegivel. Passou por 40 testes de contraste e por um E2E inteiro,
    // porque todos verificam os VALORES dos tokens, e nao se a cor chega ao
    // elemento. So apareceu quando alguem olhou a tela.
    const bloco = GLOBALS.slice(
      GLOBALS.indexOf("@theme inline"),
      GLOBALS.indexOf("\n}", GLOBALS.indexOf("@theme inline")),
    );
    const circulares = [...bloco.matchAll(/(--[\w-]+): var\((--[\w-]+)\)/g)]
      .filter((m) => m[1] === m[2])
      .map((m) => m[1]!);

    expect(circulares, `referencias circulares: ${circulares.join(", ")}`).toEqual([]);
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
