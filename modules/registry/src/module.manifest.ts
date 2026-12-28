import { defineModule } from "@nexora/core";

/**
 * Manifesto do modulo Cadastros.
 *
 * E a unica coisa que o kernel sabe sobre este modulo. Tudo o que ele quer do
 * sistema passa por aqui, de forma declarativa.
 *
 * Cadastros e o primeiro modulo de negocio, e por isso tambem e a PROVA do
 * sistema de modulos: se algo do kernel so funcionava para o proprio kernel,
 * aparece aqui.
 *
 * ## Por que as permissoes sao separadas por recurso
 *
 * `partner` e `product` sao permissoes distintas porque as pessoas sao
 * distintas: quem cadastra produto na loja normalmente nao e quem cadastra
 * cliente, e num ERP a permissao larga demais vira o caminho por onde o dado
 * errado entra. `import` e uma terceira porque uma importacao de CSV toca
 * milhares de linhas de uma vez - e um engano ali nao se desfaz clicando.
 */
export default defineModule({
  id: "registry",
  name: "Cadastros",
  version: "0.1.0",

  // Faixa de versoes do kernel com que este modulo funciona.
  engine: "^0.1.0",

  // Nao depende de nenhum outro modulo: e a base sobre a qual estoque, vendas
  // e financeiro se apoiam.
  dependsOn: [],
  softDependsOn: [],

  permissions: [
    {
      key: "registry.partner.view",
      label: "Ver clientes e fornecedores",
      default: ["viewer", "operator", "manager", "admin", "owner"],
    },
    {
      key: "registry.partner.manage",
      label: "Criar e editar clientes e fornecedores",
      default: ["operator", "manager", "admin", "owner"],
    },
    {
      key: "registry.product.view",
      label: "Ver produtos",
      default: ["viewer", "operator", "manager", "admin", "owner"],
    },
    {
      key: "registry.product.manage",
      label: "Criar e editar produtos",
      default: ["manager", "admin", "owner"],
    },
    {
      key: "registry.category.manage",
      label: "Organizar categorias e unidades",
      default: ["manager", "admin", "owner"],
    },
    {
      // Piso em `manager`: uma importacao toca milhares de linhas de uma vez, e
      // desfazer nao e clicar - e um caso de restaurar backup. Nenhum owner
      // pode conceder isto a um operador.
      key: "registry.import.run",
      label: "Importar cadastros por arquivo",
      default: ["admin", "owner"],
      floor: "manager",
    },
  ],

  slots: {
    nav: [
      {
        group: "Cadastros",
        key: "registry.partners",
        href: "/parceiros",
        label: "Clientes e fornecedores",
        order: 10,
        permission: "registry.partner.view",
      },
      {
        group: "Cadastros",
        key: "registry.products",
        href: "/produtos",
        label: "Produtos",
        order: 20,
        permission: "registry.product.view",
      },
      {
        group: "Cadastros",
        key: "registry.categories",
        href: "/categorias",
        label: "Categorias",
        order: 30,
        permission: "registry.product.view",
      },
      {
        group: "Cadastros",
        key: "registry.price_tables",
        href: "/tabelas-de-preco",
        label: "Tabelas de preço",
        order: 25,
        permission: "registry.product.view",
      },
      {
        group: "Cadastros",
        key: "registry.attributes",
        href: "/atributos",
        label: "Características",
        order: 35,
        permission: "registry.product.view",
      },
      {
        group: "Cadastros",
        key: "registry.labels",
        href: "/produtos/etiquetas",
        label: "Etiquetas",
        order: 40,
        // A mesma de quem imprime: a etiqueta e o preco na prateleira.
        permission: "registry.product.manage",
      },
    ],
  },

  // Contrato publico: o que este modulo publica e o que escuta. Estoque e
  // vendas vao consumir daqui a partir da Fase 6.
  publishes: [],
  subscribes: [],
});
