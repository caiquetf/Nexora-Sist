-- Vendas: orcamento, pedido e venda.
--
-- UM documento, com STATUS - e nao tres tabelas. Orcamento, pedido e venda sao
-- o mesmo papel em momentos diferentes da conversa com o cliente, e separa-los
-- obrigaria a copiar itens de uma tabela para outra a cada avanco: e na copia
-- que os dados divergem, que o preco muda sozinho e que alguem descobre, meses
-- depois, que o pedido nao bate com o orcamento aprovado.
--
-- O que muda com o status e o EFEITO: orcamento nao reserva nada, pedido
-- reserva estoque, venda baixa. As transicoes ficam registradas em
-- `sales_order_events`, porque "quem cancelou este pedido, e quando" e uma
-- pergunta que aparece sempre.
CREATE TABLE "sales_orders" (
  "id"           uuid PRIMARY KEY NOT NULL,
  "company_id"   uuid NOT NULL REFERENCES "companies"("id"),
  "branch_id"    uuid NOT NULL REFERENCES "branches"("id"),

  -- Duas numeracoes, e nao uma.
  --
  -- O orcamento recebe numero ao nascer; o numero de PEDIDO so e emitido quando
  -- ele vira pedido. Uma numeracao so faria todo orcamento abandonado queimar
  -- um numero da serie de pedidos - e numeracao com lacuna, num documento que
  -- amanha vira nota, e assunto com o fisco.
  "quote_number"  text,
  "order_number"  text,

  "customer_id"  uuid NOT NULL,
  -- Quem vendeu. Usuario do sistema: a comissao e dele, e o historico tambem.
  "salesperson_id" uuid,

  -- `quote`, `confirmed`, `fulfilled`, `cancelled`, `returned`.
  "status"       varchar(12) NOT NULL DEFAULT 'quote',

  -- De onde a mercadoria sai. Escolhido no documento, e nao na baixa: quem
  -- vende precisa saber de qual deposito esta tirando ANTES de prometer prazo.
  "warehouse_id" uuid,

  -- Dinheiro em NUMERIC, sempre. `number` em JavaScript e ponto flutuante
  -- binario, e num ERP essa diferenca vira centavo que ninguem explica.
  "items_total"  numeric(18,6) NOT NULL DEFAULT 0,
  "discount"     numeric(18,6) NOT NULL DEFAULT 0,
  "addition"     numeric(18,6) NOT NULL DEFAULT 0,
  "freight"      numeric(18,6) NOT NULL DEFAULT 0,
  "total"        numeric(18,6) NOT NULL DEFAULT 0,

  -- Percentual e valor da comissao, congelados no fechamento: mudar a regra de
  -- comissao amanha nao pode reescrever o que ja foi pago.
  "commission_rate"  numeric(18,6),
  "commission_value" numeric(18,6),

  "notes"        text,
  "issued_at"    timestamptz NOT NULL DEFAULT now(),
  "confirmed_at" timestamptz,
  "fulfilled_at" timestamptz,
  "closed_at"    timestamptz,
  "created_at"   timestamptz NOT NULL DEFAULT now(),
  "updated_at"   timestamptz NOT NULL DEFAULT now(),
  "created_by"   uuid,
  "updated_by"   uuid,

  CONSTRAINT "sales_orders_status_check"
    CHECK ("status" IN ('quote', 'confirmed', 'fulfilled', 'cancelled', 'returned')),
  CONSTRAINT "sales_orders_valores_check"
    CHECK ("discount" >= 0 AND "addition" >= 0 AND "freight" >= 0),

  -- O cliente vem do modulo Cadastros, e a chave e COMPOSTA com o
  -- `company_id`: a chave comum garantiria que ele existe, nao que e da mesma
  -- empresa - e uma venda da Acme apontando para o cliente da Globex passa pela
  -- Row Level Security, porque a linha esta no escopo certo.
  CONSTRAINT "sales_orders_cliente_fk"
    FOREIGN KEY ("company_id", "customer_id")
    REFERENCES "registry_partners" ("company_id", "id"),
  CONSTRAINT "sales_orders_deposito_fk"
    FOREIGN KEY ("company_id", "warehouse_id")
    REFERENCES "inventory_warehouses" ("company_id", "id"),

  -- Chave por empresa, para o proximo modulo que referenciar uma venda -
  -- Financeiro e Fiscal sao os proximos, e os dois vao.
  CONSTRAINT "uq_sales_order_por_empresa" UNIQUE ("company_id", "id")
);
--> statement-breakpoint

CREATE UNIQUE INDEX "uq_sales_order_numero"
  ON "sales_orders" ("company_id", "order_number")
  WHERE "order_number" IS NOT NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX "uq_sales_quote_numero"
  ON "sales_orders" ("company_id", "quote_number")
  WHERE "quote_number" IS NOT NULL;
