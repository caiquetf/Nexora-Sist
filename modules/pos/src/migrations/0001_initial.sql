-- PDV: terminal, sessao de caixa, movimento de gaveta e pagamento.
--
-- O que este modulo NAO tem e uma tabela de venda. Uma venda de balcao e uma
-- venda: guarda-la aqui criaria dois lugares para responder "quanto vendi
-- hoje", e no dia em que os dois discordassem ninguem saberia qual esta certo -
-- o defeito 4 do CLAUDE.md, em escala de faturamento. O PDV cria o documento
-- pelo modulo de Vendas, por porta, e guarda so o que e dele: de qual sessao a
-- venda saiu, e como ela foi paga.
--
-- A forma de pagamento e do PDV porque e ela que responde a pergunta do
-- fechamento - "quanto entrou EM DINHEIRO nesta gaveta" -, e essa pergunta nao
-- existe fora do balcao: uma venda a prazo do vendedor externo vira titulo, e o
-- Financeiro ja a responde.

-- ---------------------------------------------------------------------------
-- O terminal
-- ---------------------------------------------------------------------------
--
-- O ponto de venda fisico: "Caixa 1", "Balcao da padaria". Existe como cadastro
-- porque a conferencia e POR TERMINAL - duas gavetas no mesmo balcao sao dois
-- caixas, com dois fundos de troco e duas contagens, e somá-las esconderia a
-- diferenca de uma dentro da outra.
CREATE TABLE "pos_terminals" (
  "id"           uuid PRIMARY KEY NOT NULL,
  "company_id"   uuid NOT NULL REFERENCES "companies"("id"),
  "branch_id"    uuid NOT NULL,
  "code"         varchar(20) NOT NULL,
  "name"         text NOT NULL,
  -- De qual deposito a mercadoria vendida no balcao sai. Sem ele, cada venda
  -- precisaria escolher - e ninguem escolhe deposito com o cliente na frente.
  "warehouse_id" uuid,
  "is_active"    boolean NOT NULL DEFAULT true,
  "created_at"   timestamptz NOT NULL DEFAULT now(),
  "updated_at"   timestamptz NOT NULL DEFAULT now(),
  "created_by"   uuid,
  "updated_by"   uuid,
  "deleted_at"   timestamptz,

  CONSTRAINT "pos_terminals_filial_fk"
    FOREIGN KEY ("company_id", "branch_id")
    REFERENCES "branches" ("company_id", "id"),
  CONSTRAINT "pos_terminals_deposito_fk"
    FOREIGN KEY ("company_id", "warehouse_id")
    REFERENCES "inventory_warehouses" ("company_id", "id"),

  CONSTRAINT "uq_pos_terminal_por_empresa" UNIQUE ("company_id", "id")
);
--> statement-breakpoint

