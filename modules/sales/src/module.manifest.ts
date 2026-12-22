import { defineModule } from "@nexora/core";

/**
 * Manifesto do modulo Vendas.
 *
 * E a unica coisa que o kernel sabe sobre este modulo. Tudo o que ele quer do
 * sistema passa por aqui, de forma declarativa.
 */
export default defineModule({
  id: "sales",
  name: "Vendas",
  version: "0.1.0",
  engine: "^0.1.0",

  // Cliente vem de Cadastros; a baixa de mercadoria, de Estoque. Sem os dois
  // nao ha venda que se complete, e o ciclo de vida faz a dependencia valer nos
  // dois sentidos.
  dependsOn: ["registry", "inventory"],
  softDependsOn: [],

  permissions: [
    {
      key: "sales.order.view",
      label: "Ver vendas",
      default: ["viewer", "operator", "manager", "admin", "owner"],
    },
    {
      key: "sales.order.create",
      label: "Criar orçamento e pedido",
      default: ["operator", "manager", "admin", "owner"],
    },
    {
      // Confirmar reserva mercadoria para o cliente; concluir baixa o estoque.
      // As duas mudam o que a empresa tem para vender, e por isso sao separadas
      // de criar um orcamento - que nao promete nada.
      key: "sales.order.fulfill",
      label: "Confirmar e concluir venda",
      default: ["operator", "manager", "admin", "owner"],
    },
    {
      // Cancelar e devolver desfazem compromisso ja assumido com o cliente, e
      // devolucao mexe no estoque. Piso em gerencia, e nao apenas padrao.
      key: "sales.order.cancel",
      label: "Cancelar e devolver",
      default: ["manager", "admin", "owner"],
      floor: "manager",
    },
    {
      // Desconto tem TAMANHO: o limite de cada pessoa e o teto de cada produto
      // (sales:0006, registry:0008). Configurar os limites e decidir quanto do
      // resultado cada um pode abrir mao - por isso o piso em gerencia.
      //
      // Substitui `sales.discount.grant`, que era tudo-ou-nada: quem nao tinha
      // a permissao dava desconto escrevendo um preco menor no item.
      key: "sales.discount.manage",
      label: "Configurar limites de desconto",
      default: ["admin", "owner"],
      floor: "manager",
    },
    {
      // Quanto vale o selo e quanto vale o premio e decisao sobre o resultado
      // da loja, como o limite de desconto.
      key: "sales.loyalty.manage",
      label: "Configurar o cartão fidelidade",
      default: ["admin", "owner"],
      floor: "manager",
    },
  ],

  slots: {
    nav: [
      {
        group: "Vendas",
        key: "pedidos",
        href: "/vendas",
        label: "Vendas",
        order: 60,
        permission: "sales.order.view",
      },
      {
        // O orcamento de WhatsApp, montado no celular: nome, telefone e itens.
        group: "Vendas",
        key: "orcamento-rapido",
        href: "/vendas/orcamento-rapido",
        label: "Orçamento rápido",
        order: 60.5,
        permission: "sales.order.create",
      },
      {
        group: "Vendas",
        key: "encomendas",
        href: "/vendas/encomendas",
        label: "Encomendas",
        order: 61,
        permission: "sales.order.view",
      },
      {
        group: "Vendas",
        key: "fidelidade",
        href: "/vendas/fidelidade",
        label: "Cartão fidelidade",
        order: 62,
        permission: "sales.order.view",
      },
      {
        // Em Administracao, ao lado de Permissoes: e configuracao da loja, e
        // nao tarefa do dia de quem vende.
        group: "Administração",
        key: "descontos",
        href: "/configuracoes/descontos",
        label: "Descontos",
        order: 32,
        permission: "sales.discount.manage",
      },
    ],
  },

  // Vazios: nao ha barramento de eventos no kernel, e declarar publicacao que
  // ninguem entrega e contrato mentiroso. O que Vendas precisa de Estoque e do
  // Financeiro passa por PORTA, declarada em `application/ports.ts`.
  publishes: [],
  subscribes: [],
});
