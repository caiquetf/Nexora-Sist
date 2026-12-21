-- Encomenda com sinal.
--
-- Numa loja de artigos religiosos a encomenda e rotina: a imagem de 60 cm que
-- nao esta na prateleira, o terco com o nome gravado, a lembranca de batizado
-- para cem convidados. O cliente deixa um SINAL, e a loja promete uma DATA.
--
-- A encomenda nao e um documento novo: e o pedido confirmado (`confirmed`) que
-- ainda nao saiu. O que faltava era registrar o dinheiro que chegou antes da
-- mercadoria, e a data prometida.

-- A data prometida ao cliente. `date`, e nao instante: "fica pronto dia 12" nao
-- tem hora, e um timestamptz faria a data mudar de dia conforme o fuso de quem
-- le.
ALTER TABLE "sales_orders" ADD COLUMN "expected_date" date;
--> statement-breakpoint

-- Quanto do total ja foi pago em sinal. VALOR DERIVADO, e por isso so o gatilho
-- escreve (CLAUDE.md, defeito 4): se a aplicacao somasse, uma rota nova que
-- esquecesse de atualizar faria a coluna divergir dos sinais, e ninguem saberia
-- qual numero esta certo.
--
-- O CHECK e o que impede cobrar mais do que a venda vale - inclusive pelo
-- caminho que a aplicacao nao usa, o SQL a mao.
ALTER TABLE "sales_orders" ADD COLUMN "deposit_total" numeric(18,6) NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE "sales_orders" ADD CONSTRAINT "sales_orders_sinal_check"
  CHECK ("deposit_total" >= 0 AND "deposit_total" <= "total");
--> statement-breakpoint

-- Cada dinheiro que entrou (ou voltou) antes da entrega. Append-only: sinal
-- lancado errado se desfaz com uma devolucao, e o historico mostra os dois.
CREATE TABLE "sales_order_deposits" (
  "id"          uuid PRIMARY KEY NOT NULL,
  "company_id"  uuid NOT NULL REFERENCES "companies"("id"),
  "order_id"    uuid NOT NULL,
  -- `deposit`: o cliente pagou. `refund`: a loja devolveu.
  "kind"        varchar(8) NOT NULL,
  "amount"      numeric(18,6) NOT NULL,
  -- Como o dinheiro entrou: quem confere o caixa precisa saber se e especie.
  "method"      varchar(12) NOT NULL,
  "received_at" timestamptz NOT NULL DEFAULT now(),
  "notes"       text,
  "created_at"  timestamptz NOT NULL DEFAULT now(),
  "created_by"  uuid,

  CONSTRAINT "sales_order_deposits_kind_check" CHECK ("kind" IN ('deposit', 'refund')),
  CONSTRAINT "sales_order_deposits_valor_check" CHECK ("amount" > 0),
  CONSTRAINT "sales_order_deposits_metodo_check"
    CHECK ("method" IN ('cash', 'pix', 'debit', 'credit', 'transfer', 'other')),
  -- Chave composta: o sinal so pode apontar para uma venda DA MESMA empresa.
  -- Sem CASCADE: venda com dinheiro recebido nao some.
  CONSTRAINT "sales_order_deposits_pedido_fk"
    FOREIGN KEY ("company_id", "order_id")
    REFERENCES "sales_orders" ("company_id", "id")
);
--> statement-breakpoint

CREATE INDEX "ix_sales_order_deposits_pedido"
  ON "sales_order_deposits" ("company_id", "order_id", "received_at");
--> statement-breakpoint

-- A lista de encomendas em aberto, por data prometida.
CREATE INDEX "ix_sales_orders_encomendas"
  ON "sales_orders" ("company_id", "expected_date")
  WHERE "status" = 'confirmed';
--> statement-breakpoint

ALTER TABLE "sales_order_deposits" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "sales_order_deposits" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "sales_order_deposits"
  USING (company_id = nexora_current_company())
  WITH CHECK (company_id = nexora_current_company());
--> statement-breakpoint

