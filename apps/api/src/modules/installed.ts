import { defineModule, type ModuleManifest } from "@nexora/core";
import { manifest as registry } from "@nexora/module-registry";
import { manifest as inventory } from "@nexora/module-inventory";
import { manifest as finance } from "@nexora/module-finance";
import { manifest as sales } from "@nexora/module-sales";
import { manifest as purchases } from "@nexora/module-purchases";
import { manifest as pos } from "@nexora/module-pos";
import { manifest as fiscal } from "@nexora/module-fiscal";
import { manifest as ecommerce } from "@nexora/module-ecommerce";
import { manifest as central } from "@nexora/module-central";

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
 * Cada modulo de negocio traz o proprio manifesto, e esta lista apenas os
 * importa: o kernel nunca sabe o que ha DENTRO deles.
 */
export const INSTALLED_MODULES_TOKEN = Symbol("NEXORA_INSTALLED_MODULES");
export const ENGINE_VERSION_TOKEN = Symbol("NEXORA_ENGINE_VERSION");

export const INSTALLED_MODULES: readonly ModuleManifest[] = Object.freeze([
  // O kernel se declara como modulo para aparecer na tela de modulos e para o
  // resolvedor conhece-lo como dependencia. Nao e licenciavel: sem ele nao ha
  // sistema.
  defineModule({
    id: "core",
    name: "Núcleo",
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
          group: "Administração",
          key: "core.users",
          href: "/usuarios",
          label: "Usuários",
          order: 10,
          permission: "core.user.view",
        },
        {
          group: "Administração",
          key: "core.company",
          href: "/empresa",
          label: "Empresa e filiais",
          order: 20,
          permission: "core.company.view",
        },
        {
          // Sem esta tela o sistema de modulos nao e um recurso do produto: o
          // modulo estaria no artefato, licenciado, e ainda assim inalcancavel
          // - a ativacao so aconteceria por chamada direta a API.
          group: "Administração",
          key: "core.modules",
          href: "/modulos",
          label: "Módulos",
          order: 25,
          permission: "core.settings.view",
        },
        {
          group: "Administração",
          key: "core.permissions",
          href: "/permissoes",
          label: "Permissões",
          order: 30,
          permission: "core.permission.view",
        },
        {
          group: "Administração",
          key: "core.audit",
          href: "/auditoria",
          label: "Auditoria",
          order: 40,
          permission: "core.audit.view",
        },
        {
          group: "Administração",
          key: "core.license",
          href: "/licenca",
          label: "Licença",
          order: 50,
          permission: "core.license.manage",
        },
      ],
    },
  }),

  // Primeiro modulo de negocio. Licenciavel: entra pela licenca e e ativado
  // por empresa, como qualquer outro.
  registry,

  // Estoque depende de Cadastros - o resolvedor topologico cuida da ordem, e o
  // ciclo de vida impede ativar um sem o outro.
  inventory,

  // Vendas depende dos dois: cliente vem de Cadastros, a baixa vem de Estoque.
  sales,

  // Compras depende de Cadastros e de Estoque: o fornecedor vem de um, e o
  // recebimento ENTRA no outro. Uma compra que nao pode dar entrada em lugar
  // nenhum nao e uma compra.
  purchases,

  // O PDV depende dos tres: bipa produto de Cadastros, tira do deposito de
  // Estoque e registra a venda no documento de Vendas. Ele nao guarda venda
  // propria - ter documento proprio criaria dois lugares para responder
  // "quanto vendi hoje".
  pos,

  // A Loja depende de Cadastros (o que se anuncia e um produto), de Estoque (o
  // que se anuncia precisa existir no deposito do canal) e de Vendas (o pedido
  // aceito vira venda). Sem os tres ela nao e uma loja limitada: e uma tela que
  // falha na primeira requisicao.
  ecommerce,

  // Fiscal depende de Cadastros (produto tem NCM e origem; destinatario tem
  // documento e endereco) e de Vendas (a nota nasce de uma venda concluida).
  // Nao depende de Estoque: a nota descreve o que saiu, e quem baixou o estoque
  // foi a venda.
  fiscal,

  // Financeiro depende de Cadastros (o titulo e de alguem) e conhece Vendas de
  // forma FRACA: ele funciona sozinho - lancamento manual, balancete - e ganha
  // a geracao automatica de titulo quando Vendas estiver ativo.
  finance,

  // A Central de Licencas e do FABRICANTE, e fica sozinha: nao depende de
  // modulo nenhum. Viaja em todo artefato e so abre com `central` na licenca.
  central,
]);

/** Versao do kernel, conferida contra a faixa `engine` de cada modulo. */
export const ENGINE_VERSION = "0.1.0";
