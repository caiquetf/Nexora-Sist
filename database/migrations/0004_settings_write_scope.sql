-- Corrige uma escalacao de privilegio na policy de `settings`.
--
-- A policy anterior usava a MESMA condicao para leitura e escrita:
--
--   USING      (company_id IS NULL OR company_id = nexora_current_company())
--   WITH CHECK (company_id IS NULL OR company_id = nexora_current_company())
--
-- A intencao era deixar configuracao de nivel sistema (company_id NULL) LEGIVEL
-- por todas as empresas. O efeito colateral foi deixa-la GRAVAVEL por qualquer
-- inquilino: bastava inserir uma linha com company_id NULL para publicar
-- configuracao que vale para todas as empresas da instalacao.
--
-- Leitura e escrita precisam de regras diferentes. Ler o nivel sistema e o
-- comportamento desejado; escrever nele e privilegio do instalador, que atua
-- pelo papel dono e nao esta sujeito a esta policy.

DROP POLICY IF EXISTS tenant_isolation ON "settings";
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "settings"
  -- Le a propria empresa e o nivel sistema.
  USING (company_id IS NULL OR company_id = nexora_current_company())
  -- Grava exclusivamente na propria empresa.
  WITH CHECK (company_id = nexora_current_company());
