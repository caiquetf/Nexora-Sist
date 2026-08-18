import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["src/**/*.test.ts"],
    environment: "node",
    // Os testes de integracao compartilham um unico banco e limpam as tabelas
    // entre casos. Rodar arquivos em paralelo faria um truncar o cenario do
    // outro. Paralelismo aqui compraria milissegundos e pagaria com teste
    // instavel, que e a pior moeda de um projeto de longa vida.
    fileParallelism: false,
  },
});
