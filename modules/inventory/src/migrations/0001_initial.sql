-- Estoque: depositos, movimentos e saldo.
--
-- Uma decisao atravessa o arquivo inteiro, e e ela que o criterio de saida da
-- fase cobra: **o saldo e derivado dos movimentos, e quem o mantem e o BANCO**.
--
-- O movimento e o fato: entrou, saiu, foi ajustado. O saldo e uma conta sobre
-- os fatos. Um ERP que grava os dois pela aplicacao acaba, sempre, com os dois
-- discordando - basta uma rota nova que esqueceu de atualizar o saldo, uma
-- transacao que caiu no meio, ou dois pedidos ao mesmo tempo. E quando eles
-- discordam ninguem sabe qual dos dois esta certo, porque os dois foram
-- escritos pela mesma aplicacao que errou.
--
-- Aqui nao ha caminho que escreva saldo. Ha um gatilho no movimento, e o saldo
-- e consequencia. Uma rota futura que insira movimento por outro caminho
-- mantem o saldo correto sem saber que ele existe.

-- Deposito.
--
-- Por FILIAL, e nao por empresa: a loja e o deposito central tem contagens
-- diferentes do mesmo produto, e somar os dois esconde justamente a informacao
-- que faz alguem ir buscar a mercadoria no outro endereco.
CREATE TABLE "inventory_warehouses" (
  "id"          uuid PRIMARY KEY NOT NULL,
  "company_id"  uuid NOT NULL REFERENCES "companies"("id"),
  "branch_id"   uuid NOT NULL REFERENCES "branches"("id"),
  "code"        varchar(16) NOT NULL,
  "name"        text NOT NULL,
  -- O deposito que a operacao usa quando ninguem escolhe. Sem ele, toda venda
  -- no balcao exigiria escolher de onde sai a mercadoria - e a resposta e
  -- sempre a mesma.
  "is_default"  boolean NOT NULL DEFAULT false,
  "is_active"   boolean NOT NULL DEFAULT true,
  "created_at"  timestamptz NOT NULL DEFAULT now(),
  "updated_at"  timestamptz NOT NULL DEFAULT now(),
  "created_by"  uuid,
  "updated_by"  uuid,
  "deleted_at"  timestamptz
);
--> statement-breakpoint

-- A chave que as tabelas abaixo usam para amarrar por empresa. Ver a nota em
-- `inventory_moves`.
ALTER TABLE "inventory_warehouses"
  ADD CONSTRAINT "uq_inventory_warehouse_por_empresa" UNIQUE ("company_id", "id");
--> statement-breakpoint

CREATE UNIQUE INDEX "uq_inventory_warehouse_code"
  ON "inventory_warehouses" ("company_id", "code")
  WHERE "deleted_at" IS NULL;
--> statement-breakpoint

-- Um padrao por filial, no maximo. Dois fariam "de onde sai a mercadoria"
-- depender da ordem da consulta.
CREATE UNIQUE INDEX "uq_inventory_warehouse_default"
  ON "inventory_warehouses" ("company_id", "branch_id")
  WHERE "is_default" AND "deleted_at" IS NULL;
--> statement-breakpoint

