-- Central de Licencas: o lado do FABRICANTE.
--
-- Quem vende o NEXORA cadastra aqui os clientes, as opcoes de venda (planos),
-- cada computador instalado, as licencas emitidas e as cobrancas.
--
-- O que NAO existe aqui, e de proposito: a chave privada. A licenca chega a
-- este banco ja ASSINADA, pelo navegador de quem emitiu, com a chave que ele
-- escolheu no proprio disco (LICENSING.md 8.1). Este banco - e o servidor que o
-- le - nunca toca na chave: comprometer o servidor da Central permite ler a
-- lista de clientes, e nao emitir licenca para ninguem.
--
-- Cinco tabelas:
--   planos      as opcoes de venda: edicao, modulos, limites, prazo, preco;
--   clientes    quem comprou;
--   instalacoes cada computador do cliente, pelo codigo NXR da tela Licenca;
--   licencas    o LIVRO de licencas emitidas, append-only - e o que se entregou;
--   cobrancas   o que o cliente deve, e o que pagou.

CREATE TABLE "central_plans" (
  "id"            uuid PRIMARY KEY NOT NULL,
  "company_id"    uuid NOT NULL REFERENCES "companies"("id"),
  "name"          text NOT NULL,
  "edition"       varchar(16) NOT NULL,
  "billing_model" varchar(16) NOT NULL,
  "modules"       text[] NOT NULL,
  -- NULL = ilimitado, como na licenca.
  "max_users"     integer,
  "max_branches"  integer,
  "max_companies" integer,
  "price"         numeric(18,6) NOT NULL DEFAULT 0,
  -- Assinatura: quantos meses cada pagamento cobre.
  -- Perpetua: quantos meses de manutencao (atualizacao e suporte) vem junto.
  -- O mesmo numero responde "quanto tempo vale o que se pagou" nos dois.
  "term_months"   smallint NOT NULL,
  -- Carencia da assinatura depois do vencimento (LICENSING.md 6.1). Sem efeito
  -- na perpetua, que nunca vence.
  "grace_days"    smallint NOT NULL DEFAULT 15,
  "is_active"     boolean NOT NULL DEFAULT true,
  "created_at"    timestamptz NOT NULL DEFAULT now(),
  "updated_at"    timestamptz NOT NULL DEFAULT now(),
  "created_by"    uuid,
  "updated_by"    uuid,

  CONSTRAINT "uq_central_plan_id" UNIQUE ("company_id", "id"),
  CONSTRAINT "central_plans_edicao_check"
    CHECK ("edition" IN ('starter', 'professional', 'business', 'enterprise')),
  CONSTRAINT "central_plans_modelo_check"
    CHECK ("billing_model" IN ('subscription', 'perpetual')),
  -- A regra do emissor (LICENSING.md 4.3) tambem aqui: um plano que nao pode
  -- virar licenca nao pode existir como opcao de venda.
  CONSTRAINT "central_plans_perpetua_check"
    CHECK ("billing_model" = 'subscription' OR "edition" IN ('business', 'enterprise')),
  CONSTRAINT "central_plans_modulos_check" CHECK (cardinality("modules") > 0),
  CONSTRAINT "central_plans_limites_check" CHECK (
    coalesce("max_users", 1) > 0 AND coalesce("max_branches", 1) > 0
    AND coalesce("max_companies", 1) > 0
  ),
  CONSTRAINT "central_plans_preco_check" CHECK ("price" >= 0),
  CONSTRAINT "central_plans_prazo_check" CHECK ("term_months" BETWEEN 1 AND 1200),
  CONSTRAINT "central_plans_carencia_check" CHECK ("grace_days" BETWEEN 0 AND 90)
);
--> statement-breakpoint

