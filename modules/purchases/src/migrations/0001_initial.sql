-- Compras: cotacao, pedido e recebimento.
--
-- UM documento com STATUS para a cotacao e o pedido, como em Vendas - cotacao e
-- pedido sao o mesmo papel em momentos diferentes da conversa com o fornecedor,
-- e separa-los obrigaria a copiar itens a cada avanco, que e onde os dados
-- divergem.
--
-- O RECEBIMENTO, porem, e uma tabela propria, e essa e a diferenca estrutural
-- em relacao a Vendas: a venda sai de uma vez, e a compra chega em remessas. Um
-- pedido de cem caixas pode chegar em quarenta, trinta e trinta, em datas
-- diferentes, com notas diferentes do fornecedor. Guardar isso como colunas no
-- pedido - "quantidade recebida", "data do recebimento" - responderia "quanto
-- ja chegou" e nao responderia "quando, em qual nota, e a que custo", que sao
-- as perguntas do dia em que o fornecedor cobra o que nao entregou.
--
-- ONDE MORAM AS DESPESAS, e por que:
--
-- Frete, seguro e despesa acessoria aparecem nas DUAS tabelas, e significam
-- coisas diferentes. No pedido sao o que foi NEGOCIADO - previsao, que compoe o
-- total previsto e nada mais. No recebimento sao o que a nota do fornecedor de
-- fato cobrou, e sao ESSES que entram no custo da mercadoria e no titulo a
-- pagar. A alternativa - ratear o frete do pedido - obrigaria a decidir quanto
-- do frete cabe a uma remessa que ainda nao chegou, e o numero so existe depois
-- que ela chega.

-- ---------------------------------------------------------------------------
-- O documento: cotacao e pedido
-- ---------------------------------------------------------------------------
CREATE TABLE "purchase_orders" (
  "id"           uuid PRIMARY KEY NOT NULL,
  "company_id"   uuid NOT NULL REFERENCES "companies"("id"),
  "branch_id"    uuid NOT NULL REFERENCES "branches"("id"),

  -- Duas numeracoes, e nao uma. A cotacao recebe numero ao nascer; o numero de
  -- PEDIDO so e emitido quando ela vira pedido. Uma numeracao so faria toda
  -- cotacao descartada queimar um numero da serie de pedidos, e a serie de
  -- pedido de compra e a que o fornecedor cita ao telefone.
  "quote_number" text,
  "order_number" text,

  -- O fornecedor, do modulo Cadastros.
  "supplier_id"  uuid NOT NULL,
  -- Quem comprou. Usuario do sistema: o historico e dele.
  "buyer_id"     uuid,

  -- `quote`, `ordered`, `partially_received`, `received`, `cancelled`.
  "status"       varchar(20) NOT NULL DEFAULT 'quote',

  -- Para onde a mercadoria vai. Escolhido no documento porque quem compra
  -- precisa saber para qual deposito esta pedindo ANTES de fechar; cada
  -- recebimento pode redireciona-la, e por isso o deposito se repete la.
  "warehouse_id" uuid,

  -- A condicao de pagamento, na notacao que o comprador usa: "30/60/90".
  -- Texto, e nao tabela de condicoes: uma tabela seria mais uma tela para
  -- manter, e este formato cabe num campo que qualquer comprador le.
  "payment_terms" text,
  -- Previsao de entrega combinada com o fornecedor.
  "expected_at"  date,

  -- Os valores PREVISTOS. O que vale para o custo e para o passivo e o que
  -- vier no recebimento; ver a nota no topo do arquivo.
  "items_total"  numeric(18,6) NOT NULL DEFAULT 0,
  "discount"     numeric(18,6) NOT NULL DEFAULT 0,
  "freight"      numeric(18,6) NOT NULL DEFAULT 0,
  "insurance"    numeric(18,6) NOT NULL DEFAULT 0,
  "other_costs"  numeric(18,6) NOT NULL DEFAULT 0,
  "total"        numeric(18,6) NOT NULL DEFAULT 0,

  "notes"        text,
  "issued_at"    timestamptz NOT NULL DEFAULT now(),
  "ordered_at"   timestamptz,
  "closed_at"    timestamptz,
  "created_at"   timestamptz NOT NULL DEFAULT now(),
  "updated_at"   timestamptz NOT NULL DEFAULT now(),
  "created_by"   uuid,
  "updated_by"   uuid,

  CONSTRAINT "purchase_orders_status_check"
    CHECK ("status" IN ('quote', 'ordered', 'partially_received', 'received', 'cancelled')),
  CONSTRAINT "purchase_orders_valores_check"
    CHECK ("discount" >= 0 AND "freight" >= 0 AND "insurance" >= 0 AND "other_costs" >= 0),

  -- Chave COMPOSTA com o `company_id`, e nao a chave comum. A comum garantiria
  -- que o fornecedor existe, nao que ele e da mesma empresa - e um pedido da
  -- Acme apontando para o fornecedor da Globex passa pela Row Level Security,
  -- porque a linha apontada esta no escopo certo dela e a conferencia de chave
  -- estrangeira roda como dono da tabela, por fora da policy. Este e o defeito
  -- 1 do CLAUDE.md, esquecido tres vezes em fases anteriores.
  CONSTRAINT "purchase_orders_fornecedor_fk"
    FOREIGN KEY ("company_id", "supplier_id")
    REFERENCES "registry_partners" ("company_id", "id"),
  CONSTRAINT "purchase_orders_deposito_fk"
    FOREIGN KEY ("company_id", "warehouse_id")
    REFERENCES "inventory_warehouses" ("company_id", "id"),
  CONSTRAINT "purchase_orders_filial_fk"
    FOREIGN KEY ("company_id", "branch_id")
    REFERENCES "branches" ("company_id", "id"),

  CONSTRAINT "uq_purchase_order_por_empresa" UNIQUE ("company_id", "id")
);
--> statement-breakpoint

