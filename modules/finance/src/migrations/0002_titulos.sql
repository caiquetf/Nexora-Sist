-- Titulos a pagar e a receber, e as baixas.
--
-- Duas regras atravessam o arquivo, e as duas sao garantidas pelo BANCO:
--
--   1. O VALOR BAIXADO e derivado das baixas, mantido por gatilho. Nenhum
--      caminho da aplicacao o escreve. E a mesma decisao do saldo de estoque, e
--      pelo mesmo motivo: uma rota nova que esquecesse de atualizar deixaria o
--      contas a receber discordando das baixas, e ninguem saberia qual dos dois
--      esta certo.
--
--   2. Titulo e baixa SO EXISTEM com o lancamento no razao (`entry_id NOT
--      NULL`). Sem isto, o balancete e o contas a receber sao dois numeros que
--      se referem ao mesmo dinheiro e podem divergir - que e exatamente o
--      problema que partidas dobradas existem para nao ter.

-- ---------------------------------------------------------------------------
-- Conta bancaria
-- ---------------------------------------------------------------------------

-- Onde o dinheiro entra e sai, e a conta CONTABIL que ela representa.
--
-- `account_id` amarra a conta bancaria ao plano de contas: a baixa debita o
-- banco e credita o cliente, e sem essa amarra o lancamento precisaria escolher
-- a conta a mao toda vez - que e onde alguem escolhe a errada.
CREATE TABLE "finance_bank_accounts" (
  "id"         uuid PRIMARY KEY NOT NULL,
  "company_id" uuid NOT NULL REFERENCES "companies"("id"),
  "branch_id"  uuid NOT NULL,
  "name"       text NOT NULL,
  "bank_code"  varchar(8),
  "agency"     varchar(16),
  "number"     varchar(24),
  "account_id" uuid NOT NULL,
  "is_active"  boolean NOT NULL DEFAULT true,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  "created_by" uuid,
  "updated_by" uuid,
  "deleted_at" timestamptz,

  CONSTRAINT "uq_finance_bank_account_por_empresa" UNIQUE ("company_id", "id"),
  CONSTRAINT "finance_bank_accounts_branch_fk"
    FOREIGN KEY ("company_id", "branch_id") REFERENCES "branches" ("company_id", "id"),
  CONSTRAINT "finance_bank_accounts_account_fk"
    FOREIGN KEY ("company_id", "account_id")
    REFERENCES "finance_accounts" ("company_id", "id")
);
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- O titulo
-- ---------------------------------------------------------------------------

CREATE TABLE "finance_documents" (
  "id"             uuid PRIMARY KEY NOT NULL,
  "company_id"     uuid NOT NULL REFERENCES "companies"("id"),
  "branch_id"      uuid NOT NULL,
  "number"         varchar(32) NOT NULL,
  -- `receivable` = alguem me deve; `payable` = eu devo.
  "kind"           varchar(12) NOT NULL,
  "partner_id"     uuid NOT NULL,
  "description"    text,
  "issue_date"     date NOT NULL,
  "due_date"       date NOT NULL,
  "amount"         numeric(18, 6) NOT NULL,
  -- MANTIDO POR GATILHO. A aplicacao nunca escreve esta coluna.
  "settled_amount" numeric(18, 6) NOT NULL DEFAULT 0,
  -- Derivado do valor baixado, tambem por gatilho: `open`, `partial`,
  -- `settled`. `cancelled` e o unico que a aplicacao define.
  "status"         varchar(12) NOT NULL DEFAULT 'open',
  -- A conta de contrapartida: clientes, para receber; fornecedores, para pagar.
  "account_id"     uuid NOT NULL,
  "cost_center_id" uuid,
  "origin"         varchar(16) NOT NULL DEFAULT 'manual',
  "reference_id"   uuid,
  -- O lancamento da EMISSAO. `NOT NULL`: um titulo sem lancamento faria o
  -- contas a receber e o balancete falarem numeros diferentes do mesmo dinheiro.
  "entry_id"       uuid NOT NULL,
  "cancelled_at"   timestamptz,
  "cancel_reason"  text,
  "created_at"     timestamptz NOT NULL DEFAULT now(),
  "updated_at"     timestamptz NOT NULL DEFAULT now(),
  "created_by"     uuid,
  "updated_by"     uuid,

  CONSTRAINT "finance_documents_kind_ck" CHECK ("kind" IN ('receivable', 'payable')),
  CONSTRAINT "finance_documents_status_ck"
    CHECK ("status" IN ('open', 'partial', 'settled', 'cancelled')),
  CONSTRAINT "finance_documents_amount_ck" CHECK ("amount" > 0),
  -- O gatilho garante o limite superior; este CHECK guarda o inferior e o caso
  -- de alguem mexer direto no banco com o gatilho desabilitado.
  CONSTRAINT "finance_documents_settled_ck"
    CHECK ("settled_amount" >= 0 AND "settled_amount" <= "amount"),
  CONSTRAINT "uq_finance_document_por_empresa" UNIQUE ("company_id", "id"),
  CONSTRAINT "uq_finance_document_numero" UNIQUE ("company_id", "number"),
  CONSTRAINT "finance_documents_branch_fk"
    FOREIGN KEY ("company_id", "branch_id") REFERENCES "branches" ("company_id", "id"),
  CONSTRAINT "finance_documents_partner_fk"
    FOREIGN KEY ("company_id", "partner_id")
    REFERENCES "registry_partners" ("company_id", "id"),
  CONSTRAINT "finance_documents_account_fk"
    FOREIGN KEY ("company_id", "account_id")
    REFERENCES "finance_accounts" ("company_id", "id"),
  CONSTRAINT "finance_documents_cost_center_fk"
    FOREIGN KEY ("company_id", "cost_center_id")
    REFERENCES "finance_cost_centers" ("company_id", "id"),
  CONSTRAINT "finance_documents_entry_fk"
    FOREIGN KEY ("company_id", "entry_id")
    REFERENCES "finance_entries" ("company_id", "id")
);
--> statement-breakpoint