CREATE TABLE "central_clients" (
  "id"         uuid PRIMARY KEY NOT NULL,
  "company_id" uuid NOT NULL REFERENCES "companies"("id"),
  "name"       text NOT NULL,
  -- CNPJ ou CPF, como o cliente informou: vai para dentro da licenca.
  "document"   text NOT NULL,
  "phone"      text,
  "email"      text,
  "notes"      text,
  "is_active"  boolean NOT NULL DEFAULT true,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  "created_by" uuid,
  "updated_by" uuid,

  CONSTRAINT "uq_central_client_id" UNIQUE ("company_id", "id")
);
--> statement-breakpoint

CREATE TABLE "central_installations" (
  "id"         uuid PRIMARY KEY NOT NULL,
  "company_id" uuid NOT NULL REFERENCES "companies"("id"),
  "client_id"  uuid NOT NULL,
  -- O codigo que aparece na tela Licenca do cliente. E o que amarra a licenca
  -- a UM computador: licenca emitida para outro codigo e recusada la.
  "code"       varchar(18) NOT NULL,
  "label"      text,
  -- O plano contratado AGORA. Emitir de novo (renovar) usa este.
  "plan_id"    uuid,
  "notes"      text,
  "is_active"  boolean NOT NULL DEFAULT true,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  "created_by" uuid,
  "updated_by" uuid,

  CONSTRAINT "uq_central_installation_id" UNIQUE ("company_id", "id"),
  -- Publicado para a cobranca provar que a instalacao e DO cliente cobrado
  -- (CLAUDE.md, defeito 1, a variante de Compras).
  CONSTRAINT "uq_central_installation_cliente" UNIQUE ("company_id", "id", "client_id"),
  -- O mesmo computador nao entra duas vezes: duas fichas para um codigo
  -- dividiriam o historico de licencas em dois, e a renovacao sairia da errada.
  CONSTRAINT "uq_central_installation_codigo" UNIQUE ("company_id", "code"),
  CONSTRAINT "central_installations_codigo_check"
    CHECK ("code" ~ '^NXR-[0-9A-HJ-NP-TV-Z]{4}-[0-9A-HJ-NP-TV-Z]{4}-[0-9A-HJ-NP-TV-Z]{4}$'),
  CONSTRAINT "central_installations_cliente_fk"
    FOREIGN KEY ("company_id", "client_id") REFERENCES "central_clients" ("company_id", "id"),
  CONSTRAINT "central_installations_plano_fk"
    FOREIGN KEY ("company_id", "plan_id") REFERENCES "central_plans" ("company_id", "id")
);
--> statement-breakpoint

CREATE TABLE "central_licenses" (
  "id"                uuid PRIMARY KEY NOT NULL,
  "company_id"        uuid NOT NULL REFERENCES "companies"("id"),
  "installation_id"   uuid NOT NULL,
  "plan_id"           uuid,
  -- O texto entregue ao cliente, exatamente como foi assinado.
  "envelope"          text NOT NULL,
  -- O conteudo do envelope, lido. As colunas abaixo saem DELE, pelo gatilho:
  -- a aplicacao nao escreve nenhuma, e por isso nenhuma pode discordar do que
  -- o cliente recebeu (CLAUDE.md, defeito 4).
  "payload"           jsonb NOT NULL,
  "license_id"        text NOT NULL,
  "edition"           varchar(16) NOT NULL,
  "billing_model"     varchar(16) NOT NULL,
  "modules"           text[] NOT NULL,
  "valid_until"       timestamptz,
  "perpetual_since"   timestamptz,
  "maintenance_until" timestamptz,
  "issued_at"         timestamptz NOT NULL,
  "created_at"        timestamptz NOT NULL DEFAULT now(),
  "created_by"        uuid,

  CONSTRAINT "uq_central_license_id" UNIQUE ("company_id", "license_id"),
  CONSTRAINT "central_licenses_instalacao_fk"
    FOREIGN KEY ("company_id", "installation_id")
    REFERENCES "central_installations" ("company_id", "id"),
  CONSTRAINT "central_licenses_plano_fk"
    FOREIGN KEY ("company_id", "plan_id") REFERENCES "central_plans" ("company_id", "id"),
  CONSTRAINT "central_licenses_modelo_check" CHECK (
    ("billing_model" = 'subscription' AND "valid_until" IS NOT NULL
       AND "maintenance_until" IS NULL AND "perpetual_since" IS NULL)
    OR ("billing_model" = 'perpetual' AND "valid_until" IS NULL
       AND "maintenance_until" IS NOT NULL AND "perpetual_since" IS NOT NULL)
  )
);
--> statement-breakpoint

