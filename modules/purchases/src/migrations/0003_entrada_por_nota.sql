-- Entrada por nota: a nota do fornecedor lancada de uma vez, como a loja faz
-- no sistema que usa hoje - fornecedor, numero, itens, e a mercadoria entra.
--
-- Por dentro e o mesmo caminho do pedido e do recebimento (uma compra que nasce
-- e e recebida inteira na mesma operacao), e por isso nao ha tabela de "nota"
-- nova: custo rateado, estoque e passivo continuam saindo de um lugar so.

-- A nota a prazo gera conta a pagar; a que ja foi paga no balcao do fornecedor,
-- nao. Por pedido, e verdadeiro por padrao: o pedido que existia antes desta
-- migration emitia titulo, e continua emitindo.
ALTER TABLE "purchase_orders"
  ADD COLUMN "generate_payable" boolean NOT NULL DEFAULT true;
--> statement-breakpoint

-- A chave de acesso da NF-e (44 digitos). Unica por empresa: importar o mesmo
-- XML duas vezes daria entrada dobrada no estoque - e a segunda entrada e
-- indistinguivel de uma remessa de verdade. O indice e a barreira; a conferencia
-- antes, no servico, so existe para a recusa ser uma frase.
ALTER TABLE "purchase_receipts" ADD COLUMN "invoice_key" varchar(44);
--> statement-breakpoint
ALTER TABLE "purchase_receipts" ADD CONSTRAINT "purchase_receipts_chave_check"
  CHECK ("invoice_key" IS NULL OR "invoice_key" ~ '^[0-9]{44}$');
--> statement-breakpoint
CREATE UNIQUE INDEX "uq_purchase_receipt_chave"
  ON "purchase_receipts" ("company_id", "invoice_key")
  WHERE "invoice_key" IS NOT NULL;
--> statement-breakpoint

-- O codigo do produto NA NOTA DO FORNECEDOR, ligado ao produto da loja.
--
-- A nota traz o codigo do fornecedor, que nao e o da loja, e muitas vezes nem
-- codigo de barras. Ligado uma vez, o XML seguinte do mesmo fornecedor ja chega
-- com o item reconhecido - e o "produto pendente de inclusao" do sistema de
-- hoje deixa de ser trabalho repetido a cada nota.
CREATE TABLE "purchase_supplier_items" (
  "id"            uuid PRIMARY KEY NOT NULL,
  "company_id"    uuid NOT NULL REFERENCES "companies"("id"),
  "supplier_id"   uuid NOT NULL,
  "supplier_code" varchar(60) NOT NULL,
  "product_id"    uuid NOT NULL,
  "created_at"    timestamptz NOT NULL DEFAULT now(),
  "updated_at"    timestamptz NOT NULL DEFAULT now(),
  "created_by"    uuid,
  "updated_by"    uuid,
  CONSTRAINT "purchase_supplier_items_codigo_check" CHECK (length(trim("supplier_code")) > 0),
  -- Chaves compostas: uma FK simples provaria que a linha existe, nao que e da
  -- mesma empresa (CLAUDE.md, defeito 1).
  CONSTRAINT "purchase_supplier_items_fornecedor_fk"
    FOREIGN KEY ("company_id", "supplier_id")
    REFERENCES "registry_partners" ("company_id", "id"),
  CONSTRAINT "purchase_supplier_items_produto_fk"
    FOREIGN KEY ("company_id", "product_id")
    REFERENCES "registry_products" ("company_id", "id"),
  CONSTRAINT "uq_purchase_supplier_item" UNIQUE ("company_id", "supplier_id", "supplier_code")
);
--> statement-breakpoint
ALTER TABLE "purchase_supplier_items" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "purchase_supplier_items" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "purchase_supplier_items"
  USING (company_id = nexora_current_company())
  WITH CHECK (company_id = nexora_current_company());
--> statement-breakpoint
CREATE TRIGGER touch_updated BEFORE UPDATE ON "purchase_supplier_items"
  FOR EACH ROW EXECUTE FUNCTION nexora_touch_updated();
