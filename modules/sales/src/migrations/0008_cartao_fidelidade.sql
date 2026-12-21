-- Cartao fidelidade: "a cada R$ 100 em compras, um selo; 10 selos, R$ 150 em
-- produtos".
--
-- O cartao de papel nao dizia quanto do premio o cliente ja tinha retirado, e
-- por isso a loja exige retirada de uma vez. Aqui o saldo e do sistema, e a
-- regra continua a mesma: o premio e usado numa compra so, e o que sobrar se
-- perde.
--
-- Tres tabelas, e a divisao e o ponto:
--   programa   a regra da loja (passo, selos para o premio, valor do premio);
--   lancamentos o LIVRO, append-only: cada selo ganho, cada premio usado, cada
--               estorno de devolucao, sempre apontando a venda que o causou;
--   cartoes    o saldo de selos, mantido SO pelo gatilho, recalculado do zero.

CREATE TABLE "sales_loyalty_program" (
  "company_id"        uuid PRIMARY KEY NOT NULL REFERENCES "companies"("id"),
  "is_active"         boolean NOT NULL DEFAULT false,
  -- Um selo a cada `step_amount` pagos NA MESMA compra. Nao acumula fracao:
  -- uma compra de R$ 150 da um selo, e os R$ 50 nao ficam guardados.
  "step_amount"       numeric(18,6) NOT NULL DEFAULT 100,
  "stamps_for_reward" integer NOT NULL DEFAULT 10,
  "reward_amount"     numeric(18,6) NOT NULL DEFAULT 150,
  "created_at"        timestamptz NOT NULL DEFAULT now(),
  "updated_at"        timestamptz NOT NULL DEFAULT now(),
  "created_by"        uuid,
  "updated_by"        uuid,

  CONSTRAINT "sales_loyalty_program_regra_check"
    CHECK ("step_amount" > 0 AND "stamps_for_reward" > 0 AND "reward_amount" > 0)
);
--> statement-breakpoint

-- O premio usado numa venda fica gravado nela, separado do desconto negociado:
-- ele nao passa pelo limite de quem vende nem pelo teto do produto (e o cliente
-- pagando com o que ja ganhou), e o relatorio precisa distingui-lo.
ALTER TABLE "sales_orders"
  ADD COLUMN "loyalty_discount" numeric(18,6) NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE "sales_orders"
  ADD CONSTRAINT "sales_orders_premio_check" CHECK ("loyalty_discount" >= 0);
--> statement-breakpoint

-- O lancamento aponta a venda E o cliente; a chave composta abaixo prova que o
-- cliente e o DA VENDA. Sem ela, um selo de uma venda poderia cair no cartao de
-- outra pessoa da mesma empresa - as duas linhas no escopo certo, e a RLS
-- aprovaria (CLAUDE.md, defeito 1, a variante de Compras).
ALTER TABLE "sales_orders"
  ADD CONSTRAINT "uq_sales_order_cliente" UNIQUE ("company_id", "id", "customer_id");
--> statement-breakpoint

CREATE TABLE "sales_loyalty_cards" (
  "company_id"  uuid NOT NULL REFERENCES "companies"("id"),
  "customer_id" uuid NOT NULL,
  "stamps"      integer NOT NULL DEFAULT 0,
  "created_at"  timestamptz NOT NULL DEFAULT now(),
  "updated_at"  timestamptz NOT NULL DEFAULT now(),

  PRIMARY KEY ("company_id", "customer_id"),
  CONSTRAINT "sales_loyalty_cards_cliente_fk"
    FOREIGN KEY ("company_id", "customer_id")
    REFERENCES "registry_partners" ("company_id", "id"),
  -- Premio sem selo suficiente morre aqui, mesmo que a aplicacao esqueca de
  -- conferir - ou que dois caixas resgatem o mesmo cartao ao mesmo tempo.
  CONSTRAINT "sales_loyalty_cards_saldo_check" CHECK ("stamps" >= 0)
);
--> statement-breakpoint

CREATE TABLE "sales_loyalty_entries" (
  "id"          uuid PRIMARY KEY NOT NULL,
  "company_id"  uuid NOT NULL REFERENCES "companies"("id"),
  "customer_id" uuid NOT NULL,
  "order_id"    uuid NOT NULL,
  -- earn: selos ganhos na compra.   redeem: premio usado.
  -- unearn: a compra voltou, os selos dela saem.
  -- restore: a compra paga com o premio voltou, os selos voltam.
  "kind"        varchar(8) NOT NULL,
  -- Sempre positivo; o sinal vem do `kind`.
  "stamps"      integer NOT NULL,
  "created_at"  timestamptz NOT NULL DEFAULT now(),
  "created_by"  uuid,

  CONSTRAINT "sales_loyalty_entries_kind_check"
    CHECK ("kind" IN ('earn', 'redeem', 'unearn', 'restore')),
  CONSTRAINT "sales_loyalty_entries_selos_check" CHECK ("stamps" > 0),
  -- Uma vez de cada por venda: clicar duas vezes nao da selo em dobro.
  CONSTRAINT "uq_sales_loyalty_entry_por_venda" UNIQUE ("company_id", "order_id", "kind"),
  CONSTRAINT "sales_loyalty_entries_venda_fk"
    FOREIGN KEY ("company_id", "order_id", "customer_id")
    REFERENCES "sales_orders" ("company_id", "id", "customer_id"),
  CONSTRAINT "sales_loyalty_entries_cartao_fk"
    FOREIGN KEY ("company_id", "customer_id")
    REFERENCES "sales_loyalty_cards" ("company_id", "customer_id")
    DEFERRABLE INITIALLY DEFERRED
);
--> statement-breakpoint

