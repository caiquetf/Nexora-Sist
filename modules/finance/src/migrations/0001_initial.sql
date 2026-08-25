-- Financeiro: plano de contas e o razao de PARTIDAS DOBRADAS.
--
-- Uma decisao atravessa o arquivo inteiro, e e a que o criterio de saida da
-- fase cobra: **debito igual a credito e garantido pelo BANCO, e nao pela
-- aplicacao**.
--
-- A alternativa - conferir em TypeScript antes de gravar - falha do mesmo jeito
-- que o saldo de estoque falharia se a aplicacao o mantivesse: basta uma rota
-- nova que esqueceu de conferir, uma importacao, um script de migracao de
-- dados, uma correcao feita direto no banco. E quando o razao nao fecha,
-- ninguem sabe QUAL lancamento esta errado, porque todos foram aceitos.
--
-- Aqui nao ha caminho que grave lancamento desbalanceado. A conferencia e uma
-- CONSTRAINT TRIGGER DEFERRABLE INITIALLY DEFERRED: ela roda no COMMIT, e nao a
-- cada linha - porque no meio da transacao o lancamento esta necessariamente
-- desbalanceado (a primeira linha entrou, a segunda ainda nao). Diferi-la e o
-- que permite inserir cabecalho e linhas em qualquer ordem e ainda assim ter a
-- garantia absoluta no fim.
--
-- O ROADMAP e explicito: "Partidas dobradas custam mais na Fase 8 e custam
-- muito mais na Fase 20. Nao adiar."

-- ---------------------------------------------------------------------------
-- Plano de contas
-- ---------------------------------------------------------------------------

-- A conta contabil.
--
-- Hierarquica pelo mesmo mecanismo das categorias de produto (`path`): o
-- balancete e lido por grupo - "Despesas", e nao "Despesa com energia" -, e
-- somar uma arvore exige saber quem esta debaixo de quem.
--
-- `normal_side` nao e enfeite: e o que decide se um saldo positivo naquela
-- conta significa "tem" ou "deve". Sem ele, o balancete precisa de uma tabela
-- de excecoes escrita em algum lugar do codigo - que e onde ela diverge.
CREATE TABLE "finance_accounts" (
  "id"          uuid PRIMARY KEY NOT NULL,
  "company_id"  uuid NOT NULL REFERENCES "companies"("id"),
  "code"        varchar(20) NOT NULL,
  "name"        text NOT NULL,
  "parent_id"   uuid,
  -- Materializado como "1.", "1.01.", "1.01.001." - prefixo com ponto final,
  -- para que `LIKE '1.01.%'` pegue a subarvore inteira e nada alem dela.
  "path"        text NOT NULL,
  "kind"        varchar(12) NOT NULL,
  "normal_side" varchar(6) NOT NULL,
  -- Conta ANALITICA recebe lancamento; SINTETICA apenas soma as filhas.
  -- Lancar numa sintetica e o erro que faz o balancete somar em dobro.
  "is_postable" boolean NOT NULL DEFAULT true,
  "is_active"   boolean NOT NULL DEFAULT true,
  "created_at"  timestamptz NOT NULL DEFAULT now(),
  "updated_at"  timestamptz NOT NULL DEFAULT now(),
  "created_by"  uuid,
  "updated_by"  uuid,
  "deleted_at"  timestamptz,

  CONSTRAINT "finance_accounts_kind_ck"
    CHECK ("kind" IN ('asset', 'liability', 'equity', 'revenue', 'expense')),
  CONSTRAINT "finance_accounts_side_ck"
    CHECK ("normal_side" IN ('debit', 'credit')),
  -- A chave por empresa, para as chaves estrangeiras compostas. Desde o
  -- primeiro dia: foi a licao da Fase 6, e acrescenta-la depois obriga a
  -- reescrever toda FK que ja aponta para ca.
  CONSTRAINT "uq_finance_account_por_empresa" UNIQUE ("company_id", "id"),
  CONSTRAINT "uq_finance_account_codigo" UNIQUE ("company_id", "code"),
  CONSTRAINT "finance_accounts_parent_fk"
    FOREIGN KEY ("company_id", "parent_id")
    REFERENCES "finance_accounts" ("company_id", "id")
);
--> statement-breakpoint

CREATE INDEX "ix_finance_accounts_path" ON "finance_accounts" ("company_id", "path");
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- Centro de custo
-- ---------------------------------------------------------------------------