-- O LIVRO. Append-only, e o append-only e garantido pelo banco (abaixo).
--
-- Nao ha UPDATE nem DELETE: movimento errado se ESTORNA com outro movimento,
-- que aponta para o original. E o mesmo principio da contabilidade, e existe
-- pela mesma razao: a pergunta "por que o saldo mudou" precisa ter resposta
-- meses depois, e uma linha corrigida em silencio nao deixa resposta nenhuma.
CREATE TABLE "inventory_moves" (
  "id"           uuid PRIMARY KEY NOT NULL,
  "company_id"   uuid NOT NULL REFERENCES "companies"("id"),
  "warehouse_id" uuid NOT NULL,
  -- O produto vem do modulo Cadastros. A chave estrangeira existe porque o
  -- manifesto declara `dependsOn: ["registry"]`: o ciclo de vida do sistema de
  -- modulos ja impede desativar Cadastros com Estoque ativo, entao a dependencia
  -- de DADOS aponta na mesma direcao da dependencia declarada - e nao numa nova.
  "product_id"   uuid NOT NULL,

  -- Seis tipos, e cada um diz o SENTIDO no proprio nome. A alternativa - um
  -- tipo `adjust` que vai para os dois lados - obrigaria a quantidade a
  -- carregar sinal, e quantidade com sinal e a origem classica do movimento
  -- que "some" da soma: um `-5` digitado numa entrada vira saida sem que nada
  -- acuse.
  "kind"         varchar(16) NOT NULL,
  -- SEMPRE positiva. O sinal e do tipo, e nao do numero: quantidade negativa
  -- num campo de quantidade e a origem classica do movimento que "some" da
  -- soma - um `-5` digitado numa entrada vira uma saida sem que nada acuse.
  "quantity"     numeric(18,6) NOT NULL,
  -- Custo unitario da mercadoria que ENTRA. Saida nao carrega custo proprio:
  -- ela consome o custo medio, que e o que o gatilho calcula.
  "unit_cost"    numeric(18,6),

  -- De onde veio o movimento: `manual`, `import`, `sale`, `purchase`, `count`.
  -- Guardado para o historico responder "por que" sem depender de outro modulo
  -- estar instalado.
  "origin"       varchar(24) NOT NULL DEFAULT 'manual',
  -- O documento que originou, quando ha. Sem chave estrangeira DE PROPOSITO: o
  -- modulo que emitiu pode nem estar instalado nesta empresa.
  "reference_id" uuid,
  -- O movimento que este estorna. Aponta para o livro, e nao para fora dele.
  "reverses_id"  uuid REFERENCES "inventory_moves"("id"),
  "notes"        text,

  -- Quando o fato ACONTECEU, que nao e quando foi digitado. A contagem do
  -- inventario de segunda pode ser lancada na terca.
  "occurred_at"  timestamptz NOT NULL DEFAULT now(),
  "created_at"   timestamptz NOT NULL DEFAULT now(),
  "created_by"   uuid,

  -- As duas chaves sao COMPOSTAS, com o `company_id` dentro.
  --
  -- Uma chave estrangeira comum garantiria apenas que o deposito e o produto
  -- EXISTEM - e um movimento da Acme poderia apontar para o deposito da Globex
  -- com o `company_id` da Acme na propria linha. A Row Level Security nao pega
  -- (a linha esta no escopo certo) e a revisao de codigo tambem nao (nada no
  -- SQL parece errado). Foi o teste de isolamento deste modulo que encontrou o
  -- caso, e a resposta esta aqui: com o par, o banco RECUSA a combinacao.
  CONSTRAINT "inventory_moves_deposito_fk"
    FOREIGN KEY ("company_id", "warehouse_id")
    REFERENCES "inventory_warehouses" ("company_id", "id"),
  CONSTRAINT "inventory_moves_produto_fk"
    FOREIGN KEY ("company_id", "product_id")
    REFERENCES "registry_products" ("company_id", "id"),

  CONSTRAINT "inventory_moves_kind_check"
    CHECK ("kind" IN ('in', 'out', 'adjust_in', 'adjust_out', 'transfer_in', 'transfer_out')),
  -- Zero nao e movimento: seria uma linha no historico que nao explica nada e
  -- ainda assim precisa ser lida por quem procura a divergencia.
  CONSTRAINT "inventory_moves_quantity_check" CHECK ("quantity" > 0),
  CONSTRAINT "inventory_moves_unit_cost_check"
    CHECK ("unit_cost" IS NULL OR "unit_cost" >= 0)
);
--> statement-breakpoint

-- O historico de um produto e a consulta mais frequente do modulo, e ela e
-- sempre "deste produto, neste deposito, do mais novo para o mais velho".
CREATE INDEX "ix_inventory_moves_produto"
  ON "inventory_moves" ("company_id", "product_id", "occurred_at" DESC);
--> statement-breakpoint
CREATE INDEX "ix_inventory_moves_deposito"
  ON "inventory_moves" ("company_id", "warehouse_id", "occurred_at" DESC);
--> statement-breakpoint

-- O SALDO. Derivado, materializado, e mantido pelo gatilho abaixo.
--
-- Materializado porque a alternativa - somar o livro a cada consulta - custa
-- uma varredura por produto por tela, e o livro de um deposito ativo passa de
-- um milhao de linhas no primeiro ano. Derivado porque a soma do livro
-- continua sendo a VERDADE: `reconciliar()` compara os dois, e o criterio de
-- saida da fase e que nunca discordem.
CREATE TABLE "inventory_balances" (
  "company_id"    uuid NOT NULL REFERENCES "companies"("id"),
  "warehouse_id"  uuid NOT NULL,
  "product_id"    uuid NOT NULL,
  "quantity"      numeric(18,6) NOT NULL DEFAULT 0,
  -- Custo medio ponderado. Entra mercadoria mais cara, a media sobe; sai
  -- mercadoria, a media NAO muda - o que sai vale o que a media diz.
  "average_cost"  numeric(18,6) NOT NULL DEFAULT 0,
  -- Estoque minimo e maximo, para o alerta de reposicao.
  "minimum"       numeric(18,6),
  "maximum"       numeric(18,6),
  "updated_at"    timestamptz NOT NULL DEFAULT now(),

  PRIMARY KEY ("company_id", "warehouse_id", "product_id"),

  -- Compostas pelo mesmo motivo do livro.
  CONSTRAINT "inventory_balances_deposito_fk"
    FOREIGN KEY ("company_id", "warehouse_id")
    REFERENCES "inventory_warehouses" ("company_id", "id"),
  CONSTRAINT "inventory_balances_produto_fk"
    FOREIGN KEY ("company_id", "product_id")
    REFERENCES "registry_products" ("company_id", "id")
);
--> statement-breakpoint

