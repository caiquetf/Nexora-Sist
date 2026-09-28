-- O indice da LISTAGEM de vendas, na ordem em que ela sai.
--
-- A tela de vendas pede a empresa inteira, da emissao mais recente para a mais
-- antiga, sem filtro de cliente nem de situacao. Os dois indices da 0001
-- comecam por (empresa, cliente) e (empresa, situacao): nenhum serve a esse
-- pedido, e o PostgreSQL lia TODAS as vendas da empresa e as ordenava a cada
-- pagina. Com mil vendas nao se nota; com trezentas mil, cada clique em
-- "proxima pagina" ordena trezentas mil linhas.
--
-- O `id` entra porque a consulta passou a desempatar por ele: sem isso, a
-- mesma venda aparecia em duas paginas e outra em nenhuma quando duas tinham a
-- mesma emissao. Com ele no indice, a ordem inteira sai pronta, sem ordenar.
CREATE INDEX "ix_sales_orders_emissao"
  ON "sales_orders" ("company_id", "issued_at" DESC, "id" DESC);