CREATE OR REPLACE FUNCTION nexora_sales_sinal_imutavel() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION
    'sinal nao pode ser %: o registro e append-only. Lance uma devolucao.',
    lower(TG_OP);
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint

CREATE TRIGGER sinal_imutavel
  BEFORE UPDATE OR DELETE ON "sales_order_deposits"
  FOR EACH ROW EXECUTE FUNCTION nexora_sales_sinal_imutavel();
--> statement-breakpoint

-- A regra de QUANDO cabe sinal, no banco.
--
-- `FOR UPDATE` na venda: dois sinais simultaneos de R$ 60 sobre uma venda de
-- R$ 100 passariam os dois por uma conferencia feita na aplicacao. Aqui o
-- segundo espera o primeiro, enxerga o total novo, e o CHECK da venda recusa.
--
--   sinal:     so no pedido confirmado. Orcamento nao e compromisso de
--              ninguem; venda concluida ja foi cobrada pelo titulo.
--   devolucao: no confirmado (o cliente mudou o pedido) e no cancelado (a loja
--              decide devolver). Nunca mais do que entrou.
CREATE OR REPLACE FUNCTION nexora_sales_sinal_conferir() RETURNS trigger AS $$
DECLARE
  situacao varchar(12);
  pago     numeric(18,6);
BEGIN
  SELECT status, deposit_total INTO situacao, pago
    FROM sales_orders
   WHERE company_id = NEW.company_id AND id = NEW.order_id
   FOR UPDATE;

  IF NEW.kind = 'deposit' AND situacao <> 'confirmed' THEN
    RAISE EXCEPTION 'sinal so em pedido confirmado (esta em %)', situacao;
  END IF;
  IF NEW.kind = 'refund' AND situacao NOT IN ('confirmed', 'cancelled') THEN
    RAISE EXCEPTION 'devolucao de sinal so em pedido confirmado ou cancelado (esta em %)', situacao;
  END IF;
  IF NEW.kind = 'refund' AND NEW.amount > pago THEN
    RAISE EXCEPTION 'devolucao maior que o sinal recebido';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint

CREATE TRIGGER sinal_conferir
  BEFORE INSERT ON "sales_order_deposits"
  FOR EACH ROW EXECUTE FUNCTION nexora_sales_sinal_conferir();
--> statement-breakpoint

-- O total do sinal, recalculado DO ZERO a cada lancamento - e nao somando o
-- delta: incrementar erra em silencio quando uma linha entra por um caminho que
-- o gatilho nao viu.
CREATE OR REPLACE FUNCTION nexora_sales_sinal_somar() RETURNS trigger AS $$
BEGIN
  UPDATE sales_orders o
     SET deposit_total = COALESCE((
           SELECT sum(CASE WHEN d.kind = 'deposit' THEN d.amount ELSE -d.amount END)
             FROM sales_order_deposits d
            WHERE d.company_id = NEW.company_id AND d.order_id = NEW.order_id
         ), 0)
   WHERE o.company_id = NEW.company_id AND o.id = NEW.order_id;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint

CREATE TRIGGER sinal_somar
  AFTER INSERT ON "sales_order_deposits"
  FOR EACH ROW EXECUTE FUNCTION nexora_sales_sinal_somar();
--> statement-breakpoint

-- So o gatilho escreve `deposit_total`. Sem esta barreira, um UPDATE da
-- aplicacao (ou a mao) poria um numero que nenhum sinal sustenta - e o titulo a
-- receber sairia com o abatimento errado.
CREATE OR REPLACE FUNCTION nexora_sales_sinal_protegido() RETURNS trigger AS $$
BEGIN
  IF NEW.deposit_total IS DISTINCT FROM OLD.deposit_total
     AND pg_trigger_depth() < 2 THEN
    RAISE EXCEPTION 'deposit_total e mantido pelos sinais: lance um sinal ou uma devolucao';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint

CREATE TRIGGER sinal_protegido
  BEFORE UPDATE OF "deposit_total" ON "sales_orders"
  FOR EACH ROW EXECUTE FUNCTION nexora_sales_sinal_protegido();
