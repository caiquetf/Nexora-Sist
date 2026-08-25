import { defineModule } from "@nexora/core";

/**
 * Manifesto do modulo Financeiro.
 *
 * E a unica coisa que o kernel sabe sobre este modulo. Tudo o que ele quer do
 * sistema passa por aqui, de forma declarativa.
 */
export default defineModule({
  id: "finance",
  name: "Financeiro",
  version: "0.1.0",
  engine: "^0.1.0",

  // Parceiro vem de Cadastros: um titulo a receber e de ALGUEM, e um razao sem
  // contraparte nao responde "quem me deve".
  dependsOn: ["registry"],
  // Vendas e opcional: o Financeiro funciona sozinho - lancamento manual, conta
  // a pagar, balancete - e ganha a geracao automatica de titulo quando Vendas
  // estiver ativo. Dependencia DURA aqui obrigaria quem so quer controlar
  // despesa a ativar o modulo de vendas.
  softDependsOn: ["sales"],

  permissions: [
    {
      key: "finance.entry.view",
      label: "Ver lançamentos e balancete",
      default: ["viewer", "manager", "admin", "owner"],
    },
    {
      // Lancar no razao mexe no resultado da empresa. Piso em gerencia, e nao
      // apenas padrao: um operador de balcao nao lanca contabilidade.
      key: "finance.entry.post",
      label: "Lançar no razão",
      default: ["manager", "admin", "owner"],
      floor: "manager",
    },
    {
      // Estornar desfaz um fato ja registrado. Quem pode lancar nem sempre deve
      // poder desfazer o que outro lancou.
      key: "finance.entry.reverse",
      label: "Estornar lançamento",
      default: ["admin", "owner"],
      floor: "manager",
    },
    {
      key: "finance.account.manage",
      label: "Gerenciar plano de contas e centros de custo",
      default: ["admin", "owner"],
      floor: "manager",
    },
  ],

  slots: {
    nav: [
      {
        group: "Financeiro",
        key: "titulos",
        href: "/financeiro/titulos",
        label: "Contas a pagar/receber",
        order: 70,
        permission: "finance.entry.view",
      },
      {
        group: "Financeiro",
        key: "caixa",
        href: "/financeiro/caixa",
        label: "Fluxo de caixa",
        order: 71,
        permission: "finance.entry.view",
      },
      {
        group: "Financeiro",
        key: "balancete",
        href: "/financeiro/balancete",
        label: "Balancete",
        order: 72,
        permission: "finance.entry.view",
      },
      {
        group: "Financeiro",
        key: "contas",
        href: "/financeiro/contas",
        label: "Plano de contas",
        order: 73,
        permission: "finance.account.manage",
      },
    ],
  },

  // Vazios, e de proposito: o kernel ainda NAO tem barramento de eventos, e
  // declarar aqui o que ninguem entrega seria um contrato mentiroso - o pior
  // tipo, porque parece cumprido. O que Vendas e Financeiro trocam hoje passa
  // por PORTA (MODULE_SYSTEM.md 6), sincronamente, e a porta esta declarada em
  // quem consome. O barramento entra quando o terceiro assinante existir.
  publishes: [],
  subscribes: [],
});
