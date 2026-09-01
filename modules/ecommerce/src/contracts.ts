/**
 * O que a INTERFACE pode importar da Loja.
 *
 * Este arquivo existe por uma razao mecanica: o barril do modulo (`index.ts`)
 * arrasta `application/` e `schema/`, que importam `@nexora/core` - e o barril
 * do kernel carrega o binario NATIVO do argon2. Importa-lo de um componente de
 * cliente quebra a build do Next, e o erro nao fala de argon2 nenhum.
 *
 * Entram apenas os arquivos de dominio que NAO tocam o kernel, mais os schemas
 * Zod da borda HTTP. `disponibilidade.ts` e `preco.ts` ficam de fora de
 * proposito: eles importam a aritmetica decimal do core, e a tela nao calcula
 * disponibilidade - ela mostra o que o servidor calculou.
 *
 * Um teste garante que esta fronteira continua valendo, porque ela e facil de
 * furar sem perceber: basta um `import` novo em qualquer arquivo abaixo.
 */
export * from "./domain/pedido.js";
export * from "./api/ecommerce.dto.js";
