/**
 * O que a Loja precisa de OUTROS modulos - e nao vai buscar.
 *
 * Um modulo nunca importa outro (MODULE_SYSTEM.md 6, regra 1). Quem consome
 * declara a interface no proprio pacote; quem fornece a implementa; a aplicacao
 * liga as pontas.
 *
 * A porta mais importante daqui e a de VENDAS, pelo mesmo motivo estrutural do
 * PDV: a loja nao guarda venda propria. Um pedido aceito e uma venda, e ter
 * documento proprio criaria dois lugares para responder "quanto vendi hoje" - e
 * a loja teria faturamento que nao aparece no balancete.
 *
 * REGRA QUE VALE PARA TODAS: uma porta abre a PROPRIA transacao. Chama-la de
 * dentro de outra pega uma segunda conexao do pool com a primeira ainda na mao,
 * e com `max` requisicoes simultaneas a API trava inteira - sem erro, sem log e
 * sem voltar (CLAUDE.md, defeito 2).
 */

export interface ProdutoNaVitrine {
  readonly id: string;
  readonly sku: string;
  readonly name: string;
  readonly unitCode: string;
  /** Casas decimais da unidade: peca vendida em "UN" nao tem meia peca. */
  readonly casasDaUnidade: number;
  /** Preco de tabela. O anuncio pode sobrescrever; este e o padrao. */
  readonly salePrice: string | null;
  readonly barcode: string | null;
  readonly isActive: boolean;
}

export interface CatalogoDaLoja {
  /** Em LOTE, para montar uma pagina de vitrine numa consulta so. */
  produtos(
    companyId: string,
    productIds: readonly string[],
  ): Promise<ReadonlyMap<string, ProdutoNaVitrine>>;

  /**
   * O parceiro, se ele for CLIENTE desta empresa.
   *
   * Usado no aceite: o pedido da loja guarda o nome que o comprador digitou, e
   * a venda precisa de um cliente do cadastro. Quem faz a ponte entre os dois e
   * uma pessoa, na tela - criar parceiro por pedido encheria o cadastro de
   * linhas que ninguem pediu, e um comprador de uma vez so nao e cliente.
   */
  cliente(companyId: string, partnerId: string): Promise<{ id: string; name: string } | null>;
}

export interface EstoqueDaLoja {
  /**
   * O saldo de cada produto NAQUELE deposito, em lote.
   *
   * Em lote e nao por item: uma vitrine de cinquenta produtos faria cinquenta
   * consultas, e cada uma delas abriria a propria transacao. Produto sem linha
   * de saldo nao aparece no mapa - a ausencia significa zero, e nao erro.
   */
  saldos(
    companyId: string,
    warehouseId: string,
    productIds: readonly string[],
  ): Promise<ReadonlyMap<string, string>>;

  /** O deposito existe e esta ativo nesta empresa? */
  depositoAtivo(companyId: string, warehouseId: string): Promise<boolean>;
}

export interface ItemParaVenda {
  readonly productId: string;
  readonly quantity: string;
  readonly unitPrice: string;
  readonly discount: string;
}

export interface VendaCriada {
  readonly id: string;
  readonly numero: string;
  readonly total: string;
}

export interface VendasDaLoja {
  /**
   * Cria a venda de um pedido aceito, ja concluida.
   *
   * Concluida, e nao em orcamento: o cliente pagou e a mercadoria vai sair. Um
   * documento que ficasse em aberto deixaria a baixa de estoque e o titulo para
   * uma segunda acao que ninguem faria - e o pedido apareceria como vendido com
   * o estoque intacto.
   */
  venderDaLoja(
    ator: { companyId: string; userId: string },
    venda: {
      readonly branchId: string;
      readonly customerId: string;
      readonly warehouseId: string;
      readonly freight: string;
      readonly discount: string;
      readonly notes: string | null;
      readonly items: readonly ItemParaVenda[];
    },
  ): Promise<VendaCriada>;

  /**
   * Quanto de cada produto esta RESERVADO por pedidos de venda, em lote.
   *
   * Vem de Vendas porque e la que a pergunta tem resposta, e a loja NAO
   * recalcula: reimplementar a conta aqui daria dois numeros para a mesma
   * pergunta, e eles divergiriam no dia em que Vendas ganhasse um estado novo
   * que reserva.
   */
  reservados(
    companyId: string,
    productIds: readonly string[],
  ): Promise<ReadonlyMap<string, string>>;
}

// ---------------------------------------------------------------------------
// A porta de SAIDA: o canal externo
// ---------------------------------------------------------------------------

