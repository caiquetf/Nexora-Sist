-- O indice da LISTAGEM de titulos, na ordem em que ela sai.
--
-- A tela de titulos ordena por vencimento, e o unico indice com vencimento
-- comeca pelo PARCEIRO: a lista sem filtro de parceiro - a mais usada, a de
-- "o que vence esta semana" - lia e ordenava todos os titulos da empresa a
-- cada pagina.
--
-- Numero e `id` entram porque a consulta desempata por eles. O numero nao
-- basta: a numeracao e por filial, e o 000001 da matriz e o da loja podem
-- vencer no mesmo dia.
CREATE INDEX "ix_finance_documents_vencimento_idx"
  ON "finance_documents" ("company_id", "due_date", "number", "id");
