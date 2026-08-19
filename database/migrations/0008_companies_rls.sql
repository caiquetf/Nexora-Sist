-- Row Level Security na propria tabela `companies`.
--
-- Ela ficou de fora do 0001 por um motivo que nao estava escrito em lugar
-- nenhum: `companies` nao tem coluna `company_id` - a chave de empresa dela e o
-- proprio `id`. Como o teste de cobertura (packages/core/src/__tests__/
-- rls-coverage.test.ts) procurava tabelas POR essa coluna, a tabela raiz do
-- multiempresa era invisivel para a verificacao e a ausencia passou calada.
-- O teste foi corrigido junto com esta migration.
--
-- A policy e assimetrica de proposito, e vale entender por que:
--
--   COM escopo publicado  -- e onde roda todo o codigo de negocio, todo modulo
--                            e todo ScopedDb -- so a propria empresa existe.
--                            Um `UPDATE companies` de um modulo distraido, ou
--                            SQL cru com o id de outro cliente, nao alcanca
--                            mais nada.
--   SEM escopo publicado  -- tres caminhos do kernel, todos anteriores a
--                            escolha da empresa -- a tabela e legivel: o
--                            AuthGuard confere se a empresa do token esta
--                            ativa, `companiesFor` lista as empresas do
--                            usuario para ele escolher uma, e o bootstrap cria
--                            a primeira empresa quando ainda nao existe escopo
--                            algum.
--
-- Nesses tres o isolamento continua sendo da aplicacao, que sempre cruza com
-- `user_company_access` (o vinculo do usuario autenticado) - a mesma
-- justificativa das excecoes documentadas no 0001. O ganho desta migration e
-- fechar o caso que sobra e que e o mais provavel de aparecer: codigo rodando
-- DENTRO de um escopo tocando a empresa errada.

ALTER TABLE "companies" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "companies" FORCE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation ON "companies"
  USING (nexora_current_company() IS NULL OR id = nexora_current_company())
  WITH CHECK (nexora_current_company() IS NULL OR id = nexora_current_company());