-- O codigo e unico por FILIAL, e nao por empresa: "Caixa 1" existe em cada
-- loja, e exigir codigo unico na rede obrigaria a inventar "CX1-LOJA2".
CREATE UNIQUE INDEX "uq_pos_terminal_codigo"
  ON "pos_terminals" ("company_id", "branch_id", "code")
  WHERE "deleted_at" IS NULL;
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- A sessao de caixa
-- ---------------------------------------------------------------------------
--
-- O turno de um operador num terminal. Abre com o fundo de troco contado,
-- recebe movimento, e fecha com a gaveta contada de novo.
--
-- Os valores apurados no fechamento sao gravados como FATO HISTORICO daquele
-- turno - o esperado, o contado e a diferenca do dia em que a gaveta foi
-- conferida. Recalcular o esperado na leitura, meses depois, produziria um
-- numero diferente se qualquer movimento fosse corrigido - e a conferencia
-- assinada pelo operador deixaria de existir.
CREATE TABLE "pos_sessions" (
  "id"           uuid PRIMARY KEY NOT NULL,
  "company_id"   uuid NOT NULL REFERENCES "companies"("id"),
  "branch_id"    uuid NOT NULL,
  "terminal_id"  uuid NOT NULL,
  "number"       text NOT NULL,

  -- Quem abriu, e quem fechou. Podem ser pessoas diferentes: a troca de turno
  -- no meio do dia e o caso normal, e o supervisor fecha o caixa do operador
  -- que ja foi embora.
  "opened_by"    uuid NOT NULL,
  "closed_by"    uuid,

  "status"       varchar(10) NOT NULL DEFAULT 'open',
  "opened_at"    timestamptz NOT NULL DEFAULT now(),
  "closed_at"    timestamptz,

  "opening_amount" numeric(18,6) NOT NULL DEFAULT 0,

  -- Apurados no fechamento. Nulos enquanto a sessao esta aberta - e `null` diz
  -- "ainda nao conferido", enquanto zero diria "conferido e bateu". Uma sessao
  -- aberta com diferenca zero passaria por caixa fechado certinho num relatorio
  -- de fim de dia.
  "expected_amount"   numeric(18,6),
  "counted_amount"    numeric(18,6),
  "difference_amount" numeric(18,6),
  "difference_reason" text,

  "notes"        text,
  "created_at"   timestamptz NOT NULL DEFAULT now(),
  "updated_at"   timestamptz NOT NULL DEFAULT now(),
  "created_by"   uuid,
  "updated_by"   uuid,

  CONSTRAINT "pos_sessions_status_check" CHECK ("status" IN ('open', 'closed')),
  CONSTRAINT "pos_sessions_abertura_check" CHECK ("opening_amount" >= 0),
  -- Fechada tem contagem; aberta nao tem. Sem isto, uma sessao poderia ficar
  -- fechada sem conferencia nenhuma - que e o mesmo que nao ter fechado.
  CONSTRAINT "pos_sessions_fechamento_check" CHECK (
    ("status" = 'open'  AND "closed_at" IS NULL AND "counted_amount" IS NULL) OR
    ("status" = 'closed' AND "closed_at" IS NOT NULL AND "counted_amount" IS NOT NULL)
  ),

  CONSTRAINT "pos_sessions_terminal_fk"
    FOREIGN KEY ("company_id", "terminal_id")
    REFERENCES "pos_terminals" ("company_id", "id"),
  CONSTRAINT "pos_sessions_filial_fk"
    FOREIGN KEY ("company_id", "branch_id")
    REFERENCES "branches" ("company_id", "id"),

  CONSTRAINT "uq_pos_session_por_empresa" UNIQUE ("company_id", "id")
);
--> statement-breakpoint

-- A numeracao e por FILIAL, e a unicidade tambem.
--
-- `allocateNumber` sequencia por (empresa, serie, filial): cada filial comeca
-- em 1. Um indice unico por (empresa, numero) faria a primeira sessao da
-- segunda loja colidir com a primeira da matriz - e o rollback desfaz o
-- incremento da sequencia, entao a filial ficaria travada PARA SEMPRE, sem
-- conseguir abrir caixa. Foi exatamente o que a revisao da Fase 9 encontrou em
-- tres modulos; aqui ja nasce certo.
CREATE UNIQUE INDEX "uq_pos_session_numero"
  ON "pos_sessions" ("company_id", "branch_id", "number");
--> statement-breakpoint

-- UMA sessao aberta por terminal, garantido pelo BANCO.
--
-- Indice unico parcial, e nao uma leitura seguida de escrita: dois pedidos de
-- abertura simultaneos - o operador clicando duas vezes, ou dois turnos se
-- atropelando - leriam os dois "nao ha sessao aberta" e criariam duas. A partir
-- dali as vendas se dividiriam entre duas gavetas do mesmo caixa, e nenhuma das
-- duas fecharia.
CREATE UNIQUE INDEX "uq_pos_sessao_aberta_por_terminal"
  ON "pos_sessions" ("company_id", "terminal_id")
  WHERE "status" = 'open';
--> statement-breakpoint

