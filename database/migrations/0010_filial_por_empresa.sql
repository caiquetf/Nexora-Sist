-- A chave por empresa da FILIAL, para as chaves estrangeiras compostas.
--
-- Uma chave estrangeira simples prova que a linha EXISTE, e nao que ela e da
-- mesma empresa. A Row Level Security tambem nao pega: a linha que o documento
-- aponta tem o escopo dela correto, e a conferencia de chave estrangeira roda
-- como dono da tabela, por fora da policy.
--
-- Foi a licao da Fase 6, aplicada a produto, unidade, categoria e parceiro - e
-- que nao chegou a filial. Sem esta chave, `sales_orders.branch_id` e
-- `inventory_warehouses.branch_id` sao FK simples para `branches(id)`, e nada
-- no banco impede uma venda da Acme carregar a filial da Globex. O estrago vai
-- alem da linha errada: a numeracao de documentos e por (empresa, filial,
-- serie), e uma filial de outra empresa cria uma serie que ninguem procura.
--
-- Mora no KERNEL, e nao num modulo, porque `branches` e do kernel: um modulo
-- nao altera tabela de outro.
ALTER TABLE "branches"
  ADD CONSTRAINT "uq_branch_por_empresa" UNIQUE ("company_id", "id");