CREATE UNIQUE INDEX "uq_purchase_order_numero"
  ON "purchase_orders" ("company_id", "order_number")
  WHERE "order_number" IS NOT NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX "uq_purchase_quote_numero"
  ON "purchase_orders" ("company_id", "quote_number")
  WHERE "quote_number" IS NOT NULL;
--> statement-breakpoint

CREATE INDEX "ix_purchase_orders_fornecedor"
  ON "purchase_orders" ("company_id", "supplier_id", "issued_at" DESC);
--> statement-breakpoint
CREATE INDEX "ix_purchase_orders_status"
  ON "purchase_orders" ("company_id", "status", "issued_at" DESC);
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- O item pedido
-- ---------------------------------------------------------------------------
--
-- `received_quantity` e mantida pelo GATILHO, e recalculada do zero a cada
-- recebimento. Nao pela aplicacao: uma rota nova que esquecesse de somar faria
-- este numero divergir das linhas de recebimento, e ninguem saberia qual dos
-- dois esta certo - os dois teriam sido escritos pela mesma aplicacao que errou
-- (CLAUDE.md, defeito 4). Recalcular do zero, e nao somar o delta: incrementar
-- e mais rapido e erra em silencio quando uma linha entra por um caminho que o
-- gatilho nao viu.
CREATE TABLE "purchase_order_items" (
  "id"           uuid PRIMARY KEY NOT NULL,
  "company_id"   uuid NOT NULL REFERENCES "companies"("id"),
  "order_id"     uuid NOT NULL,
  "product_id"   uuid NOT NULL,
  "description"  text NOT NULL,
  "unit_code"    varchar(6) NOT NULL DEFAULT 'UN',
  "quantity"     numeric(18,6) NOT NULL,
  "unit_price"   numeric(18,6) NOT NULL,
  "discount"     numeric(18,6) NOT NULL DEFAULT 0,
  "total"        numeric(18,6) NOT NULL,
  "received_quantity" numeric(18,6) NOT NULL DEFAULT 0,
  "created_at"   timestamptz NOT NULL DEFAULT now(),
  "updated_at"   timestamptz NOT NULL DEFAULT now(),
  "created_by"   uuid,
  "updated_by"   uuid,

  CONSTRAINT "purchase_order_items_quantity_check" CHECK ("quantity" > 0),
  CONSTRAINT "purchase_order_items_preco_check"
    CHECK ("unit_price" >= 0 AND "discount" >= 0),
  -- Receber mais do que foi pedido e recusado pelo BANCO, e nao apenas pela
  -- aplicacao. O fornecedor que manda a mais e caso real, e a resposta certa e
  -- outro pedido - nao um numero que ninguem combinou entrando no estoque em
  -- silencio.
  CONSTRAINT "purchase_order_items_recebido_check"
    CHECK ("received_quantity" >= 0 AND "received_quantity" <= "quantity"),

  CONSTRAINT "purchase_order_items_pedido_fk"
    FOREIGN KEY ("company_id", "order_id")
    REFERENCES "purchase_orders" ("company_id", "id") ON DELETE CASCADE,
  CONSTRAINT "purchase_order_items_produto_fk"
    FOREIGN KEY ("company_id", "product_id")
    REFERENCES "registry_products" ("company_id", "id"),

  -- Com o `order_id` dentro da chave: e ela que permite ao recebimento provar,
  -- pelo banco, que a linha recebida pertence ao pedido que ele diz receber.
  CONSTRAINT "uq_purchase_order_item_por_pedido" UNIQUE ("company_id", "order_id", "id")
);
--> statement-breakpoint

