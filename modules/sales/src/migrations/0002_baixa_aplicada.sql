-- O instante em que o efeito no ESTOQUE foi aplicado.
--
-- Sem esta coluna, "concluida" e "baixada" eram a mesma informacao - e nao sao.
-- O status muda dentro da transacao do documento; a baixa acontece depois, na
-- transacao do outro modulo, de proposito (aninhar as duas faria uma recusa de
-- saldo desfazer a mudanca de status). Entre as duas ha uma janela, e o
-- documento precisa saber em que lado dela esta.
--
-- Dois defeitos morriam nessa confusao:
--
--   1. Baixa recusada deixava a venda em "fulfilled" sem movimento nenhum, e a
--      tabela de transicoes nao permite "fulfilled" -> "fulfilled". Nao havia
--      caminho de retomada pela API: so consertando no banco.
--
--   2. A devolucao mandava TODAS as linhas de volta ao estoque, inclusive as de
--      uma venda cuja baixa nunca chegou a acontecer - creditando mercadoria
--      que nunca saiu. Estoque inventado, na propria rotina que existe para
--      desfazer.
--
-- NULL significa "ainda nao saiu". A reconciliacao do Estoque continua sendo a
-- rede de seguranca; esta coluna e o que permite a rede ter conserto.
ALTER TABLE "sales_orders" ADD COLUMN "stock_applied_at" timestamptz;

-- As vendas que ja existem e estao concluidas tiveram a baixa feita pelo
-- caminho antigo: marca-las como aplicadas evita que a primeira devolucao
-- depois desta migration se recuse a reverter o que de fato saiu.
UPDATE "sales_orders" SET "stock_applied_at" = COALESCE("fulfilled_at", now())
 WHERE "status" IN ('fulfilled', 'returned');
