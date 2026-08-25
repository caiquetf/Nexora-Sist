-- A numeracao e por FILIAL, e a unicidade precisa ser tambem.
--
-- O mesmo defeito encontrado na revisao da Fase 9 em Compras, e que existe aqui
-- desde a Fase 8. Corrigido junto porque e o mesmo defeito, e porque ele quebra
-- o produto: uma empresa com duas filiais nao consegue emitir o segundo
-- lancamento nem o segundo titulo.
--
-- `allocateNumber` sequencia por (empresa, serie, FILIAL): cada filial tem a
-- propria contagem, e as duas comecam em 1. As constraints criadas na 0001 e na
-- 0002 eram unicas por (empresa, numero), sem a filial - entao o primeiro
-- lancamento da segunda filial colidia com o primeiro da matriz, e o rollback
-- desfazia o incremento da sequencia, deixando a filial travada para sempre.
--
-- Aqui o efeito e mais amplo do que em Vendas e Compras: `finance_entries` e o
-- razao, e TODO documento que gera lancamento passa por ele. Uma segunda filial
-- nao conseguiria emitir titulo, baixar, nem concluir uma venda.
--
-- Numero repetido entre filiais e o comportamento ESPERADO, e o que identifica
-- o lancamento e o par (filial, numero).

ALTER TABLE "finance_entries" DROP CONSTRAINT "uq_finance_entry_numero";
--> statement-breakpoint
ALTER TABLE "finance_entries"
  ADD CONSTRAINT "uq_finance_entry_numero" UNIQUE ("company_id", "branch_id", "number");
--> statement-breakpoint

ALTER TABLE "finance_documents" DROP CONSTRAINT "uq_finance_document_numero";
--> statement-breakpoint
ALTER TABLE "finance_documents"
  ADD CONSTRAINT "uq_finance_document_numero" UNIQUE ("company_id", "branch_id", "number");
