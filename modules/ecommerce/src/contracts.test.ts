import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const AQUI = dirname(fileURLToPath(import.meta.url));

/**
 * A FRONTEIRA DO NAVEGADOR.
 *
 * `contracts.ts` e o que a interface pode importar. Ele nao pode alcancar
 * `@nexora/core`, nem de longe: o barril do kernel carrega o binario NATIVO do
 * argon2, e importa-lo de um componente de cliente quebra a build do Next com
 * um erro que nao fala de argon2 nenhum.
 *
 * Este caso percorre o GRAFO de imports a partir de `contracts.ts` - e nao
 * apenas o arquivo - porque a fronteira e facil de furar de longe: basta um
 * `import` novo dentro de um arquivo que ja estava exportado. Foi exatamente
 * assim que a Fase 10 quebrou a build.
 */
describe("a fronteira do navegador", () => {
  function importsDe(arquivo: string): string[] {
    const codigo = readFileSync(arquivo, "utf8");
    return [...codigo.matchAll(/(?:from|import)\s+["']([^"']+)["']/g)].map((m) => m[1]!);
  }

  function alcancados(): { arquivos: string[]; pacotes: Set<string> } {
    const porVisitar = [resolve(AQUI, "contracts.ts")];
    const vistos = new Set<string>();
    const pacotes = new Set<string>();

    while (porVisitar.length > 0) {
      const atual = porVisitar.pop()!;
      if (vistos.has(atual)) continue;
      vistos.add(atual);

      for (const alvo of importsDe(atual)) {
        if (alvo.startsWith(".")) {
          porVisitar.push(resolve(dirname(atual), alvo.replace(/\.js$/, ".ts")));
        } else {
          pacotes.add(alvo);
        }
      }
    }
    return { arquivos: [...vistos], pacotes };
  }

  it("nao alcanca @nexora/core por nenhum caminho", () => {
    const { pacotes } = alcancados();
    expect([...pacotes].filter((p) => p.startsWith("@nexora/core"))).toEqual([]);
  });

  it("so alcanca pacotes seguros para o navegador", () => {
    // `zod` roda no navegador e e o que valida o formulario dos dois lados.
    // Qualquer outro nome aqui e uma decisao que precisa ser tomada de
    // proposito, e nao descoberta quando a build quebrar.
    const { pacotes } = alcancados();
    expect([...pacotes].sort()).toEqual(["zod"]);
  });

  /**
   * O calculo de disponibilidade fica DE FORA, e nao por acaso: ele importa a
   * aritmetica decimal do kernel. A tela nao calcula quanto ha em estoque - ela
   * mostra o que o servidor calculou, que e a mesma regra que impede a
   * interface de virar um segundo lugar onde a conta acontece.
   */
  it("a aritmetica de disponibilidade e de preco fica de fora", () => {
    const { arquivos } = alcancados();
    const nomes = arquivos.map((a) => a.split("/").pop());
    expect(nomes).not.toContain("disponibilidade.ts");
    expect(nomes).not.toContain("preco.ts");
    expect(nomes).toContain("pedido.ts");
  });

  it("contracts.ts exporta o que a tela precisa", async () => {
    const contratos = await import("./contracts.js");
    expect(contratos.ESTADOS_DO_PEDIDO.length).toBeGreaterThan(0);
    expect(contratos.MOTIVOS_DE_RECUSA.length).toBeGreaterThan(0);
    expect(typeof contratos.motivoDeNaoPoder).toBe("function");
    expect(contratos.canalSchema).toBeTruthy();
  });
});
