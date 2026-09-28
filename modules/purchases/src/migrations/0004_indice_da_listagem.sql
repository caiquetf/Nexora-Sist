-- O indice da LISTAGEM de compras, na ordem em que ela sai.
--
-- A tela pede a empresa inteira, da emissao mais recente para a mais antiga.
-- Os indices da 0001 comecam por (empresa, fornecedor) e (empresa, situacao),
-- e nenhum serve ao pedido sem filtro: cada pagina lia e ordenava todas as
-- compras da empresa.
--
-- O `id` entra porque a consulta passou a desempatar por ele - sem desempate,
-- duas compras com a mesma emissao trocavam de lugar entre uma pagina e outra,
-- e uma delas aparecia duas vezes enquanto outra sumia.
CREATE INDEX "ix_purchase_orders_emissao"
  ON "purchase_orders" ("company_id", "issued_at" DESC, "id" DESC);