-- Alerta de reposicao: "o que esta abaixo do minimo, nesta empresa". Indice
-- parcial porque a esmagadora maioria das linhas nao tem minimo definido.
CREATE INDEX "ix_inventory_balances_minimo"
  ON "inventory_balances" ("company_id", "warehouse_id")
  WHERE "minimum" IS NOT NULL;
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- Append-only, garantido pelo banco
-- ---------------------------------------------------------------------------
--
-- Nao e disciplina de quem escreve o codigo: e uma regra que o PostgreSQL faz
-- valer. Um `UPDATE` num movimento passado mudaria o saldo sem deixar rastro,
-- e a auditoria do estoque perderia o unico documento que ela tem.
CREATE OR REPLACE FUNCTION nexora_inventory_livro_imutavel() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION
    'movimento de estoque nao pode ser % : o livro e append-only. Estorne com um movimento novo.',
    lower(TG_OP);
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint

CREATE TRIGGER livro_imutavel
  BEFORE UPDATE OR DELETE ON "inventory_moves"
  FOR EACH ROW EXECUTE FUNCTION nexora_inventory_livro_imutavel();
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- O saldo, aplicado pelo gatilho
-- ---------------------------------------------------------------------------
--
-- `INSERT ... ON CONFLICT DO UPDATE` numa unica instrucao: e o que torna a
-- soma ATOMICA. Dois movimentos do mesmo produto ao mesmo tempo serializam no
-- bloqueio da linha de saldo, e o segundo enxerga o resultado do primeiro. Ler
-- o saldo, somar na aplicacao e gravar de volta - o caminho obvio - perderia um
-- dos dois, e a perda so apareceria em producao, no dia de movimento alto.
--
-- O custo medio e calculado AQUI pelo mesmo motivo: ele depende do saldo
-- anterior, e qualquer calculo fora desta instrucao leria um saldo que o
-- movimento concorrente ja mudou.
CREATE OR REPLACE FUNCTION nexora_inventory_aplicar_movimento() RETURNS trigger AS $$
DECLARE
  delta numeric(18,6);
BEGIN
  -- O sinal vem do TIPO, sempre, e a quantidade e sempre positiva.
  delta := CASE NEW.kind
             WHEN 'in'          THEN NEW.quantity
             WHEN 'adjust_in'   THEN NEW.quantity
             WHEN 'transfer_in' THEN NEW.quantity
             ELSE -NEW.quantity
           END;

  INSERT INTO inventory_balances AS b
    (company_id, warehouse_id, product_id, quantity, average_cost, updated_at)
  VALUES
    (NEW.company_id, NEW.warehouse_id, NEW.product_id, delta,
     COALESCE(NEW.unit_cost, 0), now())
  ON CONFLICT (company_id, warehouse_id, product_id) DO UPDATE
  SET quantity = b.quantity + delta,
      -- Media ponderada, e so na ENTRADA com custo informado. Saida nao mexe na
      -- media: o que sai vale o que a media ja dizia. Entrada sem custo
      -- tambem nao mexe - um custo em branco nao pode puxar a media para zero,
      -- que e como o custo do estoque inteiro se perde de uma vez.
      average_cost = CASE
        WHEN delta > 0 AND NEW.unit_cost IS NOT NULL AND b.quantity + delta > 0
          THEN (GREATEST(b.quantity, 0) * b.average_cost + delta * NEW.unit_cost)
               / (GREATEST(b.quantity, 0) + delta)
        ELSE b.average_cost
      END,
      updated_at = now();

  RETURN NULL;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint

CREATE TRIGGER aplicar_no_saldo
  AFTER INSERT ON "inventory_moves"
  FOR EACH ROW EXECUTE FUNCTION nexora_inventory_aplicar_movimento();
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- Row Level Security nas tres
-- ---------------------------------------------------------------------------
ALTER TABLE "inventory_warehouses" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "inventory_warehouses" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "inventory_warehouses"
  USING (company_id = nexora_current_company())
  WITH CHECK (company_id = nexora_current_company());
--> statement-breakpoint

ALTER TABLE "inventory_moves" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "inventory_moves" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "inventory_moves"
  USING (company_id = nexora_current_company())
  WITH CHECK (company_id = nexora_current_company());
--> statement-breakpoint

ALTER TABLE "inventory_balances" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "inventory_balances" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "inventory_balances"
  USING (company_id = nexora_current_company())
  WITH CHECK (company_id = nexora_current_company());
--> statement-breakpoint

CREATE TRIGGER touch_updated BEFORE UPDATE ON "inventory_warehouses"
  FOR EACH ROW EXECUTE FUNCTION nexora_touch_updated();
