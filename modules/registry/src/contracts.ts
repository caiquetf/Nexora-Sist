/**
 * A parte do modulo que atravessa a fronteira HTTP.
 *
 * Ponto de entrada separado do `index.ts` por uma razao concreta: o `index`
 * exporta o `@Module` do NestJS e o servico, e quem importar o barril inteiro
 * do lado do NAVEGADOR arrasta o NestJS para dentro do bundle da interface -
 * megabytes de framework de servidor numa tela que so precisa de um schema Zod.
 *
 * Aqui so entra o que nao depende de framework: validacao e formato. E o que a
 * interface consome, e e o mesmo objeto que a API usa para recusar - uma regra
 * so, nao duas que discordam.
 */
export * from "./domain/documento.js";
export * from "./domain/busca.js";
export * from "./domain/gtin.js";
export * from "./domain/unidade.js";
export * from "./api/partners.dto.js";
export * from "./api/products.dto.js";
export * from "./api/attributes.dto.js";
export * from "./domain/pacotes.js";
export * from "./domain/csv.js";
export * from "./api/import.dto.js";
export * from "./api/tabelas-de-preco.dto.js";
