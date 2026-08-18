import swc from "unplugin-swc";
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
      exclude: ["src/main.ts", "src/**/__tests__/**", "src/**/*.module.ts"],
      thresholds: { lines: 70, functions: 70, branches: 70, statements: 70 },
    },
    // Testes de integracao compartilham um banco e limpam as tabelas entre
    // casos; em paralelo um truncaria o cenario do outro.
    fileParallelism: false,
    testTimeout: 20_000,
  },
  plugins: [
    // O esbuild (padrao do vitest) nao emite `design:paramtypes`, e sem esses
    // metadados a injecao de dependencia do NestJS nao resolve os construtores.
    // O SWC emite, entao os testes exercitam a mesma composicao da producao em
    // vez de exigir @Inject() em todo parametro so para agradar ao runner.
    swc.vite({ module: { type: "es6" } }),
  ],
});
