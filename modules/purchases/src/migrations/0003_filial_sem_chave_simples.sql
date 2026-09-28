-- A CHAVE SIMPLES QUE SOBROU AO LADO DA COMPOSTA.
--
-- `purchase_orders` declara a composta certa desde o inicio
-- (`purchase_orders_filial_fk`, por `(company_id, branch_id)`), mas a coluna
-- foi escrita com `REFERENCES "branches"("id")` na propria definicao - e o
-- PostgreSQL cria as DUAS. A composta garante o que precisa ser garantido; a
-- simples nao afrouxa nada aqui, e e exatamente a forma que o defeito 1 do
-- CLAUDE.md tem quando aparece sozinho.
--
-- Some porque uma chave redundante ensina o padrao errado: quem copiar esta
-- tabela para criar outra leva a linha simples junto, e na proxima nao havera
-- composta para cobrir.
--
-- Encontrado por `apps/api/src/__tests__/chave-por-empresa.test.ts`.

ALTER TABLE "purchase_orders"
  DROP CONSTRAINT "purchase_orders_branch_id_fkey";