CREATE TABLE "central_charges" (
  "id"              uuid PRIMARY KEY NOT NULL,
  "company_id"      uuid NOT NULL REFERENCES "companies"("id"),
  "client_id"       uuid NOT NULL,
  "installation_id" uuid,
  "description"     text NOT NULL,
  "amount"          numeric(18,6) NOT NULL,
  "due_date"        date NOT NULL,
  -- Pago: data, valor e forma juntos, ou nenhum dos tres.
  "paid_on"         date,
  "paid_amount"     numeric(18,6),
  "payment_method"  varchar(16),
  "canceled_at"     timestamptz,
  "cancel_reason"   text,
  "notes"           text,
  "created_at"      timestamptz NOT NULL DEFAULT now(),
  "updated_at"      timestamptz NOT NULL DEFAULT now(),
  "created_by"      uuid,
  "updated_by"      uuid,

  CONSTRAINT "central_charges_cliente_fk"
    FOREIGN KEY ("company_id", "client_id") REFERENCES "central_clients" ("company_id", "id"),
  -- A instalacao, quando informada, precisa ser DO cliente cobrado. Sem o
  -- client_id na chave, a cobranca do cliente A poderia apontar o computador
  -- do cliente B, e a tela de B mostraria divida que nao e dele.
  CONSTRAINT "central_charges_instalacao_fk"
    FOREIGN KEY ("company_id", "installation_id", "client_id")
    REFERENCES "central_installations" ("company_id", "id", "client_id"),
  CONSTRAINT "central_charges_valor_check" CHECK ("amount" > 0),
  CONSTRAINT "central_charges_pagamento_check" CHECK (
    ("paid_on" IS NULL AND "paid_amount" IS NULL AND "payment_method" IS NULL)
    OR ("paid_on" IS NOT NULL AND "paid_amount" > 0 AND "payment_method" IS NOT NULL)
  ),
  CONSTRAINT "central_charges_forma_check" CHECK (
    "payment_method" IN ('pix', 'cash', 'card', 'boleto', 'transfer', 'other')
  ),
  -- Cancelada ou paga, nunca as duas: cancelar o que ja entrou no caixa
  -- esconderia dinheiro recebido. Para devolver, estorna-se o pagamento antes.
  CONSTRAINT "central_charges_cancelada_check" CHECK (
    "canceled_at" IS NULL OR "paid_on" IS NULL
  ),
  CONSTRAINT "central_charges_motivo_check" CHECK (
    "canceled_at" IS NULL OR length(trim(coalesce("cancel_reason", ''))) > 0
  )
);
--> statement-breakpoint

CREATE INDEX "ix_central_installations_cliente"
  ON "central_installations" ("company_id", "client_id");
--> statement-breakpoint
CREATE INDEX "ix_central_licenses_instalacao"
  ON "central_licenses" ("company_id", "installation_id", "issued_at" DESC);
--> statement-breakpoint
CREATE INDEX "ix_central_charges_cliente"
  ON "central_charges" ("company_id", "client_id", "due_date");
--> statement-breakpoint
CREATE INDEX "ix_central_charges_abertas"
  ON "central_charges" ("company_id", "due_date")
  WHERE "paid_on" IS NULL AND "canceled_at" IS NULL;
--> statement-breakpoint

ALTER TABLE "central_plans" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "central_plans" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "central_plans"
  USING (company_id = nexora_current_company())
  WITH CHECK (company_id = nexora_current_company());
--> statement-breakpoint
ALTER TABLE "central_clients" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "central_clients" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "central_clients"
  USING (company_id = nexora_current_company())
  WITH CHECK (company_id = nexora_current_company());
