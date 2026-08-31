/**
 * O que a INTERFACE pode importar do Fiscal.
 *
 * Este arquivo existe por uma razao mecanica: o barril do modulo (`index.ts`)
 * arrasta `application/` e `schema/`, que importam `@nexora/core` - e o barril
 * do kernel carrega o binario NATIVO do argon2. Importa-lo de um componente de
 * cliente quebra a build do Next, e o erro nao fala de argon2 nenhum.
 *
 * Aqui entram apenas os arquivos de dominio que NAO tocam o kernel. `tributos`
 * fica de fora de proposito: ele importa a aritmetica decimal do core, e a tela
 * nao precisa calcular imposto - ela mostra o que foi calculado.
 *
 * Um teste garante que esta fronteira continua valendo, porque ela e facil de
 * furar sem perceber: basta um `import` novo em qualquer arquivo abaixo.
 */
export * from "./domain/cfop.js";
export * from "./domain/chave.js";
export * from "./domain/documento.js";
export * from "./domain/situacao.js";
export * from "./domain/transmissao.js";
