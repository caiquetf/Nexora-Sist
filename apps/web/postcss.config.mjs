/**
 * Tailwind v4 entra como plugin do PostCSS.
 *
 * A escolha do Tailwind vem da Fase 0 (ARCHITECTURE.md 2.1). O que a torna
 * confortavel aqui e a v4 ler variaveis CSS nativamente: o tema nao duplica
 * valor nenhum, apenas aponta para os tokens - entao trocar a identidade
 * continua sendo mexer em `design/tokens.css`, e nada mais.
 */
export default {
  plugins: {
    "@tailwindcss/postcss": {},
  },
};