CREATE INDEX "ix_purchase_order_items_pedido"
  ON "purchase_order_items" ("company_id", "order_id");
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- As transicoes de status
-- ---------------------------------------------------------------------------
--
-- A auditoria do kernel ja registra quem fez o que; esta tabela existe para a
-- TELA. "Quem cancelou este pedido, quando, e por que" e pergunta do dia a dia,
-- e responde-la varrendo a auditoria da empresa inteira e caro - ninguem faz.
CREATE TABLE "purchase_order_events" (
  "id"           uuid PRIMARY KEY NOT NULL,
  "company_id"   uuid NOT NULL REFERENCES "companies"("id"),
  "order_id"     uuid NOT NULL,
  "from_status"  varchar(20),
  "to_status"    varchar(20) NOT NULL,
  "reason"       text,
  "occurred_at"  timestamptz NOT NULL DEFAULT now(),
  "created_by"   uuid,

  CONSTRAINT "purchase_order_events_pedido_fk"
    FOREIGN KEY ("company_id", "order_id")
    REFERENCES "purchase_orders" ("company_id", "id") ON DELETE CASCADE
);
--> statement-breakpoint

CREATE INDEX "ix_purchase_order_events_pedido"
  ON "purchase_order_events" ("company_id", "order_id", "occurred_at");
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- O recebimento
-- ---------------------------------------------------------------------------
--
-- Uma remessa que chegou: a data, a nota do fornecedor, o deposito em que
-- entrou e as despesas que aquela nota cobrou. E deste documento que sai a
-- entrada no estoque e o titulo a pagar - nao do pedido, que e previsao.
CREATE TABLE "purchase_receipts" (
  "id"           uuid PRIMARY KEY NOT NULL,
  "company_id"   uuid NOT NULL REFERENCES "companies"("id"),
  "order_id"     uuid NOT NULL,
  "branch_id"    uuid NOT NULL,
  "warehouse_id" uuid NOT NULL,

  "receipt_number" text NOT NULL,
  -- O numero da nota do fornecedor. Texto livre porque ate o Fiscal existir
  -- (Fase 11) ele e digitado do papel, e uma validacao inventada aqui recusaria
  -- notas legitimas.
  "supplier_document" text,

  "received_at"  timestamptz NOT NULL DEFAULT now(),

  -- As despesas REAIS desta remessa. Sao estas que entram no custo.
  "freight"      numeric(18,6) NOT NULL DEFAULT 0,
  "insurance"    numeric(18,6) NOT NULL DEFAULT 0,
  "other_costs"  numeric(18,6) NOT NULL DEFAULT 0,
  "discount"     numeric(18,6) NOT NULL DEFAULT 0,

  "items_total"  numeric(18,6) NOT NULL DEFAULT 0,
  "total"        numeric(18,6) NOT NULL DEFAULT 0,

  -- Quando a mercadoria de fato entrou no livro de estoque. `null` = registrado
  -- e ainda nao aplicado, o que acontece se a entrada for recusada. Mesma
  -- razao do `stock_applied_at` de Vendas: sem a coluna, a retomada so
  -- existiria consertando no banco.
  "stock_applied_at" timestamptz,

  "notes"        text,
  "created_at"   timestamptz NOT NULL DEFAULT now(),
  "updated_at"   timestamptz NOT NULL DEFAULT now(),
  "created_by"   uuid,
  "updated_by"   uuid,

  CONSTRAINT "purchase_receipts_valores_check"
    CHECK ("freight" >= 0 AND "insurance" >= 0 AND "other_costs" >= 0 AND "discount" >= 0),

  CONSTRAINT "purchase_receipts_pedido_fk"
    FOREIGN KEY ("company_id", "order_id")
    REFERENCES "purchase_orders" ("company_id", "id"),
  CONSTRAINT "purchase_receipts_deposito_fk"
    FOREIGN KEY ("company_id", "warehouse_id")
    REFERENCES "inventory_warehouses" ("company_id", "id"),
  CONSTRAINT "purchase_receipts_filial_fk"
    FOREIGN KEY ("company_id", "branch_id")
    REFERENCES "branches" ("company_id", "id"),

  CONSTRAINT "uq_purchase_receipt_por_empresa" UNIQUE ("company_id", "id"),
  -- Com o `order_id`: e ela que amarra as LINHAS do recebimento ao mesmo
  -- pedido do cabecalho, pelo banco.
  CONSTRAINT "uq_purchase_receipt_por_pedido" UNIQUE ("company_id", "id", "order_id")
);
--> statement-breakpoint

