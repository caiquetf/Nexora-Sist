-- ---------------------------------------------------------------------------
-- Troca no caixa e conta do cliente (credito na loja e crediario)
-- ---------------------------------------------------------------------------
--
-- Tres formas de pagamento novas, e as tres NAO passam pela gaveta:
--
--   - `exchange`: o credito de uma troca feita agora, aplicado na venda do que
--     o cliente leva no lugar;
--   - `store_credit`: o credito na loja que sobrou de uma troca anterior;
--   - `account`: o crediario ("conta corrente", a caderneta): o cliente leva e
--     paga depois.
--
-- Os dois ultimos mexem na CONTA DO CLIENTE: um saldo so, positivo quando a
-- loja deve ao cliente (credito de troca) e negativo quando o cliente deve a
-- loja (crediario). Um saldo so, e nao duas contas, porque e assim que a loja
-- ve: quem tem R$ 10 de credito e compra R$ 30 no crediario deve R$ 20.
ALTER TABLE "pos_payments" DROP CONSTRAINT "pos_payments_method_check";
--> statement-breakpoint
ALTER TABLE "pos_payments" ADD CONSTRAINT "pos_payments_method_check"
  CHECK ("method" IN ('cash', 'debit', 'credit', 'pix', 'voucher', 'other',
                      'exchange', 'store_credit', 'account'));
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- A conta do cliente
-- ---------------------------------------------------------------------------
--
-- `credit_limit` e configuracao: ate quanto o cliente pode ficar devendo. Zero
-- (o padrao) e "sem crediario": a loja libera um a um, os dois ou tres clientes
-- de confianca, e nao todo cadastro.
--
-- `balance` e valor DERIVADO dos lancamentos, e quem o mantem e o gatilho,
-- recalculando do zero (CLAUDE.md, defeito 4). A aplicacao pode ate escrever na
-- coluna: o gatilho de antes da escrita joga o valor fora e grava a soma.
CREATE TABLE "pos_customer_accounts" (
  "company_id"   uuid NOT NULL REFERENCES "companies"("id"),
  "customer_id"  uuid NOT NULL,
  "credit_limit" numeric(18,6) NOT NULL DEFAULT 0,
  "balance"      numeric(18,6) NOT NULL DEFAULT 0,
  "created_at"   timestamptz NOT NULL DEFAULT now(),
  "updated_at"   timestamptz NOT NULL DEFAULT now(),
  "created_by"   uuid,
  "updated_by"   uuid,

  PRIMARY KEY ("company_id", "customer_id"),
  CONSTRAINT "pos_customer_accounts_limit_check" CHECK ("credit_limit" >= 0),
  CONSTRAINT "pos_customer_accounts_cliente_fk"
    FOREIGN KEY ("company_id", "customer_id")
    REFERENCES "registry_partners" ("company_id", "id")
);
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- A troca
-- ---------------------------------------------------------------------------
--
-- O que voltou e quanto isso vale. O que o cliente LEVA no lugar nao fica
-- aqui: e uma venda comum (`sale_id`), com o credito aplicado como pagamento
-- `exchange` - assim o estoque, o titulo e o monitor do caixa enxergam a
-- mercadoria que saiu pelo mesmo caminho de qualquer venda.
--
-- `applied_total` e o que o credito pagou da venda; `surplus_total` e o que
-- sobrou e virou credito na loja. Sobra sem cliente seria credito de ninguem,
-- e o banco recusa.
CREATE TABLE "pos_exchanges" (
  "id"            uuid PRIMARY KEY NOT NULL,
  "company_id"    uuid NOT NULL REFERENCES "companies"("id"),
  "session_id"    uuid NOT NULL,
  "customer_id"   uuid,
  "sale_id"       uuid,
  "credit_total"  numeric(18,6) NOT NULL,
  "applied_total" numeric(18,6) NOT NULL DEFAULT 0,
  "surplus_total" numeric(18,6) NOT NULL DEFAULT 0,
  "notes"         text,
  "occurred_at"   timestamptz NOT NULL DEFAULT now(),
  "created_at"    timestamptz NOT NULL DEFAULT now(),
  "created_by"    uuid,

  CONSTRAINT "uq_pos_exchange_por_empresa" UNIQUE ("company_id", "id"),
  CONSTRAINT "pos_exchanges_valores_check" CHECK (
    "credit_total" > 0 AND "applied_total" >= 0 AND "surplus_total" >= 0
    AND "applied_total" + "surplus_total" = "credit_total"
  ),
  CONSTRAINT "pos_exchanges_sobra_check" CHECK ("surplus_total" = 0 OR "customer_id" IS NOT NULL),
  -- Credito aplicado so existe com a venda que ele pagou.
  CONSTRAINT "pos_exchanges_aplicado_check" CHECK ("applied_total" = 0 OR "sale_id" IS NOT NULL),
  CONSTRAINT "pos_exchanges_sessao_fk"
    FOREIGN KEY ("company_id", "session_id") REFERENCES "pos_sessions" ("company_id", "id"),
  CONSTRAINT "pos_exchanges_cliente_fk"
    FOREIGN KEY ("company_id", "customer_id") REFERENCES "registry_partners" ("company_id", "id"),
  CONSTRAINT "pos_exchanges_venda_fk"
    FOREIGN KEY ("company_id", "sale_id") REFERENCES "sales_orders" ("company_id", "id")
);
--> statement-breakpoint

