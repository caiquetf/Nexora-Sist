-- A filial da venda passa a ser conferida POR EMPRESA.
--
-- `branch_id` era chave estrangeira simples para `branches(id)`, enquanto
-- cliente e deposito ja usavam a chave composta. A diferenca importa: o
-- `branchId` chega no corpo da requisicao, e nada conferia se aquela filial e
-- desta empresa. O banco aceitava, a RLS nao via nada de errado - a venda tem o
-- company_id certo -, e a serie de numeracao nascia torta.
--
-- Depende de `uq_branch_por_empresa`, publicada na migration 0010 do kernel.
ALTER TABLE "sales_orders"
  DROP CONSTRAINT IF EXISTS "sales_orders_branch_id_fkey";

ALTER TABLE "sales_orders"
  ADD CONSTRAINT "sales_orders_branch_por_empresa"
  FOREIGN KEY ("company_id", "branch_id") REFERENCES "branches" ("company_id", "id");
