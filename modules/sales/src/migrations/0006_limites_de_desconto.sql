-- Limites de desconto.
--
-- Antes: quem tinha `sales.discount.grant` dava qualquer desconto, quem nao
-- tinha nao dava nenhum - e o preco digitado no item nao passava por conferencia
-- nenhuma, entao "sem permissao de desconto" era contornado escrevendo um preco
-- menor. Agora o desconto tem TAMANHO: um limite padrao da loja, um limite por
-- pessoa que o administrador ajusta, e um teto por produto (em Cadastros).

-- A politica da loja: uma linha por empresa. Ausente, vale o padrao abaixo.
CREATE TABLE "sales_discount_policy" (
  "company_id"            uuid PRIMARY KEY NOT NULL REFERENCES "companies"("id"),
  -- Percentual sobre o valor sugerido do documento. 0 e "ninguem da desconto
  -- sem um limite proprio"; o dono nunca fica preso a ele.
  "default_limit_percent" numeric(9,4) NOT NULL DEFAULT 0,
  "created_at"            timestamptz NOT NULL DEFAULT now(),
  "updated_at"            timestamptz NOT NULL DEFAULT now(),
  "created_by"            uuid,
  "updated_by"            uuid,

  CONSTRAINT "sales_discount_policy_limite_check"
    CHECK ("default_limit_percent" >= 0 AND "default_limit_percent" <= 100)
);
--> statement-breakpoint

-- O limite de uma pessoa, quando difere do padrao. `limit_percent` nulo e
-- "sem limite": a pessoa de confianca que o administrador liberou.
CREATE TABLE "sales_discount_user_limits" (
  "company_id"    uuid NOT NULL REFERENCES "companies"("id"),
  "user_id"       uuid NOT NULL,
  "limit_percent" numeric(9,4),
  "created_at"    timestamptz NOT NULL DEFAULT now(),
  "updated_at"    timestamptz NOT NULL DEFAULT now(),
  "created_by"    uuid,
  "updated_by"    uuid,

  PRIMARY KEY ("company_id", "user_id"),
  -- Pelo VINCULO, e nao so pelo usuario: um limite para quem nao e desta
  -- empresa seria uma porta para o dia em que a pessoa entrar nela - com um
  -- limite que ninguem desta empresa deu (CLAUDE.md, defeito 1).
  CONSTRAINT "fk_sales_discount_user_limit_vinculo"
    FOREIGN KEY ("user_id", "company_id")
    REFERENCES "user_company_access" ("user_id", "company_id") ON DELETE CASCADE,
  CONSTRAINT "sales_discount_user_limits_check"
    CHECK ("limit_percent" IS NULL OR ("limit_percent" >= 0 AND "limit_percent" <= 100))
);
--> statement-breakpoint

ALTER TABLE "sales_discount_policy" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "sales_discount_policy" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "sales_discount_policy"
  USING (company_id = nexora_current_company())
  WITH CHECK (company_id = nexora_current_company());
--> statement-breakpoint
ALTER TABLE "sales_discount_user_limits" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "sales_discount_user_limits" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "sales_discount_user_limits"
  USING (company_id = nexora_current_company())
  WITH CHECK (company_id = nexora_current_company());
--> statement-breakpoint

CREATE TRIGGER touch_updated BEFORE UPDATE ON "sales_discount_policy"
  FOR EACH ROW EXECUTE FUNCTION nexora_touch_updated();
--> statement-breakpoint
CREATE TRIGGER touch_updated BEFORE UPDATE ON "sales_discount_user_limits"
  FOR EACH ROW EXECUTE FUNCTION nexora_touch_updated();