--> statement-breakpoint

-- As duas consultas da tela: "as vendas deste cliente" e "o que esta em aberto".
CREATE INDEX "ix_sales_orders_cliente"
  ON "sales_orders" ("company_id", "customer_id", "issued_at" DESC);
--> statement-breakpoint
CREATE INDEX "ix_sales_orders_status"
  ON "sales_orders" ("company_id", "status", "issued_at" DESC);
--> statement-breakpoint

-- O item guarda o PRECO DO MOMENTO, e a descricao tambem.
--
-- Ler o preco do cadastro na hora de imprimir faria o documento mudar sozinho
-- quando a tabela de precos fosse reajustada - e o cliente que aprovou um
-- orcamento de R$ 100 receberia uma nota de R$ 120 sem que ninguem tivesse
-- alterado o pedido.
CREATE TABLE "sales_order_items" (
  "id"           uuid PRIMARY KEY NOT NULL,
  "company_id"   uuid NOT NULL REFERENCES "companies"("id"),
  "order_id"     uuid NOT NULL,
  "product_id"   uuid NOT NULL,
  "description"  text NOT NULL,
  "unit_code"    varchar(6) NOT NULL DEFAULT 'UN',
  "quantity"     numeric(18,6) NOT NULL,
  "unit_price"   numeric(18,6) NOT NULL,
  "discount"     numeric(18,6) NOT NULL DEFAULT 0,
  "total"        numeric(18,6) NOT NULL,
  "created_at"   timestamptz NOT NULL DEFAULT now(),
  "updated_at"   timestamptz NOT NULL DEFAULT now(),
  "created_by"   uuid,
  "updated_by"   uuid,

  CONSTRAINT "sales_order_items_quantity_check" CHECK ("quantity" > 0),
  CONSTRAINT "sales_order_items_preco_check"
    CHECK ("unit_price" >= 0 AND "discount" >= 0),
  CONSTRAINT "sales_order_items_pedido_fk"
    FOREIGN KEY ("company_id", "order_id")
    REFERENCES "sales_orders" ("company_id", "id") ON DELETE CASCADE,
  CONSTRAINT "sales_order_items_produto_fk"
    FOREIGN KEY ("company_id", "product_id")
    REFERENCES "registry_products" ("company_id", "id")
);
--> statement-breakpoint

CREATE INDEX "ix_sales_order_items_pedido"
  ON "sales_order_items" ("company_id", "order_id");
--> statement-breakpoint

-- As transicoes de status, uma linha por mudanca.
--
-- A trilha de auditoria do kernel ja registra quem fez o que; esta tabela
-- existe para a TELA: "quem cancelou este pedido, quando, e por que" e uma
-- pergunta do dia a dia, e responde-la varrendo a auditoria da empresa inteira
-- e caro e ninguem faz.
CREATE TABLE "sales_order_events" (
  "id"           uuid PRIMARY KEY NOT NULL,
  "company_id"   uuid NOT NULL REFERENCES "companies"("id"),
  "order_id"     uuid NOT NULL,
  "from_status"  varchar(12),
  "to_status"    varchar(12) NOT NULL,
  "reason"       text,
  "occurred_at"  timestamptz NOT NULL DEFAULT now(),
  "created_by"   uuid,

  CONSTRAINT "sales_order_events_pedido_fk"
    FOREIGN KEY ("company_id", "order_id")
    REFERENCES "sales_orders" ("company_id", "id") ON DELETE CASCADE
);
--> statement-breakpoint

CREATE INDEX "ix_sales_order_events_pedido"
  ON "sales_order_events" ("company_id", "order_id", "occurred_at");
--> statement-breakpoint

ALTER TABLE "sales_orders" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "sales_orders" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "sales_orders"
  USING (company_id = nexora_current_company())
  WITH CHECK (company_id = nexora_current_company());
--> statement-breakpoint

ALTER TABLE "sales_order_items" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "sales_order_items" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "sales_order_items"
  USING (company_id = nexora_current_company())
  WITH CHECK (company_id = nexora_current_company());
--> statement-breakpoint

ALTER TABLE "sales_order_events" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "sales_order_events" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "sales_order_events"
  USING (company_id = nexora_current_company())
  WITH CHECK (company_id = nexora_current_company());
--> statement-breakpoint

CREATE TRIGGER touch_updated BEFORE UPDATE ON "sales_orders"
  FOR EACH ROW EXECUTE FUNCTION nexora_touch_updated();
--> statement-breakpoint
CREATE TRIGGER touch_updated BEFORE UPDATE ON "sales_order_items"
  FOR EACH ROW EXECUTE FUNCTION nexora_touch_updated();
