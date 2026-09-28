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
        "src/sales.module.ts",
        "src/module.manifest.ts",
      ],
      // LIMIAR DE CATRACA: o que este pacote tem HOJE, com um par de pontos de
      // folga, para que a cobertura nunca DESCA.
      //
      // Era 8, porque os testes atacavam o banco direto e o servico nunca era
      // instanciado - a meta de 60 estava registrada como divida no
      // `ROADMAP.md`. `servico.test.ts` instancia o servico com dublês nas
      // portas e cobre o que so se ve assim (a baixa unica sob concorrencia, a
      // reivindicacao devolvida quando a porta falha); o numero subiu junto.
      //
      // Regra: este numero so sobe. Quem escrever o teste que falta sobe o
      // limiar junto, no mesmo commit - senao a folga vira permissao para
      // desfazer o trabalho na semana seguinte.
      thresholds: { lines: 74, functions: 85, branches: 79, statements: 74 },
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
