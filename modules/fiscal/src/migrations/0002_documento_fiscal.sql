-- O DOCUMENTO FISCAL: a nota, os itens, os eventos e a serie.
--
-- ---------------------------------------------------------------------------
-- A regra que decide o desenho inteiro: o numero nao volta
-- ---------------------------------------------------------------------------
--
-- A numeracao de documento fiscal e SEM LACUNA por exigencia legal, e o buraco
-- so e aceito quando existe uma INUTILIZACAO registrada junto a SEFAZ dizendo
-- que aquele numero nunca virou nota. Duas consequencias que atravessam tudo
-- aqui:
--
-- 1. A linha do documento NAO E APAGADA. Rejeitada, denegada, cancelada - ela
--    fica, porque ela e a prova de onde aquele numero foi parar. Um `DELETE`
--    produziria exatamente a lacuna que a fiscalizacao cobra.
--
-- 2. O indice unico do numero NAO filtra por situacao. Um indice parcial que
--    ignorasse cancelada deixaria o numero ser reemitido, e a SEFAZ recusaria a
--    segunda com um codigo que nao fala de numeracao.
--
-- E a unicidade e por (empresa, FILIAL, modelo, serie, numero). Sem a filial,
-- a primeira nota da segunda loja colide com a primeira da matriz - o defeito
-- 4.1 do CLAUDE.md, que ja apareceu em cinco series de tres modulos. Aqui ele
-- seria pior: a filial ficaria sem conseguir emitir, e emitir e faturar.

