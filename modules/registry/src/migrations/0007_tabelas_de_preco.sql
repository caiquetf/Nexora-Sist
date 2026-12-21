-- Tabelas de preco.
--
-- A paroquia que compra cem tercos para a primeira comunhao, a revenda que leva
-- imagens para outra cidade: o mesmo produto, outro preco, sempre para os mesmos
-- clientes. Sem tabela, quem atende digita o preco na mao a cada pedido - e o
-- preco "de paroquia" passa a ser o que cada vendedor lembra.
--
-- Uma tabela tem um AJUSTE sobre o preco de venda (-10% para revenda) e,
-- quando precisa, preco FIXO por produto, que vence o ajuste. O cliente aponta
-- para no maximo uma tabela; sem tabela, vale o preco de venda do produto.
CREATE TABLE "registry_price_tables" (
  "id"                 uuid PRIMARY KEY NOT NULL,
  "company_id"         uuid NOT NULL REFERENCES "companies"("id"),
  "name"               text NOT NULL,
  -- Percentual sobre o preco de venda: -10 e dez por cento abaixo. Maior que
  -- -100: uma tabela de -100% daria tudo de graca, e e erro de digitacao, e
  -- nao politica comercial.
  "adjustment_percent" numeric(9,4) NOT NULL DEFAULT 0,
  "is_active"          boolean NOT NULL DEFAULT true,
  "notes"              text,
  "created_at"         timestamptz NOT NULL DEFAULT now(),
  "updated_at"         timestamptz NOT NULL DEFAULT now(),
  "created_by"         uuid,
  "updated_by"         uuid,

  CONSTRAINT "uq_registry_price_table_por_empresa" UNIQUE ("company_id", "id"),
  CONSTRAINT "registry_price_tables_name_check" CHECK (length(btrim("name")) > 0),
  CONSTRAINT "registry_price_tables_ajuste_check"
    CHECK ("adjustment_percent" > -100 AND "adjustment_percent" <= 1000)
);
--> statement-breakpoint

-- Preco fixo de um produto numa tabela: "terco de cristal, para paroquia,
-- R$ 12,00", que nao e nenhum percentual redondo do preco de balcao.
CREATE TABLE "registry_price_table_items" (
  "company_id"   uuid NOT NULL REFERENCES "companies"("id"),
  "table_id"     uuid NOT NULL,
  "product_id"   uuid NOT NULL,
  "price"        numeric(18,6) NOT NULL,
  "created_at"   timestamptz NOT NULL DEFAULT now(),
  "updated_at"   timestamptz NOT NULL DEFAULT now(),
  "created_by"   uuid,
  "updated_by"   uuid,

  PRIMARY KEY ("table_id", "product_id"),
  -- Chaves compostas: a tabela e o produto precisam ser da MESMA empresa
  -- (CLAUDE.md, defeito 1).
  CONSTRAINT "fk_registry_price_table_item_table"
    FOREIGN KEY ("company_id", "table_id")
    REFERENCES "registry_price_tables" ("company_id", "id") ON DELETE CASCADE,
  CONSTRAINT "fk_registry_price_table_item_product"
    FOREIGN KEY ("company_id", "product_id")
    REFERENCES "registry_products" ("company_id", "id") ON DELETE CASCADE,
  CONSTRAINT "registry_price_table_items_price_check" CHECK ("price" >= 0)
);
--> statement-breakpoint

-- O cliente e a tabela dele. Sem ON DELETE: uma tabela em uso nao some de
-- baixo do cliente - desativa-se, e o cliente volta ao preco de venda.
ALTER TABLE "registry_partners" ADD COLUMN "price_table_id" uuid;
--> statement-breakpoint
ALTER TABLE "registry_partners"
  ADD CONSTRAINT "fk_registry_partner_price_table"
    FOREIGN KEY ("company_id", "price_table_id")
    REFERENCES "registry_price_tables" ("company_id", "id");
--> statement-breakpoint

ALTER TABLE "registry_price_tables" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "registry_price_tables" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "registry_price_tables"
  USING (company_id = nexora_current_company())
  WITH CHECK (company_id = nexora_current_company());
--> statement-breakpoint
ALTER TABLE "registry_price_table_items" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "registry_price_table_items" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "registry_price_table_items"
  USING (company_id = nexora_current_company())
  WITH CHECK (company_id = nexora_current_company());
--> statement-breakpoint

CREATE TRIGGER touch_updated BEFORE UPDATE ON "registry_price_tables"
  FOR EACH ROW EXECUTE FUNCTION nexora_touch_updated();
--> statement-breakpoint
CREATE TRIGGER touch_updated BEFORE UPDATE ON "registry_price_table_items"
  FOR EACH ROW EXECUTE FUNCTION nexora_touch_updated();
--> statement-breakpoint

CREATE UNIQUE INDEX "uq_registry_price_table_nome"
  ON "registry_price_tables" ("company_id", lower("name"));
--> statement-breakpoint
CREATE INDEX "ix_registry_partner_price_table"
  ON "registry_partners" ("company_id", "price_table_id")
  WHERE "price_table_id" IS NOT NULL;
