import { defineModule } from "@nexora/core";

/**
 * Manifesto do modulo Compras.
 *
 * E a unica coisa que o kernel sabe sobre este modulo. Tudo o que ele quer do
 * sistema passa por aqui, de forma declarativa.
 */
export default defineModule({
  id: "purchases",
  name: "Compras",
  version: "0.1.0",
  engine: "^0.1.0",

  // Fornecedor e produto vem de Cadastros, e o recebimento ENTRA no estoque -
  // as duas sao dependencias duras: uma compra que nao pode dar entrada em
  // lugar nenhum nao e uma compra, e uma sem fornecedor nao responde "de quem".
  dependsOn: ["registry", "inventory"],
  // O Financeiro e opcional: quem so quer controlar o que pediu e o que chegou
  // continua comprando, e ganha o titulo a pagar automatico quando ele estiver
  // ativo. Dependencia DURA aqui obrigaria esse cliente a ativar a
  // contabilidade inteira.
  softDependsOn: ["finance"],

  permissions: [
    {
      key: "purchases.order.view",
      label: "Ver compras e recebimentos",
      default: ["viewer", "manager", "admin", "owner"],
    },
    {
      key: "purchases.order.create",
      label: "Criar e editar cotações",
      default: ["manager", "admin", "owner"],
    },
    {
      // Emitir o pedido compromete dinheiro da empresa com um fornecedor. Piso
      // em gerencia, e nao apenas padrao: quem cota nem sempre e quem aprova.
      key: "purchases.order.approve",
      label: "Emitir pedido ao fornecedor",
      default: ["manager", "admin", "owner"],
      floor: "manager",
    },
    {
      // Cancelar desfaz um compromisso ja assumido - inclusive um pedido com
      // mercadoria a caminho.
      key: "purchases.order.cancel",
      label: "Cancelar compra",
      default: ["admin", "owner"],
      floor: "manager",
    },
    {
      // Receber move estoque e cria passivo, e quem confere a mercadoria na
      // doca raramente e quem aprova o pedido - de proposito, e o controle
      // mais antigo que existe em compras.
      key: "purchases.receipt.create",
      label: "Registrar recebimento de mercadoria",
      default: ["manager", "admin", "owner"],
    },
  ],

  slots: {
    nav: [
      {
        // Primeiro do grupo: e o que a loja faz toda semana. O pedido formal
        // fica para quem compra com antecedencia.
        group: "Compras",
        key: "entrada-por-nota",
        href: "/compras/entrada",
        label: "Entrada por nota",
        order: 59,
        permission: "purchases.receipt.create",
      },
      {
        group: "Compras",
        key: "pedidos",
        href: "/compras",
        label: "Pedidos de compra",
        order: 60,
        permission: "purchases.order.view",
      },
      {
        group: "Compras",
        key: "recebimentos",
        href: "/compras/recebimentos",
        label: "Recebimentos pendentes",
        order: 61,
        permission: "purchases.order.view",
      },
    ],
  },

  // Vazios, e de proposito: o kernel ainda NAO tem barramento de eventos, e
  // declarar aqui o que ninguem entrega seria um contrato mentiroso - o pior
  // tipo, porque parece cumprido. O que Compras troca com Estoque e Financeiro
  // passa por PORTA (MODULE_SYSTEM.md 6), declarada em quem consome.
  publishes: [],
  subscribes: [],
});