-- ---------------------------------------------------------------------------
-- A serie
-- ---------------------------------------------------------------------------
--
-- Uma serie por (filial, modelo, serie). E dela que sai a configuracao da
-- emissao: em qual ambiente, e se ainda esta em uso.
--
-- O AMBIENTE fica aqui E na linha do documento, e a repeticao e proposital:
-- aqui e a configuracao de hoje, la e o fato daquela emissao. Trocar a serie
-- para producao nao pode reescrever a historia das notas de homologacao que ja
-- sairam - elas continuam sem valor fiscal, e a tela precisa continuar dizendo
-- isso.
CREATE TABLE "fiscal_series" (
  "id"          uuid PRIMARY KEY NOT NULL,
  "company_id"  uuid NOT NULL REFERENCES "companies"("id"),
  "branch_id"   uuid NOT NULL,

  -- Modelo do documento, nos codigos da legislacao: 55 NF-e, 65 NFC-e.
  "model"       varchar(2) NOT NULL,
  -- O numero da serie. 0 e valido e comum.
  "series"      integer NOT NULL,
  "environment" varchar(1) NOT NULL DEFAULT '2',
  "is_active"   boolean NOT NULL DEFAULT true,

  -- Prazo de cancelamento em horas. Vem da UF, e nao do software: 24 h na
  -- maioria dos estados e diferente em alguns. Fixa-lo no codigo faria o
  -- sistema aceitar um cancelamento vencido em um estado - e ai a SEFAZ recusa
  -- depois de o operador ja ter avisado o cliente de que cancelou.
  "cancel_window_hours" integer NOT NULL DEFAULT 24,

  "created_at"  timestamptz NOT NULL DEFAULT now(),
  "updated_at"  timestamptz NOT NULL DEFAULT now(),
  "created_by"  uuid,
  "updated_by"  uuid,

  CONSTRAINT "fiscal_series_filial_fk"
    FOREIGN KEY ("company_id", "branch_id") REFERENCES "branches" ("company_id", "id"),
  CONSTRAINT "uq_fiscal_series_por_empresa" UNIQUE ("company_id", "id"),
  CONSTRAINT "uq_fiscal_series" UNIQUE ("company_id", "branch_id", "model", "series"),

  CONSTRAINT "ck_fiscal_series_modelo" CHECK ("model" IN ('55', '65')),
  CONSTRAINT "ck_fiscal_series_ambiente" CHECK ("environment" IN ('1', '2')),
  CONSTRAINT "ck_fiscal_series_numero" CHECK ("series" BETWEEN 0 AND 999),
  CONSTRAINT "ck_fiscal_series_prazo" CHECK ("cancel_window_hours" > 0)
);
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- O documento
-- ---------------------------------------------------------------------------
--
-- Os TOTAIS e os tributos sao gravados aqui como FATO daquela emissao, e nunca
-- recalculados na leitura. E a mesma distincao que o PDV trouxe: uma regra
-- tributaria corrigida amanha nao pode mudar o imposto de uma nota que a SEFAZ
-- ja autorizou ontem - a nota autorizada e um documento assinado, e o numero
-- dela tem de continuar dizendo o que dizia.
CREATE TABLE "fiscal_documents" (
  "id"          uuid PRIMARY KEY NOT NULL,
  "company_id"  uuid NOT NULL REFERENCES "companies"("id"),
  "branch_id"   uuid NOT NULL,
  "series_id"   uuid NOT NULL,

  "model"       varchar(2) NOT NULL,
  "series"      integer NOT NULL,
  -- NULO enquanto rascunho: numerar um rascunho gastaria numero em algo que
  -- pode nunca sair.
  "number"      integer,
  "environment" varchar(1) NOT NULL,

  "status"      varchar(20) NOT NULL DEFAULT 'rascunho',

  -- A chave de 44 digitos. Nula enquanto nao ha numero.
  "access_key"  varchar(44),
  -- O codigo numerico aleatorio que entra na chave. Guardado porque a chave
  -- precisa ser reproduzivel a partir da linha - inclusive na retransmissao de
  -- uma rejeitada, que sai com a MESMA chave.
  "numeric_code" varchar(8),

  -- Para quem. Nulo no consumidor nao identificado da NFC-e, que e o caso
  -- normal do balcao.
  "customer_id" uuid,
  -- Nome e documento COPIADOS na emissao. O cadastro pode mudar depois, e a
  -- nota tem de continuar mostrando para quem ela foi emitida naquele dia.
  "customer_name"     text,
  "customer_document" varchar(20),

  "issued_at"   timestamptz,
  "authorized_at" timestamptz,

  -- O que a SEFAZ devolveu. `protocol` so existe em autorizada e cancelada.
  "protocol"        varchar(20),
  "sefaz_status"    varchar(4),
  "sefaz_message"   text,

  -- O XML autorizado, guardado por exigencia de cinco anos. Texto, e nao
  -- arquivo em disco: backup do banco leva a nota junto, e um caminho de
  -- arquivo quebra quando o volume muda de lugar.
  "xml"             text,

  -- De onde a nota veio. Nulo quando emitida avulsa.
  "origin"          varchar(20),
  "origin_id"       uuid,

  -- Totais, gravados na emissao.
  "items_total"     numeric(18,6) NOT NULL DEFAULT 0,
  "discount_total"  numeric(18,6) NOT NULL DEFAULT 0,
  "freight_total"   numeric(18,6) NOT NULL DEFAULT 0,
  "insurance_total" numeric(18,6) NOT NULL DEFAULT 0,
  "other_total"     numeric(18,6) NOT NULL DEFAULT 0,
  "icms_base_total" numeric(18,6) NOT NULL DEFAULT 0,
  "icms_total"      numeric(18,6) NOT NULL DEFAULT 0,
  "icms_st_total"   numeric(18,6) NOT NULL DEFAULT 0,
  "fcp_total"       numeric(18,6) NOT NULL DEFAULT 0,
  "ipi_total"       numeric(18,6) NOT NULL DEFAULT 0,
  "pis_total"       numeric(18,6) NOT NULL DEFAULT 0,
  "cofins_total"    numeric(18,6) NOT NULL DEFAULT 0,
  "document_total"  numeric(18,6) NOT NULL DEFAULT 0,

  "created_at"  timestamptz NOT NULL DEFAULT now(),
  "updated_at"  timestamptz NOT NULL DEFAULT now(),
  "created_by"  uuid,
  "updated_by"  uuid,

  CONSTRAINT "fiscal_documents_filial_fk"
    FOREIGN KEY ("company_id", "branch_id") REFERENCES "branches" ("company_id", "id"),
  CONSTRAINT "fiscal_documents_serie_fk"
    FOREIGN KEY ("company_id", "series_id") REFERENCES "fiscal_series" ("company_id", "id"),
  CONSTRAINT "fiscal_documents_cliente_fk"
    FOREIGN KEY ("company_id", "customer_id") REFERENCES "registry_partners" ("company_id", "id"),

  CONSTRAINT "uq_fiscal_document_por_empresa" UNIQUE ("company_id", "id"),

  CONSTRAINT "ck_fiscal_document_modelo" CHECK ("model" IN ('55', '65')),
  CONSTRAINT "ck_fiscal_document_ambiente" CHECK ("environment" IN ('1', '2')),
  CONSTRAINT "ck_fiscal_document_situacao" CHECK ("status" IN (
    'rascunho', 'pendente', 'transmitido', 'autorizado',
    'rejeitado', 'denegado', 'cancelado', 'inutilizado'
  )),

  -- Rascunho e o UNICO estado sem numero, e todo o resto tem. Sem esta regra,
  -- um documento poderia ser autorizado sem numero - e a nota nao existiria
  -- para a SEFAZ enquanto a tela a mostraria como valida.
  CONSTRAINT "ck_fiscal_document_numero_por_situacao" CHECK (
    ("status" = 'rascunho' AND "number" IS NULL)
    OR ("status" <> 'rascunho' AND "number" IS NOT NULL)
  ),

  -- Autorizada exige protocolo e data. Sao os dois campos que provam a
  -- autorizacao; uma nota "autorizada" sem eles nao tem como ser comprovada.
  CONSTRAINT "ck_fiscal_document_autorizacao" CHECK (
    "status" <> 'autorizado'
    OR ("protocol" IS NOT NULL AND "authorized_at" IS NOT NULL AND "access_key" IS NOT NULL)
  ),

  CONSTRAINT "ck_fiscal_document_chave" CHECK (
    "access_key" IS NULL OR "access_key" ~ '^[0-9]{44}$'
  ),
  CONSTRAINT "ck_fiscal_document_codigo_numerico" CHECK (
    "numeric_code" IS NULL OR "numeric_code" ~ '^[0-9]{8}$'
  ),
  CONSTRAINT "ck_fiscal_document_numero" CHECK ("number" IS NULL OR "number" BETWEEN 1 AND 999999999),
  CONSTRAINT "ck_fiscal_document_origem" CHECK (
    "origin" IS NULL OR "origin" IN ('sale', 'pos', 'manual', 'return')
  )
);
--> statement-breakpoint

