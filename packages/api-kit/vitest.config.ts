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
      // LIMIAR DE CATRACA, e nao a meta.
      //
      // A meta continua sendo 80. O numero abaixo e o que este pacote tem
      // HOJE, com um par de pontos de folga: ele existe para que a cobertura
      // nunca DESCA, e nao para dizer que esta boa. Metade do pacote e o `ZodValidationPipe` e os guards, exercitados pelos testes da API - onde eles rodam de verdade - e nao aqui.
      //
      // Regra: este numero so sobe. Quem escrever o teste que falta sobe o
      // limiar junto, no mesmo commit - senao a folga vira permissao para
      // desfazer o trabalho na semana seguinte. A divida esta no `ROADMAP.md`.
      thresholds: { lines: 45, functions: 70, branches: 70, statements: 45 },
    },
  },
});
