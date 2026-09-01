import { defineModule } from "@nexora/core";

/**
 * Manifesto do modulo Loja.
 *
 * E a unica coisa que o kernel sabe sobre este modulo. Tudo o que ele quer do
 * sistema passa por aqui, de forma declarativa.
 */
export default defineModule({
  id: "ecommerce",
  name: "Loja",
  version: "0.1.0",

  // Faixa de versoes do kernel com que este modulo funciona.
  engine: "^0.1.0",

  // Sem estes, o modulo nao ativa. A loja publica produto do Cadastros, anuncia
  // saldo do Estoque, e o pedido aceito vira documento em Vendas - sem os tres
  // ela nao e uma loja limitada, e uma tela que falha na primeira requisicao.
  dependsOn: ["registry", "inventory", "sales"],
  // Se presentes, integra; se nao, funciona sem.
  softDependsOn: [],

  permissions: [
    {
      key: "ecommerce.channel.view",
      label: "Visualizar canais e anúncios",
      default: ["viewer", "operator", "manager", "admin", "owner"],
    },
    {
      // Atender pedido E a operacao do dia de quem trabalha na loja.
      key: "ecommerce.order.manage",
      label: "Aceitar e recusar pedidos da loja",
      default: ["operator", "manager", "admin", "owner"],
    },
    {
      // Publicar poe o produto a venda na INTERNET, com preco. Um preco errado
      // publicado por engano fica visivel para todo mundo antes de alguem aqui
      // perceber - e o cliente que comprou tem razao de cobrar aquele preco.
      key: "ecommerce.publication.manage",
      label: "Publicar e despublicar produtos",
      default: ["manager", "admin", "owner"],
    },
    {
      // O canal carrega credencial de marketplace e a chave publica da vitrine.
      // Quem mexe nele muda para onde a loja vende e quem consegue ler o
      // catalogo.
      key: "ecommerce.channel.manage",
      label: "Configurar canais de venda",
      default: ["admin", "owner"],
    },
  ],

  slots: {
    nav: [
      {
        group: "Loja",
        key: "ecommerce.orders",
        href: "/loja",
        label: "Pedidos da loja",
        order: 10,
        permission: "ecommerce.order.manage",
      },
      {
        group: "Loja",
        key: "ecommerce.channels",
        href: "/loja/canais",
        label: "Canais e anúncios",
        order: 20,
        permission: "ecommerce.channel.view",
      },
    ],
  },

  // Contrato publico: o que este modulo publica e o que escuta.
  publishes: [],
  subscribes: [],
});