CREATE INDEX "ix_pos_sessions_terminal"
  ON "pos_sessions" ("company_id", "terminal_id", "opened_at" DESC);
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- O movimento de gaveta: sangria e suprimento
-- ---------------------------------------------------------------------------
--
-- Append-only, como o livro de estoque. Uma sangria registrada e um fato: o
-- dinheiro saiu da gaveta e foi para algum lugar. Edita-la depois mudaria a
-- conferencia de um turno que ja foi assinado - e o caminho de volta e um
-- movimento NOVO, no sentido contrario, com data propria.
CREATE TABLE "pos_cash_movements" (
  "id"           uuid PRIMARY KEY NOT NULL,
  "company_id"   uuid NOT NULL REFERENCES "companies"("id"),
  "session_id"   uuid NOT NULL,
  -- `withdrawal` (sangria) ou `supply` (suprimento). O sentido esta no NOME, e
  -- o valor e sempre positivo: valor com sinal e a origem classica do movimento
  -- que some da soma.
  "kind"         varchar(12) NOT NULL,
  "amount"       numeric(18,6) NOT NULL,
  "reason"       text NOT NULL,
  "occurred_at"  timestamptz NOT NULL DEFAULT now(),
  "created_at"   timestamptz NOT NULL DEFAULT now(),
  "created_by"   uuid,

  CONSTRAINT "pos_cash_movements_kind_check" CHECK ("kind" IN ('withdrawal', 'supply')),
  CONSTRAINT "pos_cash_movements_amount_check" CHECK ("amount" > 0),
  CONSTRAINT "pos_cash_movements_sessao_fk"
    FOREIGN KEY ("company_id", "session_id")
    REFERENCES "pos_sessions" ("company_id", "id")
);
--> statement-breakpoint

CREATE INDEX "ix_pos_cash_movements_sessao"
  ON "pos_cash_movements" ("company_id", "session_id", "occurred_at");
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- O pagamento
-- ---------------------------------------------------------------------------
--
-- Como cada venda de balcao foi paga. Uma venda pode ter varias linhas - metade
-- no cartao, metade em dinheiro -, e e por isso que e tabela e nao coluna.
--
-- `sale_id` aponta para o documento do modulo de VENDAS. A chave e composta com
-- o `company_id`, como toda referencia entre tabelas com escopo: a chave comum
-- garantiria que a venda existe, nao que ela e da mesma empresa.
CREATE TABLE "pos_payments" (
  "id"           uuid PRIMARY KEY NOT NULL,
  "company_id"   uuid NOT NULL REFERENCES "companies"("id"),
  "session_id"   uuid NOT NULL,
  "sale_id"      uuid NOT NULL,
  -- `cash`, `debit`, `credit`, `pix`, `voucher`, `other`.
  "method"       varchar(12) NOT NULL,
  "amount"       numeric(18,6) NOT NULL,
  -- O troco devolvido nesta venda. Sai da gaveta e NAO e sangria: sem esta
  -- coluna, a conferencia fecharia com falta exatamente igual ao troco do dia.
  "change_amount" numeric(18,6) NOT NULL DEFAULT 0,
  -- Autorizacao do cartao, id da transacao pix: o que o operador precisa citar
  -- quando a operadora contesta. Texto livre ate o Fiscal existir.
  "authorization" text,
  "occurred_at"  timestamptz NOT NULL DEFAULT now(),
  "created_at"   timestamptz NOT NULL DEFAULT now(),
  "created_by"   uuid,

  CONSTRAINT "pos_payments_method_check"
    CHECK ("method" IN ('cash', 'debit', 'credit', 'pix', 'voucher', 'other')),
  CONSTRAINT "pos_payments_amount_check" CHECK ("amount" > 0 AND "change_amount" >= 0),
  -- So o dinheiro devolve troco. Um cartao com troco seria uma sangria
  -- silenciosa que nao aparece em movimento nenhum, e o banco recusa.
  CONSTRAINT "pos_payments_troco_check"
    CHECK ("change_amount" = 0 OR "method" = 'cash'),

  CONSTRAINT "pos_payments_sessao_fk"
    FOREIGN KEY ("company_id", "session_id")
    REFERENCES "pos_sessions" ("company_id", "id"),
  CONSTRAINT "pos_payments_venda_fk"
    FOREIGN KEY ("company_id", "sale_id")
    REFERENCES "sales_orders" ("company_id", "id")
);
--> statement-breakpoint

