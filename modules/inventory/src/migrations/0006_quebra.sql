-- Quebra e avaria.
--
-- Tipo PROPRIO, e nao um `adjust_out` com observacao: a loja de imagens de
-- gesso e de porcelana perde peca toda semana, e a pergunta "quanto perdi em
-- quebra este mes" precisa de resposta exata. Misturada aos ajustes de
-- inventario, a quebra some dentro da diferenca de contagem - e a diferenca de
-- contagem e justamente o lugar onde o desvio se esconde.
ALTER TABLE "inventory_moves" DROP CONSTRAINT "inventory_moves_kind_check";
--> statement-breakpoint
ALTER TABLE "inventory_moves" ADD CONSTRAINT "inventory_moves_kind_check"
  CHECK ("kind" IN ('in', 'out', 'adjust_in', 'adjust_out', 'transfer_in', 'transfer_out', 'loss'));
--> statement-breakpoint

-- Quebra sem motivo e saida sem explicacao: a conferencia nao distingue a
-- imagem que caiu da prateleira da imagem que saiu pela porta. No banco, e nao
-- so na tela, porque a importacao e o SQL escrito a mao tambem gravam.
ALTER TABLE "inventory_moves" ADD CONSTRAINT "inventory_moves_loss_reason_check"
  CHECK ("kind" <> 'loss' OR length(btrim(coalesce("notes", ''))) >= 3);
--> statement-breakpoint

/*
 * O custo da peca perdida, congelado no dia.
 *
 * Saida comum nao carrega custo: consome a media. A quebra carrega, porque o
 * valor dela e FATO daquele dia (CLAUDE.md, defeito 4, a variante do PDV): o
 * relatorio de quebras de marco nao pode mudar de valor em junho porque uma
 * compra cara mexeu na media.
 *
 * Lido no gatilho, e nao pela aplicacao: e o mesmo instante e a mesma linha de
 * saldo que o gatilho do saldo vai travar logo depois. Fora dele, um movimento
 * concorrente poderia mudar a media entre a leitura e a gravacao. O custo
 * informado por quem chama e IGNORADO: a quebra vale o que o estoque dizia, e
 * nao o que alguem digitou.
 */
CREATE OR REPLACE FUNCTION nexora_inventory_custo_da_quebra() RETURNS trigger AS $$
BEGIN
  IF NEW.kind = 'loss' THEN
    SELECT b.average_cost INTO NEW.unit_cost
      FROM inventory_balances b
     WHERE b.company_id = NEW.company_id
       AND b.warehouse_id = NEW.warehouse_id
       AND b.product_id = NEW.product_id
     FOR UPDATE;
    NEW.unit_cost := COALESCE(NEW.unit_cost, 0);
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER custo_da_quebra
  BEFORE INSERT ON "inventory_moves"
  FOR EACH ROW EXECUTE FUNCTION nexora_inventory_custo_da_quebra();
--> statement-breakpoint

-- O relatorio de quebras por periodo.
CREATE INDEX "ix_inventory_moves_quebra"
  ON "inventory_moves" ("company_id", "occurred_at")
  WHERE "kind" = 'loss';