-- O indice que a tela de cobranca usa: o que vence, em ordem de vencimento.
-- Parcial nos titulos ABERTOS: um contas a receber de dez anos tem milhoes de
-- linhas liquidadas que ninguem consulta por vencimento.
CREATE INDEX "ix_finance_documents_vencimento"
  ON "finance_documents" ("company_id", "kind", "due_date")
  WHERE "status" IN ('open', 'partial');
--> statement-breakpoint
CREATE INDEX "ix_finance_documents_parceiro"
  ON "finance_documents" ("company_id", "partner_id", "due_date");
--> statement-breakpoint
CREATE INDEX "ix_finance_documents_origem"
  ON "finance_documents" ("company_id", "origin", "reference_id");
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- A baixa
-- ---------------------------------------------------------------------------

-- Pagamento contra um titulo. APPEND-ONLY, como o razao.
--
-- Desfazer uma baixa nao e apaga-la: e lancar o ESTORNO dela, com `kind =
-- 'reversal'` e `reverses_id` apontando para a original. As duas ficam no
-- historico, e quem audita ve o erro E a correcao. Uma baixa apagada some com a
-- pergunta "por que este titulo voltou a estar em aberto".
CREATE TABLE "finance_settlements" (
  "id"              uuid PRIMARY KEY NOT NULL,
  "company_id"      uuid NOT NULL REFERENCES "companies"("id"),
  "document_id"     uuid NOT NULL,
  "kind"            varchar(12) NOT NULL DEFAULT 'settlement',
  "reverses_id"     uuid,
  "settlement_date" date NOT NULL,
  "amount"          numeric(18, 6) NOT NULL,
  -- Desconto concedido e juro cobrado nao entram no valor baixado do titulo:
  -- eles sao receita e despesa proprias, e o lancamento os separa. Somar juro
  -- ao valor baixado faria um titulo de 100 aparecer como 110 recebido de um
  -- principal de 100 - e o titulo nunca fecharia.
  "discount"        numeric(18, 6) NOT NULL DEFAULT 0,
  "interest"        numeric(18, 6) NOT NULL DEFAULT 0,
  "bank_account_id" uuid,
  -- `NOT NULL` pelo mesmo motivo do titulo: dinheiro que se move sem lancamento
  -- e dinheiro que o balancete nao ve.
  "entry_id"        uuid NOT NULL,
  "notes"           text,
  "created_at"      timestamptz NOT NULL DEFAULT now(),
  "created_by"      uuid,

  CONSTRAINT "finance_settlements_kind_ck" CHECK ("kind" IN ('settlement', 'reversal')),
  CONSTRAINT "finance_settlements_amount_ck" CHECK ("amount" > 0),
  CONSTRAINT "finance_settlements_extras_ck"
    CHECK ("discount" >= 0 AND "interest" >= 0),
  -- Estorno aponta para a baixa que desfaz; baixa nao aponta para nada.
  CONSTRAINT "finance_settlements_reverses_ck"
    CHECK (("kind" = 'reversal') = ("reverses_id" IS NOT NULL)),
  CONSTRAINT "uq_finance_settlement_por_empresa" UNIQUE ("company_id", "id"),
  CONSTRAINT "finance_settlements_document_fk"
    FOREIGN KEY ("company_id", "document_id")
    REFERENCES "finance_documents" ("company_id", "id"),
  CONSTRAINT "finance_settlements_reverses_fk"
    FOREIGN KEY ("company_id", "reverses_id")
    REFERENCES "finance_settlements" ("company_id", "id"),
  CONSTRAINT "finance_settlements_bank_fk"
    FOREIGN KEY ("company_id", "bank_account_id")
    REFERENCES "finance_bank_accounts" ("company_id", "id"),
  CONSTRAINT "finance_settlements_entry_fk"
    FOREIGN KEY ("company_id", "entry_id")
    REFERENCES "finance_entries" ("company_id", "id")
);
--> statement-breakpoint

