import { boolean, index, pgTable, text, uniqueIndex, varchar } from "drizzle-orm/pg-core";
import {
  auditColumns,
  branches,
  companies,
  idRef,
  instant,
  money,
  primaryId,
  quantity,
  softDelete,
} from "@nexora/core";

/**
 * O canal de venda: onde a loja vende.
 *
 * A vitrine propria, o Mercado Livre, a Shopee. Cada canal tem preco, anuncio e
 * pedido proprios, e sai de um deposito escolhido - sem ele, cada pedido
 * precisaria escolher de onde a mercadoria sai, e ninguem escolhe deposito para
 * um pedido que chegou de madrugada.
 */
export const channels = pgTable(
  "ecommerce_channels",
  {
    id: primaryId(),
    companyId: idRef("company_id")
      .notNull()
      .references(() => companies.id),
    branchId: idRef("branch_id")
      .notNull()
      .references(() => branches.id),
    /** De qual deposito a mercadoria deste canal sai. */
    warehouseId: idRef("warehouse_id").notNull(),
    code: varchar("code", { length: 30 }).notNull(),
    name: text("name").notNull(),
    /** `storefront` (vitrine propria) ou `marketplace` (praca de terceiro). */
    kind: varchar("kind", { length: 20 }).notNull().default("storefront"),
    /**
     * A chave que a vitrine publica usa para se identificar. Unica na
     * INSTALACAO: e ela que descobre a empresa, entao nao pode depender de
     * saber a empresa antes. Nao e segredo - aparece na URL do catalogo.
     */
    publicKey: varchar("public_key", { length: 64 }),
    /**
     * O NOME da variavel de ambiente que guarda a credencial do marketplace, e
     * nao a credencial. Um token em coluna entra no dump de backup e na tela de
     * quem tem leitura no banco - e ele vende em nome da empresa.
     */
    credentialRef: varchar("credential_ref", { length: 80 }),
    /** Quanto todo anuncio deste canal guarda e nao vende. */
    safetyStock: quantity("safety_stock").notNull(),
    isActive: boolean("is_active").notNull().default(true),
    ...auditColumns,
    ...softDelete,
  },
  (t) => [
    uniqueIndex("uq_ecommerce_channel_codigo").on(t.companyId, t.code),
    uniqueIndex("uq_ecommerce_channel_chave_publica").on(t.publicKey),
  ],
);

/**
 * O anuncio: a decisao de publicar um produto num canal.
 *
 * NAO e uma copia do produto. Titulo e descricao sao sobrescritas opcionais, e
 * o que nao for preenchido vem do cadastro - copiar o produto inteiro faria a
 * vitrine envelhecer sozinha, com o nome mudando no cadastro e continuando
 * antigo na internet, calado.
 */
export const publications = pgTable(
  "ecommerce_publications",
  {
    id: primaryId(),
    companyId: idRef("company_id")
      .notNull()
      .references(() => companies.id),
    channelId: idRef("channel_id").notNull(),
    productId: idRef("product_id").notNull(),

    title: text("title"),
    description: text("description"),
    /** Nulo cai para o preco de tabela do cadastro. */
    price: money("price"),
    /** Nula cai para a reserva do canal. */
    safetyStock: quantity("safety_stock"),

    isPublished: boolean("is_published").notNull().default(false),
    publishedAt: instant("published_at"),
    /** O id que o marketplace deu a este anuncio. */
    externalListingId: varchar("external_listing_id", { length: 80 }),
    ...auditColumns,
  },
  (t) => [
    // Um produto tem UM anuncio por canal: dois dariam dois precos para a mesma
    // coisa, e a vitrine mostraria um deles conforme a ordem fisica das linhas.
    uniqueIndex("uq_ecommerce_publication_produto").on(t.companyId, t.channelId, t.productId),
    index("ix_ecommerce_publications_vitrine").on(t.companyId, t.channelId, t.isPublished),
  ],
);