-- O numero e unico por (empresa, FILIAL, modelo, serie) - e sem filtro de
-- situacao, de proposito. Ver a nota no topo: cancelada e denegada continuam
-- ocupando o numero delas, e e isso que mantem a sequencia sem lacuna.
CREATE UNIQUE INDEX "uq_fiscal_document_numero"
  ON "fiscal_documents" ("company_id", "branch_id", "model", "series", "number")
  WHERE "number" IS NOT NULL;
--> statement-breakpoint

-- A chave e unica no pais por construcao; aqui garantimos ao menos por
-- empresa, que e o alcance que este banco tem.
CREATE UNIQUE INDEX "uq_fiscal_document_chave"
  ON "fiscal_documents" ("company_id", "access_key")
  WHERE "access_key" IS NOT NULL;
--> statement-breakpoint

CREATE INDEX "ix_fiscal_document_situacao"
  ON "fiscal_documents" ("company_id", "status", "issued_at" DESC);
--> statement-breakpoint

-- Achar a nota a partir do documento que a gerou, sem varrer a tabela.
CREATE INDEX "ix_fiscal_document_origem"
  ON "fiscal_documents" ("company_id", "origin", "origin_id")
  WHERE "origin_id" IS NOT NULL;
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- Os itens
-- ---------------------------------------------------------------------------
--
-- Cada linha carrega o imposto DELA, calculado na emissao. Guardar so o total
-- no cabecalho impediria de reconstruir o XML - e o XML e por item.
CREATE TABLE "fiscal_document_items" (
  "id"          uuid PRIMARY KEY NOT NULL,
  "company_id"  uuid NOT NULL REFERENCES "companies"("id"),
  "document_id" uuid NOT NULL,
  "line_number" integer NOT NULL,

  "product_id"  uuid,
  -- Codigo, descricao, NCM e unidade COPIADOS na emissao, pelo mesmo motivo do
  -- nome do cliente: o cadastro muda, a nota emitida nao.
  "product_code" varchar(60) NOT NULL,
  "description"  text NOT NULL,
  "ncm"          varchar(8),
  "cest"         varchar(7),
  "unit"         varchar(6) NOT NULL,
  "barcode"      varchar(20),

  "cfop"        varchar(4) NOT NULL,
  "quantity"    numeric(18,6) NOT NULL,
  "unit_price"  numeric(18,6) NOT NULL,
  "line_total"  numeric(18,6) NOT NULL,
  "discount"    numeric(18,6) NOT NULL DEFAULT 0,
  "freight"     numeric(18,6) NOT NULL DEFAULT 0,
  "insurance"   numeric(18,6) NOT NULL DEFAULT 0,
  "other"       numeric(18,6) NOT NULL DEFAULT 0,

  -- Origem da mercadoria + situacao tributaria, como vao no XML.
  "tax_origin"    varchar(1) NOT NULL,
  "icms_situation" varchar(3) NOT NULL,

  "icms_base"     numeric(18,6) NOT NULL DEFAULT 0,
  "icms_rate"     numeric(18,10) NOT NULL DEFAULT 0,
  "icms_value"    numeric(18,6) NOT NULL DEFAULT 0,
  "fcp_base"      numeric(18,6) NOT NULL DEFAULT 0,
  "fcp_value"     numeric(18,6) NOT NULL DEFAULT 0,
  "icms_st_base"  numeric(18,6) NOT NULL DEFAULT 0,
  "icms_st_value" numeric(18,6) NOT NULL DEFAULT 0,
  "ipi_base"      numeric(18,6) NOT NULL DEFAULT 0,
  "ipi_rate"      numeric(18,10) NOT NULL DEFAULT 0,
  "ipi_value"     numeric(18,6) NOT NULL DEFAULT 0,
  "pis_base"      numeric(18,6) NOT NULL DEFAULT 0,
  "pis_value"     numeric(18,6) NOT NULL DEFAULT 0,
  "cofins_base"   numeric(18,6) NOT NULL DEFAULT 0,
  "cofins_value"  numeric(18,6) NOT NULL DEFAULT 0,

  "created_at"  timestamptz NOT NULL DEFAULT now(),
  "updated_at"  timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT "fiscal_items_documento_fk"
    FOREIGN KEY ("company_id", "document_id")
    REFERENCES "fiscal_documents" ("company_id", "id") ON DELETE CASCADE,
  CONSTRAINT "fiscal_items_produto_fk"
    FOREIGN KEY ("company_id", "product_id") REFERENCES "registry_products" ("company_id", "id"),

  CONSTRAINT "uq_fiscal_item_linha" UNIQUE ("company_id", "document_id", "line_number"),

  CONSTRAINT "ck_fiscal_item_quantidade" CHECK ("quantity" > 0),
  CONSTRAINT "ck_fiscal_item_linha" CHECK ("line_number" >= 1),
  CONSTRAINT "ck_fiscal_item_cfop" CHECK ("cfop" ~ '^[123567][0-9]{3}$'),
  CONSTRAINT "ck_fiscal_item_ncm" CHECK ("ncm" IS NULL OR "ncm" ~ '^[0-9]{8}$'),
  CONSTRAINT "ck_fiscal_item_origem" CHECK ("tax_origin" ~ '^[0-8]$'),
  CONSTRAINT "ck_fiscal_item_situacao" CHECK ("icms_situation" IN (
    '00','10','20','30','40','41','50','51','60','70','90',
    '101','102','103','201','202','203','300','400','500','900'
  ))
);
--> statement-breakpoint

