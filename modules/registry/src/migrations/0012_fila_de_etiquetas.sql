-- Fila de etiquetas, como a tela de impressao do sistema anterior da loja.
--
-- Quem cadastra ou da entrada numa nota manda o produto para a fila; quem
-- imprime abre a fila depois - outro dia, outro computador - e imprime tudo
-- numa folha so. Por isso no banco, e nao no navegador: uma fila guardada no
-- notebook nao aparece no celular de quem conferiu a mercadoria.
--
-- Da EMPRESA, e nao de cada pessoa: na loja, quem lanca a nota nao e
-- necessariamente quem imprime, e a fila e uma so, como era no papel.
CREATE TABLE "registry_label_queue" (
  "id"          uuid PRIMARY KEY NOT NULL,
  "company_id"  uuid NOT NULL REFERENCES "companies"("id"),
  "product_id"  uuid NOT NULL,
  "quantity"    integer NOT NULL,
  -- produto: nome, preco, codigo de barras. roupa: o mesmo, com o tamanho.
  "model"       varchar(10) NOT NULL DEFAULT 'produto',
  "created_at"  timestamptz NOT NULL DEFAULT now(),
  "updated_at"  timestamptz NOT NULL DEFAULT now(),
  "created_by"  uuid,
  "updated_by"  uuid,

  -- Chave composta: o produto precisa ser da MESMA empresa (CLAUDE.md, defeito
  -- 1). Produto removido sai da fila junto: etiqueta de produto que nao existe
  -- e preco que o caixa nao acha.
  CONSTRAINT "fk_registry_label_queue_product"
    FOREIGN KEY ("company_id", "product_id")
    REFERENCES "registry_products" ("company_id", "id") ON DELETE CASCADE,
  -- Mil etiquetas de um produto sao dezessete folhas: e engano de digitacao.
  CONSTRAINT "registry_label_queue_quantity_check" CHECK ("quantity" BETWEEN 1 AND 999),
  CONSTRAINT "registry_label_queue_model_check" CHECK ("model" IN ('produto', 'roupa')),
  -- O mesmo produto no mesmo modelo e uma linha so: mandar de novo soma.
  CONSTRAINT "uq_registry_label_queue_item" UNIQUE ("company_id", "product_id", "model")
);
--> statement-breakpoint

ALTER TABLE "registry_label_queue" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "registry_label_queue" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "registry_label_queue"
  USING (company_id = nexora_current_company())
  WITH CHECK (company_id = nexora_current_company());
--> statement-breakpoint

CREATE TRIGGER touch_updated BEFORE UPDATE ON "registry_label_queue"
  FOR EACH ROW EXECUTE FUNCTION nexora_touch_updated();