/**
 * O pedido que chega de fora.
 *
 * Todo outro documento deste sistema nasce de alguem autenticado que respondera
 * por ele. Este nasce de um desconhecido na internet, ou de um marketplace que
 * reentrega o mesmo aviso tres vezes. Por isso tem tabela propria e um estado a
 * mais no comeco - `recebido` e onde ele pode ser examinado antes de virar
 * venda, baixar estoque e gerar titulo.
 */
export const orders = pgTable(
  "ecommerce_orders",
  {
    id: primaryId(),
    companyId: idRef("company_id")
      .notNull()
      .references(() => companies.id),
    channelId: idRef("channel_id").notNull(),
    branchId: idRef("branch_id")
      .notNull()
      .references(() => branches.id),

    /** O identificador do pedido NO CANAL. E a chave da idempotencia. */
    externalId: varchar("external_id", { length: 120 }).notNull(),
    /** O numero que o cliente ve no e-mail do marketplace. So para a tela. */
    externalNumber: varchar("external_number", { length: 60 }),

    status: varchar("status", { length: 12 }).notNull().default("recebido"),

    /**
     * Quem comprou, como o canal informou. NAO e o cadastro de parceiro: quem
     * compra uma vez no site nao vira cliente do ERP automaticamente.
     */
    customerName: text("customer_name").notNull(),
    customerDocument: varchar("customer_document", { length: 20 }),
    customerEmail: varchar("customer_email", { length: 160 }),
    customerPhone: varchar("customer_phone", { length: 30 }),

    shippingAddress: text("shipping_address"),
    shippingCity: varchar("shipping_city", { length: 120 }),
    shippingState: varchar("shipping_state", { length: 2 }),
    shippingZip: varchar("shipping_zip", { length: 9 }),

    itemsTotal: money("items_total").notNull(),
    freight: money("freight").notNull(),
    discount: money("discount").notNull(),
    total: money("total").notNull(),

    /** O total que o CANAL afirmou. Recalculamos e comparamos. */
    channelTotal: money("channel_total"),
    divergent: boolean("divergent").notNull().default(false),

    /** Preenchido no aceite. A venda passa a mandar dali em diante. */
    saleId: idRef("sale_id"),
    acceptedAt: instant("accepted_at"),
    /**
     * Alguem esta ACEITANDO este pedido agora (migration 0002).
     *
     * Marca de concorrencia, e nao estado de negocio: vive o tempo da chamada a
     * porta de Vendas e e apagada no fim, com sucesso ou com erro.
     */
    acceptingAt: instant("accepting_at"),

    refusalReason: varchar("refusal_reason", { length: 30 }),
    refusalNote: text("refusal_note"),

    placedAt: instant("placed_at").notNull(),
    notes: text("notes"),
    ...auditColumns,
  },
  (t) => [
    // A IDEMPOTENCIA, no banco. "Consulta se existe, se nao existir insere" sao
    // duas transacoes com uma janela no meio, e duas entregas simultaneas
    // passam por ela juntas.
    uniqueIndex("uq_ecommerce_order_externo").on(t.companyId, t.channelId, t.externalId),
    index("ix_ecommerce_orders_fila").on(t.companyId, t.status, t.placedAt),
  ],
);

/** Os itens, com o preco congelado do momento da compra. */
export const orderItems = pgTable(
  "ecommerce_order_items",
  {
    id: primaryId(),
    companyId: idRef("company_id")
      .notNull()
      .references(() => companies.id),
    orderId: idRef("order_id").notNull(),
    productId: idRef("product_id").notNull(),

    description: text("description").notNull(),
    unitCode: varchar("unit_code", { length: 6 }).notNull().default("UN"),
    quantity: quantity("quantity").notNull(),
    unitPrice: money("unit_price").notNull(),
    discount: money("discount").notNull(),
    total: money("total").notNull(),
    ...auditColumns,
  },
  (t) => [
    index("ix_ecommerce_order_items_pedido").on(t.companyId, t.orderId),
    // Para o calculo do pendente: quanto de CADA produto esta preso em pedido
    // ainda nao aceito. Sem ele, a consulta varre todos os itens da empresa a
    // cada consulta de vitrine.
    index("ix_ecommerce_order_items_produto").on(t.companyId, t.productId),
  ],
);