CREATE INDEX "ix_sales_loyalty_entries_cliente"
  ON "sales_loyalty_entries" ("company_id", "customer_id", "created_at");
--> statement-breakpoint
CREATE INDEX "ix_sales_loyalty_cards_selos"
  ON "sales_loyalty_cards" ("company_id", "stamps" DESC);
--> statement-breakpoint

ALTER TABLE "sales_loyalty_program" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "sales_loyalty_program" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "sales_loyalty_program"
  USING (company_id = nexora_current_company())
  WITH CHECK (company_id = nexora_current_company());
--> statement-breakpoint
ALTER TABLE "sales_loyalty_cards" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "sales_loyalty_cards" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "sales_loyalty_cards"
  USING (company_id = nexora_current_company())
  WITH CHECK (company_id = nexora_current_company());
--> statement-breakpoint
ALTER TABLE "sales_loyalty_entries" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "sales_loyalty_entries" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "sales_loyalty_entries"
  USING (company_id = nexora_current_company())
  WITH CHECK (company_id = nexora_current_company());
--> statement-breakpoint

CREATE TRIGGER touch_updated BEFORE UPDATE ON "sales_loyalty_program"
  FOR EACH ROW EXECUTE FUNCTION nexora_touch_updated();
--> statement-breakpoint
CREATE TRIGGER touch_updated BEFORE UPDATE ON "sales_loyalty_cards"
  FOR EACH ROW EXECUTE FUNCTION nexora_touch_updated();
--> statement-breakpoint

CREATE OR REPLACE FUNCTION nexora_sales_fidelidade_imutavel() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION
    'lancamento de fidelidade nao pode ser %: o livro e append-only', lower(TG_OP);
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint

CREATE TRIGGER fidelidade_imutavel
  BEFORE UPDATE OR DELETE ON "sales_loyalty_entries"
  FOR EACH ROW EXECUTE FUNCTION nexora_sales_fidelidade_imutavel();
--> statement-breakpoint

-- A regra de cada lancamento, no BANCO.
--
-- Os selos ganhos sao CALCULADOS aqui, e nao aceitos da aplicacao: quantos
-- selos uma compra da e valor derivado do total dela (CLAUDE.md, defeito 4), e
-- uma rota nova que calculasse diferente daria selo a mais sem erro nenhum.
--
-- `FOR UPDATE` no cartao: dois caixas resgatando o mesmo cartao ao mesmo tempo
-- passariam os dois por uma conferencia feita na aplicacao. Aqui o segundo
-- espera o primeiro, e o CHECK do saldo o recusa.
CREATE OR REPLACE FUNCTION nexora_sales_fidelidade_conferir() RETURNS trigger AS $$
DECLARE
  venda     record;
  regra     record;
  saldo     integer;
  ganho     integer;
  resgatado integer;