-- Um estorno por baixa. Dois cliques no botao deixariam o titulo em aberto
-- devendo o valor de uma baixa que aconteceu de verdade.
CREATE UNIQUE INDEX "uq_finance_settlement_estorno_unico"
  ON "finance_settlements" ("company_id", "reverses_id")
  WHERE "reverses_id" IS NOT NULL;
--> statement-breakpoint

CREATE INDEX "ix_finance_settlements_documento"
  ON "finance_settlements" ("company_id", "document_id");
--> statement-breakpoint
CREATE INDEX "ix_finance_settlements_data"
  ON "finance_settlements" ("company_id", "settlement_date");
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- O valor baixado, mantido pelo BANCO
-- ---------------------------------------------------------------------------

-- Recalcula o baixado e o status do titulo a cada baixa.
--
-- Recalcula do zero, e nao incrementa: somar o delta e mais rapido e erra
-- silenciosamente sempre que uma linha entra por um caminho que o gatilho nao
-- viu. Aqui o valor baixado e SEMPRE a soma das baixas menos os estornos - nao
-- ha estado acumulado para divergir.
--
-- `FOR UPDATE` no titulo: duas baixas simultaneas do mesmo titulo leriam o
-- mesmo total e as duas passariam pelo limite, deixando um titulo de 100 com
-- 150 baixados. O bloqueio de linha serializa as duas, e a segunda ve o
-- resultado da primeira.
CREATE OR REPLACE FUNCTION nexora_finance_recalcular_baixa() RETURNS trigger AS $$
DECLARE
  alvo      uuid;
  dono      uuid;
  total     numeric(18, 6);
  principal numeric(18, 6);
BEGIN
  alvo := COALESCE(NEW.document_id, OLD.document_id);
  dono := COALESCE(NEW.company_id, OLD.company_id);

  SELECT d.amount INTO principal
    FROM "finance_documents" d
   WHERE d.id = alvo AND d.company_id = dono
     FOR UPDATE;

  SELECT COALESCE(SUM(
           CASE WHEN s.kind = 'settlement' THEN s.amount ELSE -s.amount END
         ), 0)
    INTO total
    FROM "finance_settlements" s
   WHERE s.document_id = alvo AND s.company_id = dono;

  IF total > principal THEN
    RAISE EXCEPTION
      'a baixa passa do titulo: principal %, baixado %, excesso %',
      principal, total, (total - principal)
      USING ERRCODE = '23514';
  END IF;
  IF total < 0 THEN
    RAISE EXCEPTION 'o estorno passa do que foi baixado: resultaria em %', total
      USING ERRCODE = '23514';
  END IF;

  UPDATE "finance_documents"
     SET "settled_amount" = total,
         "status" = CASE
           WHEN "cancelled_at" IS NOT NULL THEN 'cancelled'
           WHEN total = 0 THEN 'open'
           WHEN total < principal THEN 'partial'
           ELSE 'settled'
         END,
         "updated_at" = now()
   WHERE "id" = alvo AND "company_id" = dono;

  RETURN NULL;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint

CREATE TRIGGER recalcular_baixa
  AFTER INSERT ON "finance_settlements"
  FOR EACH ROW EXECUTE FUNCTION nexora_finance_recalcular_baixa();
--> statement-breakpoint

