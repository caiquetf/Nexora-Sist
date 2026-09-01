import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["src/**/*.test.ts"],
    environment: "node",
    coverage: {
      provider: "v8",
      reporter: ["text-summary", "lcov"],
      include: ["src/**/*.ts"],
      // Schema declarativo, manifesto e composicao nao carregam decisao.
      exclude: [
        "src/**/schema/**",
        "src/**/__tests__/**",
        "src/index.ts",
        "src/contracts.ts",
        "src/ecommerce.module.ts",
        "src/module.manifest.ts",
      ],
      thresholds: { lines: 60, functions: 60, branches: 60, statements: 60 },
    },
    // Os casos de banco compartilham UM banco e limpam as tabelas entre eles.
    // Em paralelo, um arquivo trunca o cenario que o outro acabou de montar - e
    // a falha aparece num arquivo que nao mudou, o que custa horas para
    // entender. Paralelismo aqui compraria milissegundos e pagaria com teste
    // instavel, que e a pior moeda de um projeto de longa vida.
    fileParallelism: false,
    testTimeout: 20_000,
  },
});
