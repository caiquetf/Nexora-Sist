-- ---------------------------------------------------------------------------
-- Vendas em espera
-- ---------------------------------------------------------------------------
--
-- O cliente chega ao caixa, passa metade das compras e lembra que esqueceu a
-- vela do outro lado da loja - com mais cinco na fila. Sem isto, o operador
-- cancela o cupom e redigita tudo quando ele volta.
--
-- A venda em espera NAO e venda: nao baixa estoque, nao reserva, nao numera e
-- nao entra na conferencia. E so a lista do que estava na tela - os CODIGOS
-- bipados e as quantidades -, e preco nenhum: ao retomar, o caixa resolve cada
-- codigo de novo no catalogo, como numa bipada. Um preco guardado aqui seria
-- um preco que ninguem aprovou quando o cadastro mudasse no meio do dia.
--
-- Fica por TERMINAL, e nao por turno: quem revesa o caixa fecha o turno e abre
-- outro, e a venda do cliente que foi buscar a vela nao pode sumir com isso.
--
-- `customer_name` e foto do que a tela mostrava, so para a lista: o cliente que
-- vale e o `customer_id`, conferido de novo quando a venda for registrada. Nao
-- ha FK para o cadastro de parceiros porque ele e de outro modulo
-- (MODULE_SYSTEM.md §6).
--
-- Retomar APAGA a linha. E rascunho de tela, e nao documento: guardar historico
-- de rascunho so encheria a lista do caixa de vendas que ja foram feitas.
CREATE TABLE "pos_held_sales" (
  "id"            uuid PRIMARY KEY NOT NULL,
  "company_id"    uuid NOT NULL REFERENCES "companies"("id"),
  "terminal_id"   uuid NOT NULL,
  "label"         text,
  "customer_id"   uuid,
  "customer_name" text,
  -- [{ "codigo": "7891234567890", "quantity": "2" }, ...]
  "items"         jsonb NOT NULL,
  "created_at"    timestamptz NOT NULL DEFAULT now(),
  "updated_at"    timestamptz NOT NULL DEFAULT now(),
  "created_by"    uuid,
  "updated_by"    uuid,

  CONSTRAINT "pos_held_sales_items_check"
    CHECK (jsonb_typeof("items") = 'array' AND jsonb_array_length("items") BETWEEN 1 AND 500),
  CONSTRAINT "pos_held_sales_terminal_fk"
    FOREIGN KEY ("company_id", "terminal_id")
    REFERENCES "pos_terminals" ("company_id", "id")
);
--> statement-breakpoint

CREATE INDEX "ix_pos_held_sales_terminal"
  ON "pos_held_sales" ("company_id", "terminal_id", "created_at");
--> statement-breakpoint

ALTER TABLE "pos_held_sales" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "pos_held_sales" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "pos_held_sales"
  USING (company_id = nexora_current_company())
  WITH CHECK (company_id = nexora_current_company());
--> statement-breakpoint

CREATE TRIGGER touch_updated BEFORE UPDATE ON "pos_held_sales"
  FOR EACH ROW EXECUTE FUNCTION nexora_touch_updated();
