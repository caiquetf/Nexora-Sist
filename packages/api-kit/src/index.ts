/**
 * A superficie HTTP do kernel, para os modulos de negocio.
 *
 * Existe por uma fronteira que o primeiro modulo de negocio cobrou na hora de
 * escrever o primeiro controller: `MODULE_SYSTEM.md` 2 diz que o modulo traz os
 * proprios controllers, e `MODULE_SYSTEM.md` 6 regra 1 proibe modulo importar
 * de fora do que e publico. Os decoradores que TODA rota precisa - permissao,
 * modulo exigido, isencao de licenca, contexto da requisicao, validacao de
 * entrada - moravam dentro de `apps/api/src`, onde nenhum modulo alcanca.
 *
 * A alternativa seria escrever os controllers do modulo dentro da aplicacao. E
 * o que teria acontecido se o primeiro modulo cedesse - e, cedendo uma vez,
 * cederiam todos: o monolito modular para de ser modular exatamente assim.
 *
 * O que NAO entra aqui: nada que decida politica. `AuthGuard`, `LicenseGuard` e
 * o `DatabaseModule` continuam na aplicacao, porque quem os configura e a
 * instalacao. Aqui ficam so as DECLARACOES que os guards leem.
 *
 * `@nexora/core` nao poderia hospedar isto: o kernel de dominio nao depende de
 * framework HTTP, e ha teste de arquitetura que reprova se depender.
 */
export * from "./permissions.decorator.js";
export * from "./module.decorator.js";
export * from "./license.decorators.js";
export * from "./request-context.js";
export * from "./zod-validation.pipe.js";
export * from "./database.token.js";
export * from "./public.decorator.js";
export * from "./metodos.js";