BEGIN
  SELECT status, total, payment_discount, loyalty_discount INTO venda
    FROM sales_orders
   WHERE company_id = NEW.company_id AND id = NEW.order_id
   FOR UPDATE;
  SELECT is_active, step_amount, stamps_for_reward, reward_amount INTO regra
    FROM sales_loyalty_program
   WHERE company_id = NEW.company_id;

  INSERT INTO sales_loyalty_cards (company_id, customer_id)
  VALUES (NEW.company_id, NEW.customer_id)
  ON CONFLICT DO NOTHING;
  SELECT stamps INTO saldo
    FROM sales_loyalty_cards
   WHERE company_id = NEW.company_id AND customer_id = NEW.customer_id
   FOR UPDATE;

  IF NEW.kind IN ('earn', 'redeem') AND (regra IS NULL OR NOT regra.is_active) THEN
    RAISE EXCEPTION 'o cartao fidelidade esta desligado nesta empresa';
  END IF;

  IF NEW.kind = 'earn' THEN
    IF venda.status <> 'fulfilled' THEN
      RAISE EXCEPTION 'selo so em venda concluida (esta em %)', venda.status;
    END IF;
    -- Desconto de pagamento OU selo: o cliente escolhe um dos dois.
    IF venda.payment_discount > 0 THEN
      RAISE EXCEPTION 'compra com desconto de pagamento nao ganha selo';
    END IF;
    NEW.stamps := floor(venda.total / regra.step_amount)::integer;
    IF NEW.stamps < 1 THEN
      RAISE EXCEPTION 'compra abaixo de % nao ganha selo', regra.step_amount;
    END IF;
  ELSIF NEW.kind = 'redeem' THEN
    IF NEW.stamps <> regra.stamps_for_reward THEN
      RAISE EXCEPTION 'o premio usa exatamente % selos', regra.stamps_for_reward;
    END IF;
    IF venda.loyalty_discount <= 0 OR venda.loyalty_discount > regra.reward_amount THEN
      RAISE EXCEPTION 'a venda do premio precisa do desconto do premio (ate %)', regra.reward_amount;
    END IF;
    IF saldo < NEW.stamps THEN
      RAISE EXCEPTION 'o cartao tem % selos; o premio precisa de %', saldo, NEW.stamps;
    END IF;
  ELSE
    -- unearn e restore: so na devolucao, e nunca mais do que a venda moveu.
    IF venda.status <> 'returned' THEN
      RAISE EXCEPTION 'estorno de selo so em venda devolvida (esta em %)', venda.status;
    END IF;
    SELECT
      COALESCE(sum(stamps) FILTER (WHERE kind = 'earn'), 0),
      COALESCE(sum(stamps) FILTER (WHERE kind = 'redeem'), 0)
      INTO ganho, resgatado
      FROM sales_loyalty_entries
     WHERE company_id = NEW.company_id AND order_id = NEW.order_id;
    IF NEW.kind = 'unearn' AND NEW.stamps > ganho THEN
      RAISE EXCEPTION 'estorno maior que os selos que a venda deu';
    END IF;
    IF NEW.kind = 'restore' AND NEW.stamps <> resgatado THEN
      RAISE EXCEPTION 'a devolucao do premio devolve exatamente os selos usados';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint

CREATE TRIGGER fidelidade_conferir
  BEFORE INSERT ON "sales_loyalty_entries"
  FOR EACH ROW EXECUTE FUNCTION nexora_sales_fidelidade_conferir();
--> statement-breakpoint

-- O saldo do cartao, recalculado DO ZERO a cada lancamento, e nao somando o
-- delta (CLAUDE.md, defeito 4).
CREATE OR REPLACE FUNCTION nexora_sales_fidelidade_somar() RETURNS trigger AS $$
BEGIN
  UPDATE sales_loyalty_cards c
     SET stamps = COALESCE((
           SELECT sum(CASE WHEN e.kind IN ('earn', 'restore') THEN e.stamps ELSE -e.stamps END)
             FROM sales_loyalty_entries e
            WHERE e.company_id = NEW.company_id AND e.customer_id = NEW.customer_id
         ), 0)
   WHERE c.company_id = NEW.company_id AND c.customer_id = NEW.customer_id;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint

CREATE TRIGGER fidelidade_somar
  AFTER INSERT ON "sales_loyalty_entries"
  FOR EACH ROW EXECUTE FUNCTION nexora_sales_fidelidade_somar();
--> statement-breakpoint

-- So os gatilhos escrevem no cartao. Um UPDATE da aplicacao (ou a mao) poria
-- um saldo que nenhum lancamento sustenta - e o premio sairia para quem nao
-- juntou os selos.
CREATE OR REPLACE FUNCTION nexora_sales_fidelidade_cartao_protegido() RETURNS trigger AS $$
BEGIN
  IF pg_trigger_depth() < 2 THEN
    RAISE EXCEPTION 'o cartao fidelidade e mantido pelos lancamentos: % direto nao', lower(TG_OP);
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint

CREATE TRIGGER fidelidade_cartao_protegido
  BEFORE INSERT OR UPDATE OR DELETE ON "sales_loyalty_cards"
  FOR EACH ROW EXECUTE FUNCTION nexora_sales_fidelidade_cartao_protegido();
--> statement-breakpoint

-- E a venda nao muda o que o livro ja leu: o premio gravado e o desconto de
-- pagamento de uma venda com lancamento ficam como estavam.
CREATE OR REPLACE FUNCTION nexora_sales_fidelidade_venda_congelada() RETURNS trigger AS $$
BEGIN
  IF (NEW.loyalty_discount IS DISTINCT FROM OLD.loyalty_discount
      OR NEW.payment_discount IS DISTINCT FROM OLD.payment_discount
      OR NEW.total IS DISTINCT FROM OLD.total
      OR NEW.customer_id IS DISTINCT FROM OLD.customer_id)
     AND EXISTS (
       SELECT 1 FROM sales_loyalty_entries e
        WHERE e.company_id = OLD.company_id AND e.order_id = OLD.id
     ) THEN
    RAISE EXCEPTION 'venda com lancamento de fidelidade nao muda total, cliente nem premio';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint

CREATE TRIGGER fidelidade_venda_congelada
  BEFORE UPDATE OF "loyalty_discount", "payment_discount", "total", "customer_id"
  ON "sales_orders"
  FOR EACH ROW EXECUTE FUNCTION nexora_sales_fidelidade_venda_congelada();
