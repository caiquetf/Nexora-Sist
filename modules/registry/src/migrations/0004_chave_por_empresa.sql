-- A chave que os modulos DEPENDENTES usam para amarrar por empresa.
--
-- Um modulo que depende de Cadastros - Estoque e o primeiro - guarda
-- `product_id` numa tabela propria. A chave estrangeira comum garante que o
-- produto EXISTE; ela nao garante que ele e da MESMA empresa, e essa diferenca
-- e um vazamento: um movimento de estoque da Acme pode apontar para um produto
-- da Globex, com o `company_id` correto na propria linha. A Row Level Security
-- nao pega - a linha esta no escopo certo -, e a revisao de codigo tambem nao,
-- porque nada no SQL parece errado.
--
-- Foi um teste de isolamento do Estoque que encontrou o caso.
--
-- Com esta chave unica, o dependente pode referenciar o PAR
-- `(company_id, product_id)`, e ai o banco recusa a combinacao de empresas
-- diferentes. E declarativo: nao depende de nenhum caminho da aplicacao
-- lembrar de conferir.
ALTER TABLE "registry_products"
  ADD CONSTRAINT "uq_registry_product_por_empresa" UNIQUE ("company_id", "id");
--> statement-breakpoint

-- O mesmo para unidade e categoria: a proxima tabela de outro modulo que
-- referenciar uma das duas ja encontra a chave pronta, em vez de descobrir a
-- falta com um vazamento.
ALTER TABLE "registry_units"
  ADD CONSTRAINT "uq_registry_unit_por_empresa" UNIQUE ("company_id", "id");
--> statement-breakpoint

ALTER TABLE "registry_categories"
  ADD CONSTRAINT "uq_registry_category_por_empresa" UNIQUE ("company_id", "id");