CREATE UNIQUE INDEX "uq_purchase_receipt_numero"
  ON "purchase_receipts" ("company_id", "receipt_number");
--> statement-breakpoint
CREATE INDEX "ix_purchase_receipts_pedido"
  ON "purchase_receipts" ("company_id", "order_id", "received_at" DESC);
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- As linhas do recebimento
-- ---------------------------------------------------------------------------
--
-- `unit_cost` e o custo de AQUISICAO ja rateado - a mercadoria mais a parte que
-- coube a esta linha do frete, do seguro e da despesa, menos a do desconto. E
-- ele que vai para o livro de estoque e forma o custo medio. Guardado aqui, e
-- nao recalculado na leitura, porque o rateio depende das outras linhas da
-- MESMA remessa: recalcula-lo depois exigiria refazer a remessa inteira, e um
-- recebimento corrigido no futuro reescreveria o custo de um estoque que ja foi
-- consumido.
CREATE TABLE "purchase_receipt_items" (
  "id"           uuid PRIMARY KEY NOT NULL,
  "company_id"   uuid NOT NULL REFERENCES "companies"("id"),
  "receipt_id"   uuid NOT NULL,
  -- Repetido do cabecalho de proposito: e o que permite a chave composta abaixo
  -- provar, sem consulta nenhuma, que a linha recebida pertence ao pedido que o
  -- recebimento diz receber.
  "order_id"     uuid NOT NULL,
  "order_item_id" uuid NOT NULL,
  "product_id"   uuid NOT NULL,

  "quantity"     numeric(18,6) NOT NULL,
  "unit_cost"    numeric(18,6) NOT NULL,
  "total_cost"   numeric(18,6) NOT NULL,

  "created_at"   timestamptz NOT NULL DEFAULT now(),
  "updated_at"   timestamptz NOT NULL DEFAULT now(),
  "created_by"   uuid,
  "updated_by"   uuid,

  CONSTRAINT "purchase_receipt_items_quantity_check" CHECK ("quantity" > 0),
  CONSTRAINT "purchase_receipt_items_custo_check"
    CHECK ("unit_cost" >= 0 AND "total_cost" >= 0),

  -- Tres chaves compostas, e cada uma fecha um buraco diferente:
  --   1. a linha e do recebimento, e do mesmo pedido que ele;
  --   2. o item pedido e do mesmo pedido;
  --   3. o produto e da mesma empresa.
  -- Sem a segunda, um recebimento do pedido A poderia dar baixa num item do
  -- pedido B da mesma empresa - a Row Level Security nao pega, porque as duas
  -- linhas estao no escopo certo.
  CONSTRAINT "purchase_receipt_items_recebimento_fk"
    FOREIGN KEY ("company_id", "receipt_id", "order_id")
    REFERENCES "purchase_receipts" ("company_id", "id", "order_id") ON DELETE CASCADE,
  CONSTRAINT "purchase_receipt_items_item_fk"
    FOREIGN KEY ("company_id", "order_id", "order_item_id")
    REFERENCES "purchase_order_items" ("company_id", "order_id", "id"),
  CONSTRAINT "purchase_receipt_items_produto_fk"
    FOREIGN KEY ("company_id", "product_id")
    REFERENCES "registry_products" ("company_id", "id")
);
--> statement-breakpoint

