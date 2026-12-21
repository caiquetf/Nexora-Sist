import { defineModule } from "@nexora/core";

/**
 * Manifesto do modulo Estoque.
 *
 * E a unica coisa que o kernel sabe sobre este modulo. Tudo o que ele quer do
 * sistema passa por aqui, de forma declarativa.
 */
export default defineModule({
  id: "inventory",
  name: "Estoque",
  version: "0.1.0",

  engine: "^0.1.0",

  // Sem Cadastros nao ha produto para movimentar. A dependencia e declarada, e
  // o ciclo de vida a faz valer nos dois sentidos: Estoque nao ativa sem
  // Cadastros, e Cadastros nao desativa com Estoque ativo.
  dependsOn: ["registry"],
  softDependsOn: [],

  permissions: [
    {
      key: "inventory.balance.view",
      label: "Ver saldo em estoque",
      default: ["viewer", "operator", "manager", "admin", "owner"],
    },
    {
      key: "inventory.warehouse.manage",
      label: "Gerenciar depósitos",
      default: ["manager", "admin", "owner"],
      floor: "manager",
    },
    {
      key: "inventory.move.create",
      label: "Lançar entrada e saída",
      default: ["operator", "manager", "admin", "owner"],
    },
    {
      // Ajuste e o movimento que muda o saldo sem documento por tras: e por ele
      // que uma diferenca some. Piso em gerencia, e nao apenas padrao - nenhuma
      // concessao pode dar ajuste a um operador.
      key: "inventory.move.adjust",
      label: "Ajustar saldo",
      default: ["manager", "admin", "owner"],
      floor: "manager",
    },
    {
      key: "inventory.move.reverse",
      label: "Estornar movimento",
      default: ["manager", "admin", "owner"],
      floor: "manager",
    },
    {
      key: "inventory.reconcile.run",
      label: "Reconciliar saldo com o livro",
      default: ["admin", "owner"],
      floor: "admin",
    },
  ],

  slots: {
    nav: [
      {
        group: "Estoque",
        key: "saldo",
        href: "/estoque",
        label: "Saldo",
        order: 50,
        permission: "inventory.balance.view",
      },
      {
        group: "Estoque",
        key: "depositos",
        href: "/estoque/depositos",
        label: "Depósitos",
        order: 51,
        permission: "inventory.warehouse.manage",
      },
      {
        group: "Estoque",
        key: "quebras",
        href: "/estoque/quebras",
        label: "Quebras",
        order: 52,
        permission: "inventory.balance.view",
      },
    ],
  },

  // Contrato publico: o que este modulo publica e o que escuta. Vendas e
  // Compras vao reagir a estes, sem que o Estoque conheca nenhum dos dois.
  // Vazio: nao ha barramento de eventos no kernel, e declarar publicacao que
  // ninguem entrega e contrato mentiroso - o pior tipo, porque parece cumprido.
  publishes: [],
  subscribes: [],
});
