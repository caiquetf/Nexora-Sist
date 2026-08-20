-- Parceiros: clientes e fornecedores.
--
-- UMA tabela para os dois, e nao duas. A mesma empresa e cliente e fornecedor
-- com frequencia - a grafica que imprime o talao e compra papel, o restaurante
-- que atende e e atendido -, e duas tabelas obrigariam a cadastrar a mesma
-- pessoa duas vezes, com dois enderecos que divergem no primeiro mes. `roles`
-- diz o que ela e; nada impede que seja as duas coisas.
--
-- Toda tabela nasce com company_id e com Row Level Security: o isolamento
-- multiempresa nao e responsabilidade de quem escreve a consulta.

CREATE TABLE "registry_partners" (
  "id"                    uuid PRIMARY KEY NOT NULL,
  "company_id"            uuid NOT NULL REFERENCES "companies"("id"),
  -- Cliente, fornecedor, ou os dois. Array e nao duas colunas booleanas: a
  -- pergunta "quem sao meus fornecedores" vira um operador de contencao com
  -- indice GIN, e um papel novo (transportadora, representante) nao pede
  -- migration de schema.
  "roles"                 text[] NOT NULL DEFAULT '{}',
  "person_type"           varchar(16) NOT NULL,
  "legal_name"            text NOT NULL,
  "trade_name"            text,
  -- Sem pontuacao, sempre. E o que faz o indice unico funcionar quando um veio
  -- digitado com ponto e outro sem, e o que permite procurar por um pedaco.
  -- Alfanumerico porque o CNPJ passou a ser (IN RFB 2.229/2024).
  "document"              varchar(14),
  "state_registration"    varchar(32),
  "municipal_registration" varchar(32),
  -- Contribuinte de ICMS: decide a tributacao da nota. Preenchido aqui, na
  -- Fase 5, porque descobrir na Fase 11 que o dado nunca foi coletado
  -- significaria voltar a falar com todos os clientes ja cadastrados.
  "icms_taxpayer"         varchar(16) NOT NULL DEFAULT 'not_contributor',
  "email"                 varchar(320),
  "phone"                 varchar(32),
  "notes"                 text,
  "is_active"             boolean NOT NULL DEFAULT true,
  "created_at"            timestamptz NOT NULL DEFAULT now(),
  "updated_at"            timestamptz NOT NULL DEFAULT now(),
  "created_by"            uuid,
  "updated_by"            uuid,
  "deleted_at"            timestamptz,

  CONSTRAINT "registry_partners_person_type_check"
    CHECK ("person_type" IN ('individual', 'company', 'foreign')),
  CONSTRAINT "registry_partners_icms_check"
    CHECK ("icms_taxpayer" IN ('contributor', 'exempt', 'not_contributor')),
  -- Papel vazio nao existe: um parceiro que nao e cliente nem fornecedor nao
  -- tem por que estar aqui, e viraria lixo que ninguem sabe de onde veio.
  CONSTRAINT "registry_partners_roles_check"
    CHECK (cardinality("roles") > 0 AND "roles" <@ ARRAY['customer', 'supplier'])
);
--> statement-breakpoint

-- Enderecos. Varios por parceiro: entrega e cobranca divergem o tempo todo, e
-- o cliente com tres lojas tem tres entregas.
CREATE TABLE "registry_partner_addresses" (
  "id"           uuid PRIMARY KEY NOT NULL,
  "company_id"   uuid NOT NULL REFERENCES "companies"("id"),
  "partner_id"   uuid NOT NULL REFERENCES "registry_partners"("id") ON DELETE CASCADE,
  "label"        text,
  "kind"         varchar(16) NOT NULL DEFAULT 'main',
  "zip_code"     varchar(16),
  "street"       text NOT NULL,
  "number"       varchar(32),
  "complement"   text,
  "district"     text,
  "city"         text NOT NULL,
  -- Sigla da UF. O codigo IBGE do municipio entra na Fase 11, quando a nota
  -- precisar dele; guardar cidade por extenso agora e o que o operador digita.
  "state"        varchar(2) NOT NULL,
  "country"      varchar(2) NOT NULL DEFAULT 'BR',
  "is_default"   boolean NOT NULL DEFAULT false,
  "created_at"   timestamptz NOT NULL DEFAULT now(),
  "updated_at"   timestamptz NOT NULL DEFAULT now(),
  "created_by"   uuid,
  "updated_by"   uuid,

  CONSTRAINT "registry_partner_addresses_kind_check"
    CHECK ("kind" IN ('main', 'billing', 'shipping'))
);
--> statement-breakpoint