CREATE INDEX "ix_purchase_receipt_items_recebimento"
  ON "purchase_receipt_items" ("company_id", "receipt_id");
--> statement-breakpoint
CREATE INDEX "ix_purchase_receipt_items_item"
  ON "purchase_receipt_items" ("company_id", "order_item_id");
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- O recebimento e imutavel
-- ---------------------------------------------------------------------------
--
-- Uma linha de recebimento moveu estoque e virou passivo. Edita-la depois
-- mudaria o custo de uma mercadoria que talvez ja tenha sido vendida, e o
-- historico do produto passaria a mentir sobre o que aconteceu. O caminho de
-- volta e uma devolucao ao fornecedor - um fato NOVO, com data propria -, e nao
-- a reescrita do fato antigo. E a mesma decisao do livro de estoque.
CREATE OR REPLACE FUNCTION nexora_purchases_recebimento_imutavel() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION
    'linha de recebimento nao pode ser % : ela ja virou estoque e passivo. Registre uma devolucao.',
    lower(TG_OP);
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint

CREATE TRIGGER recebimento_imutavel
  BEFORE UPDATE OR DELETE ON "purchase_receipt_items"
  FOR EACH ROW EXECUTE FUNCTION nexora_purchases_recebimento_imutavel();
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- O recebido, mantido pelo gatilho
-- ---------------------------------------------------------------------------
--
-- Duas coisas derivadas, e as duas ficam aqui: quanto ja chegou de cada item, e
-- em que estado isso deixa o pedido. Nenhuma das duas e escrita pela aplicacao.
--
-- O SELECT recalcula do ZERO - `SUM` sobre as linhas do item - em vez de somar
-- `NEW.quantity` ao que ja havia. Incrementar e mais rapido e erra em silencio
-- quando uma linha entra por um caminho que o gatilho nao viu; recalcular custa
-- uma consulta indexada e nao tem esse modo de falha.
--
-- O status so e tocado quando o pedido esta em um dos estados de recebimento ou
-- em `ordered`. Uma cotacao nao vira "recebida" por causa de uma linha, e um
-- pedido CANCELADO nao volta a viver porque alguem registrou a remessa que
-- chegou depois do cancelamento - esse caso existe, e o desfecho certo e o
-- pedido continuar cancelado com o estoque tendo entrado.
CREATE OR REPLACE FUNCTION nexora_purchases_aplicar_recebido() RETURNS trigger AS $$
DECLARE
  linha    record;
  pedido   uuid;
  empresa  uuid;
  pendente numeric(18,6);
  recebido numeric(18,6);
