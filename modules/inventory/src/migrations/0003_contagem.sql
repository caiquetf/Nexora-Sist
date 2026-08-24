-- Inventario: a contagem, e a divergencia que ela revela.
--
-- Contar o estoque e comparar o que o sistema diz com o que existe na
-- prateleira. As duas partes precisam ser guardadas, e nao apenas a diferenca:
-- meses depois, "por que este produto foi ajustado em 12 unidades" so tem
-- resposta se o esperado e o contado estiverem la, lado a lado.
--
-- O ajuste NAO substitui o livro: fechar a contagem GERA movimentos de ajuste,
-- um por divergencia, com a contagem como documento de origem. O saldo continua
-- sendo a soma dos movimentos - o criterio de saida da fase nao abre excecao
-- para o inventario.
CREATE TABLE "inventory_counts" (
  "id"           uuid PRIMARY KEY NOT NULL,
  "company_id"   uuid NOT NULL REFERENCES "companies"("id"),
  "warehouse_id" uuid NOT NULL,
  -- `open` recebe contagem; `closed` gerou os ajustes e nao muda mais;
  -- `cancelled` foi abandonada e NAO gerou ajuste nenhum.
  "status"       varchar(12) NOT NULL DEFAULT 'open',
  "notes"        text,
  "started_at"   timestamptz NOT NULL DEFAULT now(),
  "closed_at"    timestamptz,
  "created_at"   timestamptz NOT NULL DEFAULT now(),
  "updated_at"   timestamptz NOT NULL DEFAULT now(),
  "created_by"   uuid,
  "updated_by"   uuid,
  "closed_by"    uuid,

  CONSTRAINT "inventory_counts_status_check"
    CHECK ("status" IN ('open', 'closed', 'cancelled')),
  CONSTRAINT "inventory_counts_deposito_fk"
    FOREIGN KEY ("company_id", "warehouse_id")
    REFERENCES "inventory_warehouses" ("company_id", "id")
);
--> statement-breakpoint

-- Uma contagem aberta por deposito, no maximo.
--
-- Duas contagens simultaneas do mesmo deposito produziriam ajustes que se
-- cancelam: a primeira a fechar corrige o saldo, e a segunda - que anotou o
-- esperado ANTES - corrige de novo, desfazendo. Ninguem entende o resultado.
CREATE UNIQUE INDEX "uq_inventory_count_aberta"
  ON "inventory_counts" ("company_id", "warehouse_id")
  WHERE "status" = 'open';
--> statement-breakpoint

CREATE TABLE "inventory_count_items" (
  "id"           uuid PRIMARY KEY NOT NULL,
  "company_id"   uuid NOT NULL REFERENCES "companies"("id"),
  "count_id"     uuid NOT NULL REFERENCES "inventory_counts"("id") ON DELETE CASCADE,
  "product_id"   uuid NOT NULL,
  -- O saldo do sistema no instante em que a linha foi anotada. Guardado, e nao
  -- recalculado no fechamento: recalcular faria a divergencia mudar sozinha
  -- entre a contagem e o fechamento, e a pessoa que contou seria contestada por
  -- um numero que ela nunca viu.
  "expected_quantity" numeric(18,6) NOT NULL,
  "counted_quantity"  numeric(18,6) NOT NULL,
  "notes"        text,
  "created_at"   timestamptz NOT NULL DEFAULT now(),
  "updated_at"   timestamptz NOT NULL DEFAULT now(),
  "created_by"   uuid,
  "updated_by"   uuid,

  CONSTRAINT "inventory_count_items_contado_check" CHECK ("counted_quantity" >= 0),
  CONSTRAINT "inventory_count_items_produto_fk"
    FOREIGN KEY ("company_id", "product_id")
    REFERENCES "registry_products" ("company_id", "id")
);
--> statement-breakpoint

-- O mesmo produto uma vez so por contagem: duas linhas divergentes do mesmo
-- item gerariam dois ajustes, e o segundo desfaria parte do primeiro.
CREATE UNIQUE INDEX "uq_inventory_count_item"
  ON "inventory_count_items" ("count_id", "product_id");
--> statement-breakpoint

ALTER TABLE "inventory_counts" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "inventory_counts" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "inventory_counts"
  USING (company_id = nexora_current_company())
  WITH CHECK (company_id = nexora_current_company());
--> statement-breakpoint

ALTER TABLE "inventory_count_items" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "inventory_count_items" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "inventory_count_items"
  USING (company_id = nexora_current_company())
  WITH CHECK (company_id = nexora_current_company());
--> statement-breakpoint

CREATE TRIGGER touch_updated BEFORE UPDATE ON "inventory_counts"
  FOR EACH ROW EXECUTE FUNCTION nexora_touch_updated();
--> statement-breakpoint
CREATE TRIGGER touch_updated BEFORE UPDATE ON "inventory_count_items"
  FOR EACH ROW EXECUTE FUNCTION nexora_touch_updated();