-- Contatos: a pessoa com quem se fala dentro do parceiro. Num ERP e o dado que
-- mais falta quando ele falta - "quem eu ligo nessa empresa?".
CREATE TABLE "registry_partner_contacts" (
  "id"          uuid PRIMARY KEY NOT NULL,
  "company_id"  uuid NOT NULL REFERENCES "companies"("id"),
  "partner_id"  uuid NOT NULL REFERENCES "registry_partners"("id") ON DELETE CASCADE,
  "name"        text NOT NULL,
  "role"        text,
  "email"       varchar(320),
  "phone"       varchar(32),
  "notes"       text,
  "created_at"  timestamptz NOT NULL DEFAULT now(),
  "updated_at"  timestamptz NOT NULL DEFAULT now(),
  "created_by"  uuid,
  "updated_by"  uuid
);
--> statement-breakpoint

-- Row Level Security nas tres. `FORCE` inclusive para o dono da tabela: sem
-- ele, a policy nao vale para quem criou o schema, e a segunda barreira teria
-- um buraco do tamanho do papel que aplica as migrations.
ALTER TABLE "registry_partners" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "registry_partners" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "registry_partners"
  USING (company_id = nexora_current_company())
  WITH CHECK (company_id = nexora_current_company());
--> statement-breakpoint

ALTER TABLE "registry_partner_addresses" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "registry_partner_addresses" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "registry_partner_addresses"
  USING (company_id = nexora_current_company())
  WITH CHECK (company_id = nexora_current_company());
--> statement-breakpoint

ALTER TABLE "registry_partner_contacts" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "registry_partner_contacts" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "registry_partner_contacts"
  USING (company_id = nexora_current_company())
  WITH CHECK (company_id = nexora_current_company());
--> statement-breakpoint

-- O mesmo documento nao entra duas vezes NA MESMA EMPRESA. Entre empresas
-- diferentes ele pode repetir: sao cadastros independentes, e o fornecedor da
-- matriz costuma ser o mesmo da filial que virou empresa propria.
--
-- Parcial em `deleted_at IS NULL`: um parceiro removido nao pode impedir o
-- recadastro do mesmo CNPJ. `document` nulo nao colide com nada - produtor
-- rural sem inscricao e consumidor final existem.
CREATE UNIQUE INDEX "uq_registry_partner_document"
  ON "registry_partners" ("company_id", "document")
  WHERE "deleted_at" IS NULL AND "document" IS NOT NULL;
--> statement-breakpoint

-- A busca por nome da tela. `text_pattern_ops` com lower(): e o que faz
-- `LIKE 'padaria%'` usar indice em vez de varrer a tabela inteira - e na Fase 5
-- a tabela tem 200 mil linhas por criterio de saida.
CREATE INDEX "ix_registry_partner_name"
  ON "registry_partners" ("company_id", lower("legal_name") text_pattern_ops);
--> statement-breakpoint

-- "Quem sao meus fornecedores": contencao de array pede GIN.
CREATE INDEX "ix_registry_partner_roles"
  ON "registry_partners" USING gin ("roles");
--> statement-breakpoint

CREATE INDEX "ix_registry_partner_address_partner"
  ON "registry_partner_addresses" ("company_id", "partner_id");
--> statement-breakpoint

CREATE INDEX "ix_registry_partner_contact_partner"
  ON "registry_partner_contacts" ("company_id", "partner_id");
--> statement-breakpoint

-- Um endereco padrao por parceiro, garantido pelo banco. Sem isto, "qual e o
-- endereco de entrega" passa a depender da ordem da consulta - e a nota sai
-- para o lugar errado sem ninguem ter feito nada de errado.
CREATE UNIQUE INDEX "uq_registry_partner_default_address"
  ON "registry_partner_addresses" ("partner_id")
  WHERE "is_default";
--> statement-breakpoint

CREATE TRIGGER touch_updated BEFORE UPDATE ON "registry_partners"
  FOR EACH ROW EXECUTE FUNCTION nexora_touch_updated();
--> statement-breakpoint
CREATE TRIGGER touch_updated BEFORE UPDATE ON "registry_partner_addresses"
  FOR EACH ROW EXECUTE FUNCTION nexora_touch_updated();
--> statement-breakpoint
CREATE TRIGGER touch_updated BEFORE UPDATE ON "registry_partner_contacts"
  FOR EACH ROW EXECUTE FUNCTION nexora_touch_updated();