BEGIN
  linha := COALESCE(NEW, OLD);
  pedido := linha.order_id;
  empresa := linha.company_id;

  UPDATE purchase_order_items i
  SET received_quantity = COALESCE((
        SELECT SUM(ri.quantity)
        FROM purchase_receipt_items ri
        WHERE ri.company_id = i.company_id AND ri.order_item_id = i.id
      ), 0),
      updated_at = now()
  WHERE i.company_id = empresa AND i.id = linha.order_item_id;

  -- Quanto falta no pedido inteiro, e quanto ja chegou. As duas perguntas numa
  -- consulta so: `pendente = 0` e recebido por completo, `recebido > 0` e
  -- parcial, e os dois zeros significam que nada chegou.
  SELECT COALESCE(SUM(i.quantity - i.received_quantity), 0), COALESCE(SUM(i.received_quantity), 0)
    INTO pendente, recebido
    FROM purchase_order_items i
   WHERE i.company_id = empresa AND i.order_id = pedido;

  UPDATE purchase_orders o
     SET status = CASE
           WHEN pendente = 0 THEN 'received'
           WHEN recebido > 0 THEN 'partially_received'
           ELSE 'ordered'
         END,
         closed_at = CASE WHEN pendente = 0 THEN now() ELSE NULL END,
         updated_at = now()
   WHERE o.company_id = empresa
     AND o.id = pedido
     AND o.status IN ('ordered', 'partially_received', 'received');

  RETURN NULL;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint

CREATE TRIGGER aplicar_recebido
  AFTER INSERT OR UPDATE OR DELETE ON "purchase_receipt_items"
  FOR EACH ROW EXECUTE FUNCTION nexora_purchases_aplicar_recebido();
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- Row Level Security nas cinco
-- ---------------------------------------------------------------------------
ALTER TABLE "purchase_orders" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "purchase_orders" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "purchase_orders"
  USING (company_id = nexora_current_company())
  WITH CHECK (company_id = nexora_current_company());
--> statement-breakpoint

ALTER TABLE "purchase_order_items" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "purchase_order_items" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "purchase_order_items"
  USING (company_id = nexora_current_company())
  WITH CHECK (company_id = nexora_current_company());
--> statement-breakpoint

ALTER TABLE "purchase_order_events" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "purchase_order_events" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "purchase_order_events"
  USING (company_id = nexora_current_company())
  WITH CHECK (company_id = nexora_current_company());
--> statement-breakpoint

ALTER TABLE "purchase_receipts" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "purchase_receipts" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "purchase_receipts"
  USING (company_id = nexora_current_company())
  WITH CHECK (company_id = nexora_current_company());
--> statement-breakpoint

ALTER TABLE "purchase_receipt_items" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "purchase_receipt_items" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "purchase_receipt_items"
  USING (company_id = nexora_current_company())
  WITH CHECK (company_id = nexora_current_company());
--> statement-breakpoint

CREATE TRIGGER touch_updated BEFORE UPDATE ON "purchase_orders"
  FOR EACH ROW EXECUTE FUNCTION nexora_touch_updated();
--> statement-breakpoint
CREATE TRIGGER touch_updated BEFORE UPDATE ON "purchase_order_items"
  FOR EACH ROW EXECUTE FUNCTION nexora_touch_updated();
--> statement-breakpoint
CREATE TRIGGER touch_updated BEFORE UPDATE ON "purchase_receipts"
  FOR EACH ROW EXECUTE FUNCTION nexora_touch_updated();