/**
 * O que a loja pede a um marketplace, e o que ele responde.
 *
 * Esta e a unica porta deste modulo que aponta para FORA do sistema, e por isso
 * ela segue a mesma disciplina do sidecar fiscal: **ausencia de resposta nao e
 * falha**. Tempo esgotado, 502 do proxy, JSON ilegivel - do outro lado o
 * anuncio PODE ter sido criado, e o estoque PODE ter sido atualizado.
 *
 * Ler o silencio como falha e o que faz a loja criar o anuncio duas vezes: dois
 * anuncios do mesmo produto competindo entre si, com o marketplace punindo a
 * conta por duplicidade. A unica saida e consultar antes de agir de novo.
 *
 * O contrato esta fechado; o adaptador de cada praca vem depois, um por vez.
 * Trocar de marketplace e trocar de adaptador, e nada mais.
 */
export type ResultadoDoCanal<T> =
  | { readonly tipo: "ok"; readonly dados: T }
  /** O canal respondeu, e disse nao. Isto e resposta, e nao falha de rede. */
  | { readonly tipo: "recusado"; readonly codigo: string; readonly motivo: string }
  /**
   * Nao houve resposta. NAO tente de novo sem consultar: pode ter dado certo.
   */
  | { readonly tipo: "indeterminado"; readonly motivo: string };

export interface AnuncioNoCanal {
  readonly externalListingId: string;
  readonly url: string | null;
}

export interface PedidoDoCanal {
  readonly externalId: string;
  readonly externalNumber: string | null;
  readonly placedAt: Date;
  readonly customerName: string;
  readonly customerDocument: string | null;
  readonly customerEmail: string | null;
  readonly customerPhone: string | null;
  readonly shippingAddress: string | null;
  readonly shippingCity: string | null;
  readonly shippingState: string | null;
  readonly shippingZip: string | null;
  readonly freight: string;
  readonly discount: string;
  /** O total que o canal afirma. Recalculamos e comparamos. */
  readonly total: string | null;
  readonly items: readonly {
    /** O anuncio do canal. A loja o traduz para o produto daqui. */
    readonly externalListingId: string;
    readonly quantity: string;
    readonly unitPrice: string;
    readonly discount: string;
  }[];
}

export interface CanalDeVenda {
  /** Cria ou atualiza o anuncio de um produto na praca. */
  publicar(
    canal: { readonly id: string; readonly credentialRef: string | null },
    anuncio: {
      readonly externalListingId: string | null;
      readonly sku: string;
      readonly titulo: string;
      readonly descricao: string | null;
      readonly preco: string;
      readonly disponivel: string;
    },
  ): Promise<ResultadoDoCanal<AnuncioNoCanal>>;

  /**
   * Atualiza SO a quantidade disponivel.
   *
   * Separado de `publicar` de proposito: a quantidade muda a cada venda, e o
   * resto do anuncio quase nunca. Reenviar titulo, descricao e preco a cada
   * baixa de estoque poria a loja no limite de requisicoes da praca por um dado
   * que nao mudou - e em algumas delas, republicar reinicia a posicao do
   * anuncio na busca.
   */
  sincronizarEstoque(
    canal: { readonly id: string; readonly credentialRef: string | null },
    externalListingId: string,
    disponivel: string,
  ): Promise<ResultadoDoCanal<void>>;

  /** Tira o anuncio do ar sem apagar o historico dele na praca. */
  despublicar(
    canal: { readonly id: string; readonly credentialRef: string | null },
    externalListingId: string,
  ): Promise<ResultadoDoCanal<void>>;

  /**
   * Os pedidos novos desde um instante.
   *
   * Existe alem do webhook, e nao no lugar dele: webhook se perde - a praca
   * tenta tres vezes e desiste, o servidor estava reiniciando. Sem uma busca
   * ativa, um pedido perdido fica perdido para sempre, e o cliente cobra o
   * envio de algo que a loja nao sabe que vendeu. A idempotencia no banco e o
   * que torna os dois caminhos seguros ao mesmo tempo.
   */
  pedidosDesde(
    canal: { readonly id: string; readonly credentialRef: string | null },
    desde: Date,
  ): Promise<ResultadoDoCanal<readonly PedidoDoCanal[]>>;
}

// ---------------------------------------------------------------------------
// Os tokens
// ---------------------------------------------------------------------------
//
// Symbol, e nao string: duas portas com o mesmo nome em modulos diferentes
// colidiriam no container do NestJS, e a segunda substituiria a primeira em
// silencio - a loja passaria a receber o catalogo de outro modulo.
export const CATALOGO_DA_LOJA = Symbol("CATALOGO_DA_LOJA");
export const ESTOQUE_DA_LOJA = Symbol("ESTOQUE_DA_LOJA");
export const VENDAS_DA_LOJA = Symbol("VENDAS_DA_LOJA");
export const CANAL_DE_VENDA = Symbol("CANAL_DE_VENDA");
