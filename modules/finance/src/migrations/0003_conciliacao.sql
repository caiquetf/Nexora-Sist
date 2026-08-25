-- Conciliacao bancaria: as linhas do EXTRATO, e o que casou com elas.
--
-- A linha do extrato e um fato do BANCO, e nao do sistema. Guarda-la separada
-- da baixa e o que permite responder as duas perguntas que a conciliacao
-- existe para responder, e que sao diferentes:
--
--   * "o banco cobrou algo que eu nao lancei?"  -> linha sem baixa
--   * "eu lancei algo que o banco nao mostra?"  -> baixa sem linha
--
-- Um sistema que so guarda "conciliado: sim/nao" na baixa responde a segunda e
-- perde a primeira - que e justamente a que pega tarifa nao combinada, debito
-- indevido e fraude.
CREATE TABLE "finance_statement_lines" (
  "id"              uuid PRIMARY KEY NOT NULL,
  "company_id"      uuid NOT NULL REFERENCES "companies"("id"),
  "bank_account_id" uuid NOT NULL,
  -- O identificador que o BANCO deu (FITID no OFX). E o que torna a
  -- reimportacao do mesmo arquivo idempotente.
  "external_id"     varchar(120) NOT NULL,
  "posted_at"       date NOT NULL,
  -- Positivo entra, negativo sai. Com sinal aqui, e nao com `side`, porque o
  -- extrato bancario e assim - e traduzi-lo perderia a fidelidade ao original.
  "amount"          numeric(18, 6) NOT NULL,
  "description"     text NOT NULL DEFAULT '',
  -- A baixa que casou com esta linha, quando casou.
  "settlement_id"   uuid,
  "matched_at"      timestamptz,
  "matched_by"      uuid,
  "imported_at"     timestamptz NOT NULL DEFAULT now(),
  "imported_by"     uuid,

  CONSTRAINT "uq_finance_statement_por_empresa" UNIQUE ("company_id", "id"),
  -- A IDEMPOTENCIA: o mesmo arquivo importado duas vezes nao duplica nada.
  -- Por conta, e nao por empresa: o mesmo FITID pode existir em dois bancos.
  CONSTRAINT "uq_finance_statement_externo"
    UNIQUE ("company_id", "bank_account_id", "external_id"),
  CONSTRAINT "finance_statement_bank_fk"
    FOREIGN KEY ("company_id", "bank_account_id")
    REFERENCES "finance_bank_accounts" ("company_id", "id"),
  CONSTRAINT "finance_statement_settlement_fk"
    FOREIGN KEY ("company_id", "settlement_id")
    REFERENCES "finance_settlements" ("company_id", "id"),
  -- Casado e sem baixa, ou com baixa e sem data: os dois estados sao incoerentes.
  CONSTRAINT "finance_statement_match_ck"
    CHECK (("settlement_id" IS NULL) = ("matched_at" IS NULL))
);
--> statement-breakpoint

-- Uma baixa casa com UMA linha do extrato.
--
-- Sem isto, a mesma baixa poderia ser apontada por duas linhas do banco, e a
-- conciliacao diria que esta tudo certo enquanto uma das duas transacoes
-- bancarias nao tem contrapartida nenhuma no sistema.
CREATE UNIQUE INDEX "uq_finance_statement_baixa_unica"
  ON "finance_statement_lines" ("company_id", "settlement_id")
  WHERE "settlement_id" IS NOT NULL;
--> statement-breakpoint

-- O indice da tela: o que ainda nao casou, por data.
CREATE INDEX "ix_finance_statement_pendente"
  ON "finance_statement_lines" ("company_id", "bank_account_id", "posted_at")
  WHERE "settlement_id" IS NULL;
--> statement-breakpoint

ALTER TABLE "finance_statement_lines" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "finance_statement_lines" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "finance_statement_lines"
  USING (company_id = nexora_current_company())
  WITH CHECK (company_id = nexora_current_company());