-- Onde o dinheiro foi gasto ou ganho, do ponto de vista de GESTAO.
--
-- Separado da conta contabil de proposito: a conta diz a natureza ("energia
-- eletrica"), o centro de custo diz o setor ("loja 2"). Misturar os dois produz
-- um plano de contas que multiplica - "energia da loja 1", "energia da loja
-- 2" - e para de servir para os dois usos.
CREATE TABLE "finance_cost_centers" (
  "id"         uuid PRIMARY KEY NOT NULL,
  "company_id" uuid NOT NULL REFERENCES "companies"("id"),
  "code"       varchar(20) NOT NULL,
  "name"       text NOT NULL,
  "is_active"  boolean NOT NULL DEFAULT true,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  "created_by" uuid,
  "updated_by" uuid,
  "deleted_at" timestamptz,

  CONSTRAINT "uq_finance_cost_center_por_empresa" UNIQUE ("company_id", "id"),
  CONSTRAINT "uq_finance_cost_center_codigo" UNIQUE ("company_id", "code")
);
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- O razao
-- ---------------------------------------------------------------------------

-- O lancamento: o cabecalho do fato contabil.
--
-- `origin` e `reference_id` amarram o lancamento ao documento que o originou -
-- a venda, a compra, a baixa de um titulo. E o que permite responder "de onde
-- veio este numero" sem adivinhacao, e o que o `doctor` financeiro usa para
-- achar documento sem lancamento.
CREATE TABLE "finance_entries" (
  "id"           uuid PRIMARY KEY NOT NULL,
  "company_id"   uuid NOT NULL REFERENCES "companies"("id"),
  "branch_id"    uuid NOT NULL,
  "number"       varchar(32) NOT NULL,
  -- A data do FATO, que nao e a data em que alguem digitou. O balancete de
  -- marco precisa da compra de marco lancada em abril.
  "entry_date"   date NOT NULL,
  "memo"         text,
  "origin"       varchar(16) NOT NULL DEFAULT 'manual',
  "reference_id" uuid,
  -- Estorno: aponta para o lancamento que este desfaz. O razao e append-only,
  -- entao corrigir e lancar o inverso - e o inverso precisa dizer de quem e.
  "reverses_id"  uuid,
  "created_at"   timestamptz NOT NULL DEFAULT now(),
  "created_by"   uuid,

  CONSTRAINT "finance_entries_origin_ck"
    CHECK ("origin" IN ('manual', 'sale', 'purchase', 'settlement', 'opening', 'adjustment')),
  CONSTRAINT "uq_finance_entry_por_empresa" UNIQUE ("company_id", "id"),
  CONSTRAINT "uq_finance_entry_numero" UNIQUE ("company_id", "number"),
  CONSTRAINT "finance_entries_branch_fk"
    FOREIGN KEY ("company_id", "branch_id") REFERENCES "branches" ("company_id", "id"),
  CONSTRAINT "finance_entries_reverses_fk"
    FOREIGN KEY ("company_id", "reverses_id")
    REFERENCES "finance_entries" ("company_id", "id")
);
--> statement-breakpoint

-- Um estorno por lancamento, e nao dois.
--
-- Indice parcial porque `reverses_id` e nulo na esmagadora maioria das linhas,
-- e `UNIQUE` comum trataria cada nulo como distinto - o que e o comportamento
-- certo, mas gastaria indice a toa. Sem isto, dois cliques no botao de estornar
-- produzem dois lancamentos inversos e o razao fica devendo o valor.
CREATE UNIQUE INDEX "uq_finance_entry_estorno_unico"
  ON "finance_entries" ("company_id", "reverses_id")
  WHERE "reverses_id" IS NOT NULL;
--> statement-breakpoint

CREATE INDEX "ix_finance_entries_data" ON "finance_entries" ("company_id", "entry_date");
--> statement-breakpoint
CREATE INDEX "ix_finance_entries_origem"
  ON "finance_entries" ("company_id", "origin", "reference_id");
--> statement-breakpoint

-- A linha do lancamento: uma perna do debito ou do credito.
--
-- `side` explicito e `amount` sempre POSITIVO, em vez de um valor com sinal.
-- A diferenca importa na pratica: com valor assinado, "credito" vira "debito
-- negativo", e um sinal trocado em qualquer ponto do codigo produz um
-- lancamento que FECHA e esta errado. Com lado explicito e `amount > 0`, o
-- banco recusa a linha sem sentido antes que ela exista.
CREATE TABLE "finance_entry_lines" (
  "id"             uuid PRIMARY KEY NOT NULL,
  "company_id"     uuid NOT NULL REFERENCES "companies"("id"),
  "entry_id"       uuid NOT NULL,
  "account_id"     uuid NOT NULL,
  "cost_center_id" uuid,
  -- Com quem foi: cliente, fornecedor. Opcional, porque nem todo lancamento
  -- tem contraparte - depreciacao nao tem.
  "partner_id"     uuid,
  "side"           varchar(6) NOT NULL,
  "amount"         numeric(18, 6) NOT NULL,
  "memo"           text,
  "created_at"     timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT "finance_entry_lines_side_ck" CHECK ("side" IN ('debit', 'credit')),
  -- Zero nao e lancamento: e linha que alguem esqueceu de preencher, e ela
  -- polui o razao sem mover nada.
  CONSTRAINT "finance_entry_lines_amount_ck" CHECK ("amount" > 0),
  CONSTRAINT "finance_entry_lines_entry_fk"
    FOREIGN KEY ("company_id", "entry_id")
    REFERENCES "finance_entries" ("company_id", "id") ON DELETE CASCADE,
  CONSTRAINT "finance_entry_lines_account_fk"
    FOREIGN KEY ("company_id", "account_id")
    REFERENCES "finance_accounts" ("company_id", "id"),
  CONSTRAINT "finance_entry_lines_cost_center_fk"
    FOREIGN KEY ("company_id", "cost_center_id")
    REFERENCES "finance_cost_centers" ("company_id", "id")
);
--> statement-breakpoint

CREATE INDEX "ix_finance_lines_entry" ON "finance_entry_lines" ("company_id", "entry_id");
--> statement-breakpoint
CREATE INDEX "ix_finance_lines_conta" ON "finance_entry_lines" ("company_id", "account_id");
--> statement-breakpoint
CREATE INDEX "ix_finance_lines_centro"
  ON "finance_entry_lines" ("company_id", "cost_center_id")
  WHERE "cost_center_id" IS NOT NULL;
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- A garantia: debito igual a credito, conferido no COMMIT
-- ---------------------------------------------------------------------------

-- O criterio de saida da Fase 8 mora aqui.
--
-- DEFERRABLE INITIALLY DEFERRED, e nao um gatilho comum: no meio da transacao o
-- lancamento esta desbalanceado por construcao - a linha de debito ja entrou, a
-- de credito ainda nao. Um gatilho por linha recusaria o primeiro INSERT de
-- todo lancamento legitimo, e a unica saida seria desliga-lo em algum caminho -
-- que e exatamente o buraco por onde o dado errado entra depois.
--
-- Diferida, ela roda uma vez, no COMMIT, com o lancamento inteiro montado.
-- Nenhum caminho escapa: nem rota nova, nem importacao, nem `psql` na mao.
--
-- Confere tambem que o lancamento TEM linhas: um cabecalho sozinho soma zero de
-- cada lado, "fecha", e nao significa nada - seria um lancamento invisivel que
-- passa em todo balancete.
CREATE OR REPLACE FUNCTION nexora_finance_partidas_dobradas() RETURNS trigger AS $$
DECLARE
  debitos  numeric(18, 6);
  creditos numeric(18, 6);
  linhas   integer;
BEGIN
  SELECT
    COALESCE(SUM(l.amount) FILTER (WHERE l.side = 'debit'), 0),
    COALESCE(SUM(l.amount) FILTER (WHERE l.side = 'credit'), 0),
    COUNT(*)
  INTO debitos, creditos, linhas
  FROM "finance_entry_lines" l
  WHERE l.entry_id = NEW.id AND l.company_id = NEW.company_id;

  -- Lancamento apagado junto com as linhas (CASCADE) nao precisa fechar.
  IF linhas = 0 THEN
    RAISE EXCEPTION
      'lancamento % nao tem linhas: um cabecalho sozinho fecha em zero e nao significa nada',
      NEW.number
      USING ERRCODE = '23514';
  END IF;

  IF debitos <> creditos THEN
    RAISE EXCEPTION
      'lancamento % nao fecha: debitos %, creditos %, diferenca %',
      NEW.number, debitos, creditos, (debitos - creditos)
      USING ERRCODE = '23514';
  END IF;

  RETURN NULL;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint

CREATE CONSTRAINT TRIGGER partidas_dobradas
  AFTER INSERT OR UPDATE ON "finance_entries"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION nexora_finance_partidas_dobradas();
--> statement-breakpoint

-- Acrescentar linha a um lancamento ja gravado tambem precisa reconferir.
--
-- Sem isto, a garantia teria um buraco do tamanho de um `INSERT`: grava-se o
-- lancamento fechado numa transacao, e numa segunda transacao acrescenta-se uma
-- linha de debito sozinha. O gatilho do cabecalho nao roda - o cabecalho nao
-- mudou - e o razao para de fechar.
CREATE OR REPLACE FUNCTION nexora_finance_linha_refere() RETURNS trigger AS $$
DECLARE
  alvo uuid;
  dono uuid;
BEGIN
  alvo := COALESCE(NEW.entry_id, OLD.entry_id);
  dono := COALESCE(NEW.company_id, OLD.company_id);
  -- Marca o cabecalho como tocado para que a constraint diferida dele rode no
  -- COMMIT desta transacao. Escrever a propria coluna com o mesmo valor e
  -- suficiente: o que importa e o UPDATE acontecer.
  UPDATE "finance_entries" SET "id" = "id"
   WHERE "id" = alvo AND "company_id" = dono;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint

CREATE CONSTRAINT TRIGGER linha_reconfere
  AFTER INSERT OR UPDATE OR DELETE ON "finance_entry_lines"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION nexora_finance_linha_refere();
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- O razao e append-only
-- ---------------------------------------------------------------------------

-- Mesma regra do livro de estoque, pelo mesmo motivo, e aqui ela e ainda mais
-- dura: um razao que aceita UPDATE nao e um razao. Corrigir e ESTORNAR - lancar
-- o inverso, com `reverses_id` apontando para o original -, e nao reescrever o
-- passado. Quem audita precisa ver o erro E a correcao.
CREATE OR REPLACE FUNCTION nexora_finance_razao_imutavel() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION
    'lancamento contabil nao pode ser % : o razao e append-only. Estorne com um lancamento inverso.',
    lower(TG_OP)
    USING ERRCODE = '0A000';
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint

-- O gatilho de reconferencia escreve `id = id` no cabecalho para acordar a
-- constraint diferida, e isso e um UPDATE. Ele passa; qualquer UPDATE que mude
-- alguma coluna, nao.
CREATE OR REPLACE FUNCTION nexora_finance_cabecalho_imutavel() RETURNS trigger AS $$
BEGIN
  IF NEW.* IS DISTINCT FROM OLD.* THEN
    RAISE EXCEPTION
      'lancamento contabil nao pode ser alterado: o razao e append-only. Estorne com um lancamento inverso.'
      USING ERRCODE = '0A000';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint

CREATE TRIGGER razao_imutavel
  BEFORE UPDATE ON "finance_entries"
  FOR EACH ROW EXECUTE FUNCTION nexora_finance_cabecalho_imutavel();
--> statement-breakpoint

CREATE TRIGGER razao_imutavel_delete
  BEFORE DELETE ON "finance_entries"
  FOR EACH ROW EXECUTE FUNCTION nexora_finance_razao_imutavel();
--> statement-breakpoint

CREATE TRIGGER razao_linha_imutavel
  BEFORE UPDATE OR DELETE ON "finance_entry_lines"
  FOR EACH ROW EXECUTE FUNCTION nexora_finance_razao_imutavel();
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- Isolamento multiempresa: a segunda barreira
-- ---------------------------------------------------------------------------

ALTER TABLE "finance_accounts" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "finance_accounts" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "finance_accounts"
  USING (company_id = nexora_current_company())
  WITH CHECK (company_id = nexora_current_company());
--> statement-breakpoint

ALTER TABLE "finance_cost_centers" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "finance_cost_centers" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "finance_cost_centers"
  USING (company_id = nexora_current_company())
  WITH CHECK (company_id = nexora_current_company());
--> statement-breakpoint

ALTER TABLE "finance_entries" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "finance_entries" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "finance_entries"
  USING (company_id = nexora_current_company())
  WITH CHECK (company_id = nexora_current_company());
--> statement-breakpoint

ALTER TABLE "finance_entry_lines" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "finance_entry_lines" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "finance_entry_lines"
  USING (company_id = nexora_current_company())
  WITH CHECK (company_id = nexora_current_company());
--> statement-breakpoint

CREATE TRIGGER touch_updated BEFORE UPDATE ON "finance_accounts"
  FOR EACH ROW EXECUTE FUNCTION nexora_touch_updated();
--> statement-breakpoint
CREATE TRIGGER touch_updated BEFORE UPDATE ON "finance_cost_centers"
  FOR EACH ROW EXECUTE FUNCTION nexora_touch_updated();