-- Baixa e append-only, como o razao.
CREATE OR REPLACE FUNCTION nexora_finance_baixa_imutavel() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION
    'baixa nao pode ser % : o historico e append-only. Lance o estorno da baixa.',
    lower(TG_OP)
    USING ERRCODE = '0A000';
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint

CREATE TRIGGER baixa_imutavel
  BEFORE UPDATE OR DELETE ON "finance_settlements"
  FOR EACH ROW EXECUTE FUNCTION nexora_finance_baixa_imutavel();
--> statement-breakpoint

-- O titulo tambem nao se reescreve por qualquer caminho.
--
-- Aqui a regra e mais frouxa que a do razao de proposito: o titulo tem colunas
-- que MUDAM por natureza - o valor baixado e o status, que o gatilho escreve, e
-- o cancelamento. O que nao pode mudar e o PRINCIPAL: alterar o valor de um
-- titulo ja baixado faria a baixa e o lancamento de emissao discordarem, sem
-- que nada acusasse.
CREATE OR REPLACE FUNCTION nexora_finance_titulo_estavel() RETURNS trigger AS $$
BEGIN
  IF NEW.amount <> OLD.amount THEN
    RAISE EXCEPTION
      'o valor de um titulo nao muda: ele ja tem lancamento no razao. Cancele e emita outro.'
      USING ERRCODE = '0A000';
  END IF;
  IF NEW.entry_id <> OLD.entry_id THEN
    RAISE EXCEPTION 'o lancamento de emissao de um titulo nao muda.'
      USING ERRCODE = '0A000';
  END IF;
  IF NEW.kind <> OLD.kind THEN
    RAISE EXCEPTION 'um titulo a receber nao vira um titulo a pagar.'
      USING ERRCODE = '0A000';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint

CREATE TRIGGER titulo_estavel
  BEFORE UPDATE ON "finance_documents"
  FOR EACH ROW EXECUTE FUNCTION nexora_finance_titulo_estavel();
--> statement-breakpoint

-- Titulo cancelado nao recebe baixa, e titulo com baixa nao e cancelado.
--
-- Sem isto, cancelar um titulo ja recebido deixaria o dinheiro que entrou
-- apontando para um documento que "nao existe mais".
CREATE OR REPLACE FUNCTION nexora_finance_cancelamento_coerente() RETURNS trigger AS $$
BEGIN
  IF NEW.cancelled_at IS NOT NULL AND OLD.cancelled_at IS NULL
     AND NEW.settled_amount > 0 THEN
    RAISE EXCEPTION
      'este titulo tem % baixado: estorne as baixas antes de cancelar.', NEW.settled_amount
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint

CREATE TRIGGER cancelamento_coerente
  BEFORE UPDATE ON "finance_documents"
  FOR EACH ROW EXECUTE FUNCTION nexora_finance_cancelamento_coerente();
--> statement-breakpoint

CREATE OR REPLACE FUNCTION nexora_finance_baixa_em_cancelado() RETURNS trigger AS $$
DECLARE
  situacao varchar(12);
BEGIN
  SELECT d.status INTO situacao
    FROM "finance_documents" d
   WHERE d.id = NEW.document_id AND d.company_id = NEW.company_id;

  IF situacao = 'cancelled' THEN
    RAISE EXCEPTION 'este titulo foi cancelado: nao recebe baixa.'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint

CREATE TRIGGER baixa_em_cancelado
  BEFORE INSERT ON "finance_settlements"
  FOR EACH ROW EXECUTE FUNCTION nexora_finance_baixa_em_cancelado();
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- Isolamento multiempresa
-- ---------------------------------------------------------------------------

ALTER TABLE "finance_bank_accounts" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "finance_bank_accounts" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "finance_bank_accounts"
  USING (company_id = nexora_current_company())
  WITH CHECK (company_id = nexora_current_company());
--> statement-breakpoint

ALTER TABLE "finance_documents" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "finance_documents" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "finance_documents"
  USING (company_id = nexora_current_company())
  WITH CHECK (company_id = nexora_current_company());
--> statement-breakpoint

ALTER TABLE "finance_settlements" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "finance_settlements" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "finance_settlements"
  USING (company_id = nexora_current_company())
  WITH CHECK (company_id = nexora_current_company());
--> statement-breakpoint

CREATE TRIGGER touch_updated BEFORE UPDATE ON "finance_bank_accounts"
  FOR EACH ROW EXECUTE FUNCTION nexora_touch_updated();
