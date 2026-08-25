import { defineModule } from "@nexora/core";

/**
 * Manifesto do modulo PDV.
 *
 * E a unica coisa que o kernel sabe sobre este modulo. Tudo o que ele quer do
 * sistema passa por aqui, de forma declarativa.
 */
export default defineModule({
  id: "pos",
  name: "PDV",
  version: "0.1.0",
  engine: "^0.1.0",

  // Tres dependencias DURAS, e nenhuma e opcional por um motivo so: o PDV nao
  // guarda venda propria. Ele bipa produto (Cadastros), tira do deposito
  // (Estoque) e registra a venda no documento de Vendas. Sem qualquer uma
  // delas, o botao "vender" nao teria o que fazer.
  dependsOn: ["registry", "inventory", "sales"],
  // O Financeiro e opcional: sem ele o balcao continua vendendo e a gaveta
  // continua fechando. O que se perde e a BAIXA automatica do titulo da venda
  // paga no ato - e uma instalacao que nao usa contas a receber nao sente falta.
  softDependsOn: ["finance"],

  permissions: [
    {
      key: "pos.session.view",
      label: "Ver caixas e conferências",
      default: ["viewer", "operator", "manager", "admin", "owner"],
    },
    {
      key: "pos.session.open",
      label: "Abrir caixa",
      default: ["operator", "manager", "admin", "owner"],
    },
    {
      // Fechar apura a diferenca do turno e a grava como fato assinado. Quem
      // opera o caixa fecha o proprio caixa - e o controle esta em a diferenca
      // ficar registrada, nao em impedir o fechamento.
      key: "pos.session.close",
      label: "Fechar caixa e conferir a gaveta",
      default: ["operator", "manager", "admin", "owner"],
    },
    {
      key: "pos.sale.register",
      label: "Registrar venda no balcão",
      default: ["operator", "manager", "admin", "owner"],
    },
    {
      // Suprimento POE dinheiro na gaveta: qualquer operador faz, e o erro
      // aparece na conferencia como sobra.
      key: "pos.cash.supply",
      label: "Registrar suprimento (entrada de troco)",
      default: ["operator", "manager", "admin", "owner"],
    },
    {
      // Sangria TIRA dinheiro da gaveta, e e exatamente o movimento que um
      // desvio usaria. Piso em gerencia, e nao apenas padrao: uma matriz
      // gravada a mao nunca desce isso para "qualquer um que opera o caixa".
      key: "pos.cash.withdraw",
      label: "Registrar sangria (retirada de dinheiro)",
      default: ["manager", "admin", "owner"],
      floor: "manager",
    },
    {
      key: "pos.terminal.manage",
      label: "Cadastrar e configurar terminais",
      default: ["admin", "owner"],
      floor: "manager",
    },
  ],

  slots: {
    nav: [
      {
        group: "PDV",
        key: "balcao",
        href: "/pdv",
        label: "Frente de caixa",
        order: 70,
        permission: "pos.sale.register",
      },
      {
        group: "PDV",
        key: "caixas",
        href: "/pdv/caixas",
        label: "Caixas e conferências",
        order: 71,
        permission: "pos.session.view",
      },
      {
        group: "PDV",
        key: "terminais",
        href: "/pdv/terminais",
        label: "Terminais",
        order: 72,
        permission: "pos.terminal.manage",
      },
    ],
  },

  // Vazios, e de proposito: o kernel ainda NAO tem barramento de eventos, e
  // declarar aqui o que ninguem entrega seria um contrato mentiroso - o pior
  // tipo, porque parece cumprido. O que o PDV troca com Cadastros, Vendas e
  // Financeiro passa por PORTA (MODULE_SYSTEM.md 6), declarada em quem consome.
  publishes: [],
  subscribes: [],
});
