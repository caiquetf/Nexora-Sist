import { defineModule, type ModuleManifest } from "@nexora/core";

/**
 * Modulos presentes nesta instalacao.
 *
 * Estatico de proposito. Um modulo e codigo: para ele existir, o codigo precisa
 * estar no artefato, e isso e uma decisao de empacotamento, nao de tempo de
 * execucao. Carregar codigo de dentro do banco seria executar, com privilegio
 * de aplicacao, algo que entrou por um caminho de dados.
 *
 * O que muda em tempo de execucao, sem restart, e a ATIVACAO por empresa - que
 * e o que o administrador realmente liga e desliga.
 *
 * A partir da Fase 5 cada modulo de negocio traz o proprio manifesto e esta
 * lista passa a importa-los.
 */
export const INSTALLED_MODULES_TOKEN = Symbol("NEXORA_INSTALLED_MODULES");
export const ENGINE_VERSION_TOKEN = Symbol("NEXORA_ENGINE_VERSION");

export const INSTALLED_MODULES: readonly ModuleManifest[] = Object.freeze([
  // O kernel se declara como modulo para aparecer na tela de modulos e para o
  // resolvedor conhece-lo como dependencia. Nao e licenciavel: sem ele nao ha
  // sistema.
  defineModule({
    id: "core",
    name: "Nucleo",
    version: "0.1.0",
    engine: "*",
    licensable: false,
    permissions: [],
  }),
]);

/** Versao do kernel, conferida contra a faixa `engine` de cada modulo. */
export const ENGINE_VERSION = "0.1.0";
