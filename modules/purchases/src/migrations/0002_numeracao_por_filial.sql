-- A numeracao e por FILIAL, e a unicidade precisa ser tambem.
--
-- Defeito encontrado na revisao da Fase 9, e do tipo que so aparece na segunda
-- filial - ou seja, depois da venda, no cliente que cresceu.
--
-- `allocateNumber` sequencia por (empresa, serie, FILIAL): cada filial tem a
-- propria contagem, e as duas comecam em 1. Os indices criados na 0001 eram
-- unicos por (empresa, numero), sem a filial. Consequencia: a primeira remessa
-- da segunda filial tentava gravar `REC000001`, que a matriz ja tinha, e o
-- INSERT era recusado.
--
-- E nao adiantava tentar de novo. O rollback da transacao desfaz o incremento
-- da sequencia junto com o resto, entao a proxima tentativa pedia `REC000001`
-- outra vez. A segunda filial simplesmente nunca conseguia receber mercadoria -
-- travada para sempre, com um erro de chave duplicada que nao explica nada.
--
-- Numero repetido entre filiais nao e problema: e o comportamento esperado, e o
-- mesmo do talao de notas, em que cada estabelecimento tem a propria serie. O
-- que identifica o documento e o par (filial, numero).
--
-- Migration NOVA, e nao correcao da 0001: migration aplicada e fato historico
-- daquela instalacao, e o guard de checksum derruba a partida se ela mudar.

DROP INDEX "uq_purchase_order_numero";
--> statement-breakpoint
CREATE UNIQUE INDEX "uq_purchase_order_numero"
  ON "purchase_orders" ("company_id", "branch_id", "order_number")
  WHERE "order_number" IS NOT NULL;
--> statement-breakpoint

DROP INDEX "uq_purchase_quote_numero";
--> statement-breakpoint
CREATE UNIQUE INDEX "uq_purchase_quote_numero"
  ON "purchase_orders" ("company_id", "branch_id", "quote_number")
  WHERE "quote_number" IS NOT NULL;
--> statement-breakpoint

DROP INDEX "uq_purchase_receipt_numero";
--> statement-breakpoint
CREATE UNIQUE INDEX "uq_purchase_receipt_numero"
  ON "purchase_receipts" ("company_id", "branch_id", "receipt_number");
