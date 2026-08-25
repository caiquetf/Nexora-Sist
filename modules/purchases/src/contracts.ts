/**
 * O que a INTERFACE pode importar deste modulo.
 *
 * Caminho separado do `index.ts` porque este arquivo nao pode arrastar NestJS,
 * Drizzle nem nada de servidor para dentro do navegador. So dominio e schema de
 * borda - as regras que tela e API precisam concordar, escritas uma vez so.
 */
export * from "./domain/estado.js";
export * from "./domain/custo.js";
export * from "./domain/parcelas.js";
export * from "./api/compras.dto.js";
