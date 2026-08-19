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
    /**
     * O menu do proprio nucleo.
     *
     * Passa pelo mesmo mecanismo dos modulos de negocio - inclusive o filtro por
     * permissao - em vez de ser uma lista fixa na interface. Uma lista fixa
     * discordaria dos guards assim que a empresa personalizasse a matriz, e a
     * tela ofereceria o que a API recusa.
     *
     * `order` em dezenas: um modulo futuro pode se colocar entre dois itens sem
     * renumerar o que ja existe.
     */
    slots: {
      nav: [
        {
          group: "Administracao",
          key: "core.users",
          href: "/usuarios",
          label: "Usuarios",
          order: 10,
          permission: "core.user.view",
        },
        {
          group: "Administracao",
          key: "core.company",
          href: "/empresa",
          label: "Empresa e filiais",
          order: 20,
          permission: "core.company.view",
        },
        {
          group: "Administracao",
          key: "core.permissions",
          href: "/permissoes",
          label: "Permissoes",
          order: 30,
          permission: "core.permission.view",
        },
        {
          group: "Administracao",
          key: "core.audit",
          href: "/auditoria",
          label: "Auditoria",
          order: 40,
          permission: "core.audit.view",
        },
        {
          group: "Administracao",
          key: "core.license",
          href: "/licenca",
          label: "Licenca",
          order: 50,
          permission: "core.license.manage",
        },
      ],
    },
  }),
]);

/** Versao do kernel, conferida contra a faixa `engine` de cada modulo. */
export const ENGINE_VERSION = "0.1.0";