CREATE INDEX "ix_pos_exchanges_sessao" ON "pos_exchanges" ("company_id", "session_id", "occurred_at");
--> statement-breakpoint

-- O valor unitario e o que o cliente PAGOU, e o servico nunca aceita acima do
-- preco de agora: devolver por mais do que vale seria o jeito mais facil de
-- tirar dinheiro do caixa. `defective` marca o que voltou com defeito e NAO
-- volta ao estoque vendavel.
CREATE TABLE "pos_exchange_items" (
  "id"          uuid PRIMARY KEY NOT NULL,
  "company_id"  uuid NOT NULL REFERENCES "companies"("id"),
  "exchange_id" uuid NOT NULL,
  "product_id"  uuid NOT NULL,
  "codigo"      text NOT NULL,
  "description" text NOT NULL,
  "unit_code"   text NOT NULL,
  "quantity"    numeric(18,6) NOT NULL,
  "unit_value"  numeric(18,6) NOT NULL,
  "total"       numeric(18,6) NOT NULL,
  "defective"   boolean NOT NULL DEFAULT false,

  CONSTRAINT "pos_exchange_items_valores_check"
    CHECK ("quantity" > 0 AND "unit_value" >= 0 AND "total" >= 0),
  CONSTRAINT "pos_exchange_items_troca_fk"
    FOREIGN KEY ("company_id", "exchange_id") REFERENCES "pos_exchanges" ("company_id", "id"),
  CONSTRAINT "pos_exchange_items_produto_fk"
    FOREIGN KEY ("company_id", "product_id") REFERENCES "registry_products" ("company_id", "id")
);
--> statement-breakpoint

