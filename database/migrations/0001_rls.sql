-- Row Level Security: a SEGUNDA barreira do isolamento multiempresa.
--
-- A primeira e o ScopedDb (packages/core/src/persistence/scope.ts), onde o
-- escopo faz parte do tipo. As duas existem porque falham de formas diferentes:
-- o ScopedDb protege o codigo que passa por ele; a RLS protege tambem SQL cru,
-- migration distraida e modulo de terceiro.
--
-- O escopo vem de `app.company_id`, publicado por withTenantTransaction com
-- SET LOCAL - entao vale pela transacao e nao vaza para a proxima conexao do
-- pool.
--
-- FORCE e necessario porque o dono da tabela ignora RLS por padrao, e a
-- aplicacao conecta justamente como dono na instalacao tipica.

CREATE OR REPLACE FUNCTION nexora_current_company() RETURNS uuid AS $$
  -- `true` no segundo argumento: devolve NULL em vez de erro quando a variavel
  -- nao foi definida. Sem escopo definido, a policy nao casa e nada aparece -
  -- falha fechada.
  SELECT NULLIF(current_setting('app.company_id', true), '')::uuid;
$$ LANGUAGE sql STABLE;

ALTER TABLE "branches" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "branches" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "branches"
  USING (company_id = nexora_current_company())
  WITH CHECK (company_id = nexora_current_company());

ALTER TABLE "settings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "settings" FORCE ROW LEVEL SECURITY;
-- Configuracao de nivel sistema tem company_id nulo e e legivel por todos.
CREATE POLICY tenant_isolation ON "settings"
  USING (company_id IS NULL OR company_id = nexora_current_company())
  WITH CHECK (company_id IS NULL OR company_id = nexora_current_company());

ALTER TABLE "document_sequences" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "document_sequences" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "document_sequences"
  USING (company_id = nexora_current_company())
  WITH CHECK (company_id = nexora_current_company());

-- Tres tabelas do kernel ficam DE FORA, e a razao e a mesma nas tres: elas sao
-- lidas ou escritas antes de existir um escopo de empresa, entao uma policy que
-- exige `app.company_id` quebraria o proprio login.
--
--   users                 uma pessoa e da instalacao, nao de uma empresa; o
--                         login busca por e-mail antes de saber a empresa.
--   user_company_access   e justamente o que RESOLVE qual empresa o usuario
--                         pode acessar - precisa ser legivel antes do escopo.
--   audit_log             registra tentativa de login falha, que por definicao
--                         nao tem empresa resolvida.
--
-- Nessas tres o isolamento fica por conta da camada de aplicacao, que sempre
-- filtra por usuario autenticado. Modulo de negocio nao tem esse problema: toda
-- tabela de modulo nasce com escopo de empresa e deve habilitar RLS na propria
-- migration.
