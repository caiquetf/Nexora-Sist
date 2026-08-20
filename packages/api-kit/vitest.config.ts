import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["src/**/*.test.ts"],
    environment: "node",
    coverage: {
      provider: "v8",
      reporter: ["text-summary", "lcov"],
      include: ["src/**/*.ts"],
      // Decorador e token nao carregam decisao: sao declaracoes que os guards
      // da aplicacao leem. Cobri-los inflaria o numero sem provar nada.
      exclude: [
        "src/index.ts",
        "src/database.token.ts",
        "src/**/*.decorator.ts",
        "src/*.decorators.ts",
      ],
      thresholds: { lines: 80, functions: 80, branches: 70, statements: 80 },
    },
  },
});