CREATE INDEX "ix_pos_exchange_items_troca" ON "pos_exchange_items" ("company_id", "exchange_id");
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- Os lancamentos da conta
-- ---------------------------------------------------------------------------
--
-- Valor COM SINAL, ao contrario da gaveta e do estoque: aqui o sinal e o fato
-- (credito ou debito na conta), e o CHECK amarra o sinal ao tipo - um credito
-- de troca negativo e recusado, em vez de virar debito calado.
--
--   exchange_credit    (+) a sobra de uma troca
--   receipt            (+) o cliente pagou o crediario no caixa
--   store_credit_used  (-) usou o credito numa compra
--   account_sale       (-) comprou no crediario
--   adjust             (+/-) acerto manual, com motivo: o saldo do caderno de
--                      papel no dia em que a loja passou a usar o sistema
CREATE TABLE "pos_account_entries" (
  "id"          uuid PRIMARY KEY NOT NULL,
  "company_id"  uuid NOT NULL REFERENCES "companies"("id"),
  "customer_id" uuid NOT NULL,
  "kind"        varchar(20) NOT NULL,
  "amount"      numeric(18,6) NOT NULL,
  "method"      varchar(12),
  "session_id"  uuid,
  "sale_id"     uuid,
  "exchange_id" uuid,
  "reason"      text,
  "occurred_at" timestamptz NOT NULL DEFAULT now(),
  "created_at"  timestamptz NOT NULL DEFAULT now(),
  "created_by"  uuid,

  CONSTRAINT "pos_account_entries_kind_check" CHECK ("kind" IN
    ('exchange_credit', 'receipt', 'store_credit_used', 'account_sale', 'adjust')),
  CONSTRAINT "pos_account_entries_sinal_check" CHECK (
    ("kind" IN ('exchange_credit', 'receipt') AND "amount" > 0)
    OR ("kind" IN ('store_credit_used', 'account_sale') AND "amount" < 0)
    OR ("kind" = 'adjust' AND "amount" <> 0)
  ),
  CONSTRAINT "pos_account_entries_recebimento_check" CHECK (
    "kind" <> 'receipt' OR ("method" IN ('cash', 'debit', 'credit', 'pix') AND "session_id" IS NOT NULL)
  ),
  CONSTRAINT "pos_account_entries_ajuste_check" CHECK (
    "kind" <> 'adjust' OR length(btrim(coalesce("reason", ''))) > 0
  ),
  CONSTRAINT "pos_account_entries_venda_check" CHECK (
    "kind" NOT IN ('store_credit_used', 'account_sale') OR "sale_id" IS NOT NULL
  ),
  CONSTRAINT "pos_account_entries_troca_check" CHECK (
    "kind" <> 'exchange_credit' OR "exchange_id" IS NOT NULL
  ),
  -- A conta precisa existir: e nela que o gatilho trava para somar.
  CONSTRAINT "pos_account_entries_conta_fk"
    FOREIGN KEY ("company_id", "customer_id")
    REFERENCES "pos_customer_accounts" ("company_id", "customer_id"),
  CONSTRAINT "pos_account_entries_sessao_fk"
    FOREIGN KEY ("company_id", "session_id") REFERENCES "pos_sessions" ("company_id", "id"),
  CONSTRAINT "pos_account_entries_venda_fk"
    FOREIGN KEY ("company_id", "sale_id") REFERENCES "sales_orders" ("company_id", "id"),
  CONSTRAINT "pos_account_entries_troca_fk"
    FOREIGN KEY ("company_id", "exchange_id") REFERENCES "pos_exchanges" ("company_id", "id")
);
--> statement-breakpoint

CREATE INDEX "ix_pos_account_entries_cliente"
  ON "pos_account_entries" ("company_id", "customer_id", "occurred_at");
--> statement-breakpoint
CREATE INDEX "ix_pos_account_entries_sessao"
  ON "pos_account_entries" ("company_id", "session_id");
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- O saldo: recalculado do zero, sempre
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION nexora_pos_saldo_da_conta() RETURNS trigger AS $$
BEGIN
  NEW.balance := COALESCE((
    SELECT sum(e.amount) FROM pos_account_entries e
     WHERE e.company_id = NEW.company_id AND e.customer_id = NEW.customer_id
  ), 0);
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint

CREATE TRIGGER saldo_da_conta
  BEFORE INSERT OR UPDATE ON "pos_customer_accounts"
  FOR EACH ROW EXECUTE FUNCTION nexora_pos_saldo_da_conta();
--> statement-breakpoint

-- Depois de cada lancamento: TRAVA a conta, soma tudo e confere o limite.
--
-- A trava e o que torna a conferencia verdadeira: dois caixas usando o mesmo
-- credito ao mesmo tempo leriam os dois o saldo de antes e os dois passariam.
-- Com `FOR UPDATE`, o segundo espera o primeiro commitar, e a soma que ele faz
-- em seguida - outro comando, outra fotografia - ja enxerga o lancamento do
-- primeiro.
--
-- As regras: credito na loja nao fica negativo (nao se usa o que nao tem), e o
-- crediario nao passa do limite liberado. O acerto manual nao e conferido: e
-- justamente o caminho para registrar uma divida antiga acima do limite.
CREATE OR REPLACE FUNCTION nexora_pos_conferir_conta() RETURNS trigger AS $$
DECLARE
  limite numeric(18,6);
  saldo  numeric(18,6);
