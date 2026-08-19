import globals from "globals";
import base from "../eslint.config.mjs";

/**
 * Os testes de ponta a ponta herdam as regras do repositorio.
 *
 * Nao ha excecao de fronteira a acrescentar: eles nao importam nada do produto
 * - dirigem o sistema pela porta da frente, como um cliente faria. O unico
 * ajuste e o ambiente: os `.mjs` de apoio rodam em Node puro, sem o
 * `tsconfig` que informa os globais.
 */
export default [
  ...base,
  {
    files: ["**/*.mjs"],
    languageOptions: { globals: globals.node },
  },
];
