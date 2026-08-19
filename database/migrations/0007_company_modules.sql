-- Ativacao de modulo POR EMPRESA.
--
-- Licenciado e ativo sao coisas distintas: a licenca diz o que a INSTALACAO
-- contratou; esta tabela diz o que CADA EMPRESA quis ligar. Um cliente com tres
-- empresas pode contratar manufatura e usa-la so na fabrica.
--
-- Ausencia de linha significa inativo, de proposito: um modulo que chega numa
-- atualizacao nao se liga sozinho no meio da operacao de ninguem.

CREATE TABLE "company_modules" (
  "id"                    uuid PRIMARY KEY NOT NULL,
  "company_id"            uuid NOT NULL REFERENCES "companies"("id"),
  "module_id"             varchar(64) NOT NULL,
  "is_active"             boolean NOT NULL DEFAULT false,
  "activated_version"     varchar(32),
  "activated_at"          timestamptz,
  "deactivated_at"        timestamptz,
  "deactivation_reason"   text,
  "created_at"            timestamptz NOT NULL DEFAULT now(),
  "updated_at"            timestamptz NOT NULL DEFAULT now(),
  "created_by"            uuid,
  "updated_by"            uuid
);
--> statement-breakpoint
CREATE UNIQUE INDEX "uq_company_module" ON "company_modules" ("company_id", "module_id");
--> statement-breakpoint
CREATE INDEX "ix_company_modules_company" ON "company_modules" ("company_id");
--> statement-breakpoint
ALTER TABLE "company_modules" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "company_modules" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "company_modules"
  USING (company_id = nexora_current_company())
  WITH CHECK (company_id = nexora_current_company());
--> statement-breakpoint
CREATE TRIGGER touch_updated BEFORE UPDATE ON "company_modules"
  FOR EACH ROW EXECUTE FUNCTION nexora_touch_updated();
