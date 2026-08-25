-- A numeracao e por FILIAL, e a unicidade precisa ser tambem.
--
-- O mesmo defeito encontrado na revisao da Fase 9 em Compras, e que existe aqui
-- desde a Fase 7. Corrigido junto porque e o mesmo defeito, e porque ele
-- quebra o produto: uma empresa com duas filiais nao consegue emitir o segundo
-- documento em NENHUM modulo.
--
-- `allocateNumber` sequencia por (empresa, serie, FILIAL): cada filial tem a
-- propria contagem, e as duas comecam em 1. Os indices criados na 0001 eram
-- unicos por (empresa, numero), sem a filial. Consequencia: o primeiro
-- orcamento da segunda filial tentava gravar `ORC000001`, que a matriz ja
-- tinha, e o INSERT era recusado.
--
-- E nao adiantava tentar de novo: o rollback desfaz o incremento da sequencia
-- junto com o resto, entao a proxima tentativa pedia o mesmo numero. A segunda
-- filial ficava travada para sempre.
--
-- Numero repetido entre filiais e o comportamento ESPERADO - cada
-- estabelecimento tem a propria serie, como no talao de notas -, e o que
-- identifica o documento e o par (filial, numero).

DROP INDEX "uq_sales_order_numero";
--> statement-breakpoint
CREATE UNIQUE INDEX "uq_sales_order_numero"
  ON "sales_orders" ("company_id", "branch_id", "order_number")
  WHERE "order_number" IS NOT NULL;
--> statement-breakpoint

DROP INDEX "uq_sales_quote_numero";
--> statement-breakpoint
CREATE UNIQUE INDEX "uq_sales_quote_numero"
  ON "sales_orders" ("company_id", "branch_id", "quote_number")
  WHERE "quote_number" IS NOT NULL;
