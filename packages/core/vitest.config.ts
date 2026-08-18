import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["src/**/*.test.ts"],
    environment: "node",
    coverage: {
      provider: "v8",
      reporter: ["text-summary", "lcov"],
      include: ["src/**/*.ts"],
      // Schema declarativo, modulos de composicao e o bootstrap nao carregam
      // decisao: cobri-los inflaria o numero sem provar nada.
      exclude: ["src/**/schema.ts", "src/**/__tests__/**", "src/persistence/db.ts"],
      thresholds: { lines: 80, functions: 80, branches: 70, statements: 80 },
    },
    // Os testes de integracao compartilham um unico banco e limpam as tabelas
    // entre casos. Rodar arquivos em paralelo faria um truncar o cenario do
    // outro. Paralelismo aqui compraria milissegundos e pagaria com teste
    // instavel, que e a pior moeda de um projeto de longa vida.
    fileParallelism: false,
  },
});