CREATE INDEX "ix_fiscal_item_documento"
  ON "fiscal_document_items" ("company_id", "document_id");
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- Os eventos
-- ---------------------------------------------------------------------------
--
-- APPEND-ONLY, garantido por gatilho. O historico do documento perante a SEFAZ
-- e feito de fatos com protocolo e data; reescrever um deles apagaria a prova
-- de que aconteceu, e e justamente essa prova que a fiscalizacao pede.
CREATE TABLE "fiscal_events" (
  "id"          uuid PRIMARY KEY NOT NULL,
  "company_id"  uuid NOT NULL REFERENCES "companies"("id"),
  "document_id" uuid NOT NULL,

  "kind"        varchar(30) NOT NULL,
  -- Sequencia do evento para a SEFAZ. A carta de correcao numera de 1 em
  -- diante, e a mesma sequencia nao se repete no mesmo documento.
  "sequence"    integer NOT NULL DEFAULT 1,

  "protocol"    varchar(20),
  "sefaz_status" varchar(4),
  "sefaz_message" text,
  "reason"      text,
  "xml"         text,

  "occurred_at" timestamptz NOT NULL DEFAULT now(),
  "created_at"  timestamptz NOT NULL DEFAULT now(),
  "created_by"  uuid,

  CONSTRAINT "fiscal_events_documento_fk"
    FOREIGN KEY ("company_id", "document_id")
    REFERENCES "fiscal_documents" ("company_id", "id"),

  CONSTRAINT "uq_fiscal_event_sequencia" UNIQUE ("company_id", "document_id", "kind", "sequence"),

  CONSTRAINT "ck_fiscal_event_tipo" CHECK ("kind" IN (
    'autorizacao', 'rejeicao', 'denegacao', 'cancelamento',
    'carta_de_correcao', 'inutilizacao'
  )),
  CONSTRAINT "ck_fiscal_event_sequencia" CHECK ("sequence" >= 1),

  -- Cancelamento e carta de correcao EXIGEM justificativa, e a SEFAZ exige no
  -- minimo quinze caracteres. Recusar aqui e recusar antes de o operador
  -- esperar a resposta para descobrir que escreveu pouco.
  CONSTRAINT "ck_fiscal_event_justificativa" CHECK (
    "kind" NOT IN ('cancelamento', 'carta_de_correcao', 'inutilizacao')
    OR (char_length(btrim(coalesce("reason", ''))) >= 15)
  )
);
--> statement-breakpoint

