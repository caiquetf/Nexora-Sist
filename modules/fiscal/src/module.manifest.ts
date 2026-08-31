import { defineModule } from "@nexora/core";

/**
 * Manifesto do modulo Fiscal.
 *
 * E a unica coisa que o kernel sabe sobre este modulo. Tudo o que ele quer do
 * sistema passa por aqui, de forma declarativa.
 */
export default defineModule({
  id: "fiscal",
  name: "Fiscal",
  version: "0.1.0",

  // Faixa de versoes do kernel com que este modulo funciona.
  engine: "^0.1.0",

  // Sem estes, o modulo nao ativa.
  dependsOn: ["registry", "sales"],
  // Se presentes, integra; se nao, funciona sem.
  softDependsOn: [],

  permissions: [
    {
      key: "fiscal.document.view",
      label: "Visualizar documentos fiscais",
      default: ["viewer", "operator", "manager", "admin", "owner"],
    },
    {
      key: "fiscal.document.issue",
      label: "Emitir documento fiscal",
      default: ["operator", "manager", "admin", "owner"],
    },
    {
      // Cancelar tem piso mais alto do que emitir de proposito: emitir e a
      // operacao do dia, e cancelar desfaz um documento que ja existe perante
      // o fisco, com prazo legal e efeito sobre estoque e faturamento.
      key: "fiscal.document.cancel",
      label: "Cancelar documento fiscal",
      default: ["manager", "admin", "owner"],
    },
    {
      // A regra tributaria decide o imposto de TODA nota. Quem a altera muda o
      // que a empresa recolhe, e o erro so aparece na apuracao.
      key: "fiscal.rule.manage",
      label: "Configurar regras tributarias",
      default: ["admin", "owner"],
    },
  ],

  slots: {
    nav: [
      {
        group: "Fiscal",
        key: "fiscal.documents",
        href: "/fiscal",
        label: "Notas fiscais",
        order: 10,
        permission: "fiscal.document.view",
      },
    ],
  },

  // Contrato publico: o que este modulo publica e o que escuta.
  publishes: [],
  subscribes: [],
});
