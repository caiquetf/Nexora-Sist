// @ts-check
import eslint from "@eslint/js";
import tseslint from "typescript-eslint";

/**
 * Construcoes proibidas em todo o codigo, com o motivo na mensagem.
 *
 * Constante, e nao direto na regra, porque a configuracao de codigo de producao
 * logo abaixo ACRESCENTA uma - e no formato plano do ESLint a segunda
 * declaracao da regra substitui a primeira em vez de somar.
 */
const SINTAXE_PROIBIDA = [
  {
    // A data de hoje em UTC ja e amanha no Brasil a partir das 21h: titulo
    // que vence hoje aparecia vencido, e venda do ultimo dia do mes lancava
    // receita no mes seguinte. Estava em doze lugares: tres modulos, a API
    // e a interface.
    selector:
      "CallExpression[callee.property.name='slice'][callee.object.callee.property.name='toISOString'][callee.object.callee.object.type='NewExpression'][callee.object.callee.object.arguments.length=0]",
    message:
      "Isto e a data de hoje em UTC. Use dataLocal() de @nexora/contracts (ARCHITECTURE.md 5.2).",
  },
  {
    // SECURITY.md 4: e o caminho pelo qual texto vira HTML sem o escape
    // do React. A unica excecao e o script do tema, com o motivo escrito.
    selector: "JSXAttribute[name.name='dangerouslySetInnerHTML']",
    message:
      "dangerouslySetInnerHTML e proibido (SECURITY.md 4): o React escapa o texto, e isto desliga o escape.",
  },
];

/**
 * SQL cru, so no codigo de producao.
 *
 * O SECURITY.md dizia que concatenar entrada em SQL era bloqueado por lint, e
 * nao havia regra nenhuma. `sql.raw` e o unico jeito de o texto entrar no SQL
 * sem virar parametro; cada uso agora precisa de um `eslint-disable` com o
 * motivo - e o motivo aceitavel e sempre o mesmo: o valor nao vem de quem
 * chama (nome de tabela do catalogo, constante do codigo, migration do disco).
 * Teste fica de fora: cria e apaga banco, e o texto e dele.
 */
const SQL_CRU = {
  selector: "CallExpression[callee.object.name='sql'][callee.property.name='raw']",
  message:
    "sql.raw poe texto no SQL sem parametro (SECURITY.md 4). Use o template sql`...`; se o valor nao vem de quem chama, justifique num eslint-disable.",
};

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
      "no-restricted-syntax": ["error", ...SINTAXE_PROIBIDA],
    },
  },
  {
    files: ["**/*.ts", "**/*.tsx"],
    ignores: ["**/*.test.ts", "**/*.test.tsx", "**/__tests__/**", "e2e/**"],
    rules: {
      "no-restricted-syntax": ["error", ...SINTAXE_PROIBIDA, SQL_CRU],
    },
  },
);
