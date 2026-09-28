// @ts-check
import eslint from "@eslint/js";
import tseslint from "typescript-eslint";

export default tseslint.config(
  { ignores: ["**/dist/**", "**/.next/**", "**/node_modules/**", "**/*.config.*"] },
  eslint.configs.recommended,
  ...tseslint.configs.recommended,
  {
    rules: {
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_" }],
      // ARCHITECTURE.md 4.3 / MODULE_SYSTEM.md 6: um modulo nunca importa outro
      // modulo, e nada importa caminho interno de um pacote do kernel.
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["@nexora/core/src/*"],
              message:
                "Importe o indice publico do pacote (@nexora/core), nunca um caminho interno.",
            },
            {
              group: ["**/modules/*/src/*"],
              message:
                "Modulo nao importa modulo. Use evento de dominio ou porta declarada pelo consumidor.",
            },
          ],
        },
      ],
      // A data de hoje em UTC ja e amanha no Brasil a partir das 21h: titulo
      // que vence hoje aparecia vencido, e venda do ultimo dia do mes lancava
      // receita no mes seguinte. Estava em doze lugares: tres modulos, a API
      // e a interface.
      "no-restricted-syntax": [
        "error",
        {
          selector:
            "CallExpression[callee.property.name='slice'][callee.object.callee.property.name='toISOString'][callee.object.callee.object.type='NewExpression'][callee.object.callee.object.arguments.length=0]",
          message:
            "Isto e a data de hoje em UTC. Use dataLocal() de @nexora/contracts (ARCHITECTURE.md 5.2).",
        },
      ],
    },
  },
);