CREATE INDEX "ix_pos_payments_sessao"
  ON "pos_payments" ("company_id", "session_id", "occurred_at");
--> statement-breakpoint
CREATE INDEX "ix_pos_payments_venda"
  ON "pos_payments" ("company_id", "sale_id");
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- A gaveta fechada nao recebe mais nada
-- ---------------------------------------------------------------------------
--
-- Movimento e pagamento so entram em sessao ABERTA. Conferido no banco, e nao
-- so na aplicacao: uma venda que chegasse atrasada numa sessao ja fechada
-- mudaria o esperado de um turno cuja diferenca ja foi apurada e assinada - e o
-- numero que o operador conferiu deixaria de ser o numero que o sistema mostra.
CREATE OR REPLACE FUNCTION nexora_pos_exigir_sessao_aberta() RETURNS trigger AS $$
DECLARE
  situacao text;
BEGIN
  SELECT s.status INTO situacao
    FROM pos_sessions s
   WHERE s.company_id = NEW.company_id AND s.id = NEW.session_id;

  IF situacao IS DISTINCT FROM 'open' THEN
    RAISE EXCEPTION
      'a sessao de caixa % nao esta aberta: nao recebe movimento nem pagamento.',
      NEW.session_id;
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint

CREATE TRIGGER exigir_sessao_aberta
  BEFORE INSERT ON "pos_cash_movements"
  FOR EACH ROW EXECUTE FUNCTION nexora_pos_exigir_sessao_aberta();
--> statement-breakpoint
CREATE TRIGGER exigir_sessao_aberta
  BEFORE INSERT ON "pos_payments"
  FOR EACH ROW EXECUTE FUNCTION nexora_pos_exigir_sessao_aberta();
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- O movimento e o pagamento sao imutaveis
-- ---------------------------------------------------------------------------
--
-- Os dois entraram na conferencia de um turno. Edita-los depois mudaria um
-- numero que alguem ja assinou, e o caminho de volta e um fato NOVO - uma
-- sangria que corrige um suprimento errado, uma devolucao que estorna a venda.
-- E a mesma decisao do livro de estoque e do recebimento de compra.
CREATE OR REPLACE FUNCTION nexora_pos_gaveta_imutavel() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION
    'lancamento de caixa nao pode ser % : ele ja entrou na conferencia do turno. Registre o movimento contrario.',
    lower(TG_OP);
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint

CREATE TRIGGER gaveta_imutavel
  BEFORE UPDATE OR DELETE ON "pos_cash_movements"
  FOR EACH ROW EXECUTE FUNCTION nexora_pos_gaveta_imutavel();
--> statement-breakpoint
CREATE TRIGGER gaveta_imutavel
  BEFORE UPDATE OR DELETE ON "pos_payments"
  FOR EACH ROW EXECUTE FUNCTION nexora_pos_gaveta_imutavel();
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- Row Level Security nas quatro
-- ---------------------------------------------------------------------------
ALTER TABLE "pos_terminals" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "pos_terminals" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "pos_terminals"
  USING (company_id = nexora_current_company())
  WITH CHECK (company_id = nexora_current_company());
--> statement-breakpoint

ALTER TABLE "pos_sessions" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "pos_sessions" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "pos_sessions"
  USING (company_id = nexora_current_company())
  WITH CHECK (company_id = nexora_current_company());
--> statement-breakpoint

ALTER TABLE "pos_cash_movements" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "pos_cash_movements" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "pos_cash_movements"
  USING (company_id = nexora_current_company())
  WITH CHECK (company_id = nexora_current_company());
--> statement-breakpoint

ALTER TABLE "pos_payments" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "pos_payments" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "pos_payments"
  USING (company_id = nexora_current_company())
  WITH CHECK (company_id = nexora_current_company());
--> statement-breakpoint

CREATE TRIGGER touch_updated BEFORE UPDATE ON "pos_terminals"
  FOR EACH ROW EXECUTE FUNCTION nexora_touch_updated();
--> statement-breakpoint
CREATE TRIGGER touch_updated BEFORE UPDATE ON "pos_sessions"
  FOR EACH ROW EXECUTE FUNCTION nexora_touch_updated();
