import { defineModule } from "@nexora/core";

/**
 * Manifesto da Central de Licencas.
 *
 * O modulo do FABRICANTE: quem vende o NEXORA controla aqui clientes, planos,
 * licencas emitidas e cobrancas. Viaja em todo artefato, como qualquer modulo,
 * e so abre para quem tem `central` na licenca - e, mesmo aberto, nao emite
 * nada sem a chave privada, que nunca entra no artefato: a assinatura acontece
 * no navegador de quem emite, com o arquivo escolhido no proprio disco
 * (LICENSING.md 8.1).
 */
export default defineModule({
  id: "central",
  name: "Central de Licenças",
  version: "0.1.0",
  engine: "^0.1.0",

  // Sozinha de proposito. A carteira de licencas nao precisa do cadastro de
  // parceiros nem do Financeiro da loja: misturar os clientes do software com
  // os clientes do balcao poria CNPJ de quem compra licenca na tela do caixa.
  dependsOn: [],
  softDependsOn: [],

  permissions: [
    {
      key: "central.license.view",
      label: "Ver a carteira de licenças e cobranças",
      default: ["admin", "owner"],
      floor: "manager",
    },
    {
      key: "central.license.manage",
      label: "Cadastrar clientes, planos e instalações e dar baixa em cobranças",
      default: ["admin", "owner"],
      floor: "manager",
    },
    {
      // Emitir libera o sistema inteiro de um cliente, por anos se o plano
      // for perpetuo. Dono por padrao, e nunca abaixo de administrador.
      key: "central.license.issue",
      label: "Emitir licenças",
      default: ["owner"],
      floor: "admin",
    },
  ],

  slots: {
    nav: [
      {
        group: "Central de Licenças",
        key: "central.painel",
        href: "/central",
        label: "Painel",
        order: 90,
        permission: "central.license.view",
      },
      {
        group: "Central de Licenças",
        key: "central.clientes",
        href: "/central/clientes",
        label: "Clientes",
        order: 91,
        permission: "central.license.view",
      },
      {
        group: "Central de Licenças",
        key: "central.cobrancas",
        href: "/central/cobrancas",
        label: "Cobranças",
        order: 92,
        permission: "central.license.view",
      },
      {
        group: "Central de Licenças",
        key: "central.planos",
        href: "/central/planos",
        label: "Planos",
        order: 93,
        permission: "central.license.view",
      },
    ],
  },

  publishes: [],
  subscribes: [],
});
