/**
 * NEXORA - kernel.
 *
 * Contem apenas o que toda instalacao tem, independente de edicao ou modulo
 * contratado (ARCHITECTURE.md 4.1). Nenhuma regra de vendas, estoque,
 * financeiro ou fiscal entra aqui.
 *
 * Teste de fronteira, aplicado em code review: se a definicao de um servico
 * precisa citar um conceito de negocio para ser explicada, ele nao pertence ao
 * kernel.
 */
export * from "./money/index.js";
