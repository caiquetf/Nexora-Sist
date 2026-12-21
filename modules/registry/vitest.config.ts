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
        "src/registry.module.ts",
        "src/module.manifest.ts",
      ],
      // LIMIAR DE CATRACA, e nao a meta.
      //
      // A meta continua sendo 60. O numero abaixo e o que este pacote tem
      // HOJE, com um par de pontos de folga: ele existe para que a cobertura
      // nunca DESCA, e nao para dizer que esta boa. A maior parte dos testes deste modulo exercita o BANCO por SQL direto - RLS, gatilho, chave composta. `servicos-religiosos.test.ts` instancia os servicos de produto, caracteristica e pacote; parceiro, importacao e catalogo continuam sem teste de servico aqui (sao cobertos pela API).
      //
      // Regra: este numero so sobe. Quem escrever o teste que falta sobe o
      // limiar junto, no mesmo commit - senao a folga vira permissao para
      // desfazer o trabalho na semana seguinte. A divida esta no `ROADMAP.md`.
      thresholds: { lines: 52, functions: 89, branches: 83, statements: 52 },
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
