-- O mesmo furo do depósito, fechado pelo mesmo motivo.
--
-- `inventory_warehouses.branch_id` era chave estrangeira simples para
-- `branches(id)`: nada impedia um deposito da Acme apontar para a filial da
-- Globex. Encontrado na revisao da Fase 7, no codigo de Vendas - o Estoque
-- tinha exatamente o mesmo, e corrigir so um dos dois deixaria o furo aberto
-- pelo lado que ninguem estava olhando.
ALTER TABLE "inventory_warehouses"
  DROP CONSTRAINT IF EXISTS "inventory_warehouses_branch_id_fkey";

ALTER TABLE "inventory_warehouses"
  ADD CONSTRAINT "inventory_warehouses_branch_por_empresa"
  FOREIGN KEY ("company_id", "branch_id") REFERENCES "branches" ("company_id", "id");