--> statement-breakpoint
ALTER TABLE "central_installations" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "central_installations" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "central_installations"
  USING (company_id = nexora_current_company())
  WITH CHECK (company_id = nexora_current_company());
--> statement-breakpoint
ALTER TABLE "central_licenses" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "central_licenses" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "central_licenses"
  USING (company_id = nexora_current_company())
  WITH CHECK (company_id = nexora_current_company());
--> statement-breakpoint
ALTER TABLE "central_charges" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "central_charges" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "central_charges"
  USING (company_id = nexora_current_company())
  WITH CHECK (company_id = nexora_current_company());
--> statement-breakpoint

CREATE TRIGGER touch_updated BEFORE UPDATE ON "central_plans"
  FOR EACH ROW EXECUTE FUNCTION nexora_touch_updated();
--> statement-breakpoint
CREATE TRIGGER touch_updated BEFORE UPDATE ON "central_clients"
  FOR EACH ROW EXECUTE FUNCTION nexora_touch_updated();
--> statement-breakpoint
CREATE TRIGGER touch_updated BEFORE UPDATE ON "central_installations"
  FOR EACH ROW EXECUTE FUNCTION nexora_touch_updated();
--> statement-breakpoint
CREATE TRIGGER touch_updated BEFORE UPDATE ON "central_charges"
  FOR EACH ROW EXECUTE FUNCTION nexora_touch_updated();
--> statement-breakpoint

-- Licenca emitida e fato: foi entregue ao cliente, e o cliente pode te-la
-- aplicado. Corrigir uma linha aqui faria a Central dizer uma coisa e o
-- computador do cliente outra. Errou? Emite-se outra, que substitui la.
CREATE OR REPLACE FUNCTION nexora_central_licenca_imutavel() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'licenca emitida nao pode ser %: o livro e append-only', lower(TG_OP);
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER licenca_imutavel
  BEFORE UPDATE OR DELETE ON "central_licenses"
  FOR EACH ROW EXECUTE FUNCTION nexora_central_licenca_imutavel();
--> statement-breakpoint

-- As colunas da licenca saem do PAYLOAD, e o payload precisa ser da instalacao
-- em que a linha entra.
--
-- A assinatura e conferida pela aplicacao, que tem as chaves publicas; o banco
-- confere o que so ele pode garantir para qualquer caminho de escrita: que a
-- licenca gravada na ficha do computador X foi emitida PARA o computador X. Uma
-- licenca de outra maquina gravada aqui faria a Central afirmar que X esta
-- licenciado enquanto o X real recusa o texto.
CREATE OR REPLACE FUNCTION nexora_central_licenca_preencher() RETURNS trigger AS $$
DECLARE
  codigo text;
BEGIN
  SELECT code INTO codigo
    FROM central_installations
   WHERE company_id = NEW.company_id AND id = NEW.installation_id;
  IF codigo IS NULL THEN
    RAISE EXCEPTION 'instalacao % nao existe', NEW.installation_id;
  END IF;
  IF NEW.payload->>'installation_id' IS DISTINCT FROM codigo THEN
    RAISE EXCEPTION 'a licenca e da instalacao %, e nao de %',
      NEW.payload->>'installation_id', codigo;
  END IF;

  NEW.license_id        := NEW.payload->>'license_id';
  NEW.edition           := NEW.payload->>'edition';
  NEW.billing_model     := NEW.payload->>'billing_model';
  NEW.modules           := ARRAY(SELECT jsonb_array_elements_text(NEW.payload->'modules'));
  NEW.valid_until       := (NEW.payload->>'valid_until')::timestamptz;
  NEW.perpetual_since   := (NEW.payload->>'perpetual_since')::timestamptz;
  NEW.maintenance_until := (NEW.payload->>'maintenance_until')::timestamptz;
  NEW.issued_at         := (NEW.payload->>'issued_at')::timestamptz;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER licenca_preencher
  BEFORE INSERT ON "central_licenses"
  FOR EACH ROW EXECUTE FUNCTION nexora_central_licenca_preencher();