BEGIN
  SELECT a.credit_limit INTO limite
    FROM pos_customer_accounts a
   WHERE a.company_id = NEW.company_id AND a.customer_id = NEW.customer_id
     FOR UPDATE;

  SELECT COALESCE(sum(e.amount), 0) INTO saldo
    FROM pos_account_entries e
   WHERE e.company_id = NEW.company_id AND e.customer_id = NEW.customer_id;

  IF NEW.kind = 'store_credit_used' AND saldo < 0 THEN
    RAISE EXCEPTION 'nexora_conta: credito na loja insuficiente (saldo ficaria em %)', saldo;
  END IF;
  IF NEW.kind = 'account_sale' AND saldo < -limite THEN
    RAISE EXCEPTION 'nexora_conta: limite do crediario ultrapassado (saldo ficaria em %, limite %)',
      saldo, limite;
  END IF;

  -- O gatilho de antes da escrita recalcula; o UPDATE so o dispara.
  UPDATE pos_customer_accounts SET updated_at = now()
   WHERE company_id = NEW.company_id AND customer_id = NEW.customer_id;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint

CREATE TRIGGER conferir_conta
  AFTER INSERT ON "pos_account_entries"
  FOR EACH ROW EXECUTE FUNCTION nexora_pos_conferir_conta();
--> statement-breakpoint

-- Troca e recebimento so em caixa aberto, pela mesma funcao que guarda o
-- pagamento. O acerto manual nao tem caixa e nao passa por aqui.
CREATE TRIGGER exigir_sessao_aberta
  BEFORE INSERT ON "pos_exchanges"
  FOR EACH ROW EXECUTE FUNCTION nexora_pos_exigir_sessao_aberta();
--> statement-breakpoint
CREATE TRIGGER exigir_sessao_aberta
  BEFORE INSERT ON "pos_account_entries"
  FOR EACH ROW WHEN (NEW.session_id IS NOT NULL)
  EXECUTE FUNCTION nexora_pos_exigir_sessao_aberta();
--> statement-breakpoint

-- Lancamento e fato: corrige-se com outro lancamento, nunca editando.
CREATE TRIGGER gaveta_imutavel
  BEFORE UPDATE OR DELETE ON "pos_account_entries"
  FOR EACH ROW EXECUTE FUNCTION nexora_pos_gaveta_imutavel();
--> statement-breakpoint
CREATE TRIGGER gaveta_imutavel
  BEFORE UPDATE OR DELETE ON "pos_exchanges"
  FOR EACH ROW EXECUTE FUNCTION nexora_pos_gaveta_imutavel();
--> statement-breakpoint
CREATE TRIGGER gaveta_imutavel
  BEFORE UPDATE OR DELETE ON "pos_exchange_items"
  FOR EACH ROW EXECUTE FUNCTION nexora_pos_gaveta_imutavel();
--> statement-breakpoint

CREATE TRIGGER touch_updated BEFORE UPDATE ON "pos_customer_accounts"
  FOR EACH ROW EXECUTE FUNCTION nexora_touch_updated();
--> statement-breakpoint

ALTER TABLE "pos_customer_accounts" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "pos_customer_accounts" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "pos_customer_accounts"
  USING (company_id = nexora_current_company())
  WITH CHECK (company_id = nexora_current_company());
--> statement-breakpoint

ALTER TABLE "pos_exchanges" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "pos_exchanges" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "pos_exchanges"
  USING (company_id = nexora_current_company())
  WITH CHECK (company_id = nexora_current_company());
--> statement-breakpoint

ALTER TABLE "pos_exchange_items" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "pos_exchange_items" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "pos_exchange_items"
  USING (company_id = nexora_current_company())
  WITH CHECK (company_id = nexora_current_company());
--> statement-breakpoint

ALTER TABLE "pos_account_entries" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "pos_account_entries" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "pos_account_entries"
  USING (company_id = nexora_current_company())
  WITH CHECK (company_id = nexora_current_company());
