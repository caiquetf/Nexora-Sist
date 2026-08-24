-- Um estorno por movimento, garantido pelo banco.
--
-- A conferencia estava na aplicacao: le se ja existe estorno, e insere se nao
-- existir. Entre a leitura e a insercao cabe outra requisicao - dois cliques no
-- botao de estornar, ou dois operadores ao mesmo tempo -, e os dois passam. O
-- resultado e o dobro do estorno: um movimento de 10 volta 20, e o saldo fica
-- errado com dois documentos que parecem corretos.
--
-- O indice e PARCIAL porque a esmagadora maioria dos movimentos nao estorna
-- nada, e `reverses_id` neles e nulo.
CREATE UNIQUE INDEX "uq_inventory_move_estorno"
  ON "inventory_moves" ("reverses_id")
  WHERE "reverses_id" IS NOT NULL;