CREATE INDEX "ix_fiscal_event_documento"
  ON "fiscal_events" ("company_id", "document_id", "occurred_at");
--> statement-breakpoint

-- O evento nao muda e nao some.
CREATE OR REPLACE FUNCTION nexora_fiscal_evento_imutavel() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION
    'evento fiscal nao pode ser %: ele e o registro do que a SEFAZ respondeu. Registre outro evento.',
    lower(TG_OP);
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint

CREATE TRIGGER nexora_fiscal_evento_imutavel
  BEFORE UPDATE OR DELETE ON "fiscal_events"
  FOR EACH ROW EXECUTE FUNCTION nexora_fiscal_evento_imutavel();
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- O documento numerado nao e apagado
-- ---------------------------------------------------------------------------
--
-- Rascunho pode sumir - ele nunca teve numero. A partir de `pendente` a linha
-- E a prova de onde o numero foi parar, e apaga-la abriria na sequencia
-- exatamente a lacuna que a fiscalizacao cobra. Quem quer desfazer um numero
-- pede INUTILIZACAO, que deixa registro.
CREATE OR REPLACE FUNCTION nexora_fiscal_documento_numerado() RETURNS trigger AS $$
BEGIN
  IF OLD.number IS NOT NULL THEN
    RAISE EXCEPTION
      'documento fiscal % da serie % ja consumiu numero e nao pode ser apagado: inutilize o numero.',
      OLD.number, OLD.series;
  END IF;
  RETURN OLD;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint

CREATE TRIGGER nexora_fiscal_documento_numerado
  BEFORE DELETE ON "fiscal_documents"
  FOR EACH ROW EXECUTE FUNCTION nexora_fiscal_documento_numerado();
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- Isolamento
-- ---------------------------------------------------------------------------
ALTER TABLE "fiscal_series" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "fiscal_series" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "fiscal_series"
  USING (company_id = nexora_current_company())
  WITH CHECK (company_id = nexora_current_company());
--> statement-breakpoint
CREATE TRIGGER nexora_touch_updated BEFORE UPDATE ON "fiscal_series"
  FOR EACH ROW EXECUTE FUNCTION nexora_touch_updated();
--> statement-breakpoint

ALTER TABLE "fiscal_documents" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "fiscal_documents" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "fiscal_documents"
  USING (company_id = nexora_current_company())
  WITH CHECK (company_id = nexora_current_company());
--> statement-breakpoint
CREATE TRIGGER nexora_touch_updated BEFORE UPDATE ON "fiscal_documents"
  FOR EACH ROW EXECUTE FUNCTION nexora_touch_updated();
--> statement-breakpoint

ALTER TABLE "fiscal_document_items" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "fiscal_document_items" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "fiscal_document_items"
  USING (company_id = nexora_current_company())
  WITH CHECK (company_id = nexora_current_company());
--> statement-breakpoint
CREATE TRIGGER nexora_touch_updated BEFORE UPDATE ON "fiscal_document_items"
  FOR EACH ROW EXECUTE FUNCTION nexora_touch_updated();
--> statement-breakpoint

ALTER TABLE "fiscal_events" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "fiscal_events" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "fiscal_events"
  USING (company_id = nexora_current_company())
  WITH CHECK (company_id = nexora_current_company());
