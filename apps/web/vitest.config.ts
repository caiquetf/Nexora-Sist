import { defineConfig } from "vitest/config";

/**
 * Sem `@vitejs/plugin-react`: ele existe para Fast Refresh, que teste nao usa, e
 * a versao dele conflita com o Vite que o Vitest traz. O JSX e transformado pelo
 * esbuild com o runtime automatico, configurado abaixo.
 */
export default defineConfig({
  esbuild: { jsx: "automatic" },
  test: {
    include: ["src/**/*.test.{ts,tsx}"],
    // `jsdom` para componente; os casos que so leem arquivo (tokens) funcionam
    // igual nele.
    environment: "jsdom",
    setupFiles: ["./src/test/setup.ts"],
    coverage: {
      provider: "v8",
      reporter: ["text-summary", "lcov"],
      include: ["src/**/*.{ts,tsx}"],
      exclude: ["src/**/*.test.{ts,tsx}", "src/test/**", "src/app/fonts/**"],
      // LIMIAR DE CATRACA, e nao a meta.
      //
      // A meta continua sendo 70. O numero abaixo e o que este pacote tem
      // HOJE, com um par de pontos de folga: ele existe para que a cobertura
      // nunca DESCA, e nao para dizer que esta boa. As telas tem teste de componente; o que falta sao as paginas de servidor, que os casos de navegador cobrem por fora - e o navegador nao conta para este numero.
      //
      // Regra: este numero so sobe. Quem escrever o teste que falta sobe o
      // limiar junto, no mesmo commit - senao a folga vira permissao para
      // desfazer o trabalho na semana seguinte. A divida esta no `ROADMAP.md`.
      //
      // Fase 12: as telas da Loja entraram e derrubaram o numero para 57,3%,
      // abaixo do piso - o CI reprovou, que e o comportamento certo. A saida
      // NAO foi baixar o limiar: foi escrever `loja/paginas.test.tsx`, que
      // exercita as paginas de servidor com a API dublada, e este arquivo virou
      // o modelo para as que ainda faltam. 58 -> 60.
      thresholds: { lines: 60, functions: 80, branches: 75, statements: 60 },
    },
  },
});
