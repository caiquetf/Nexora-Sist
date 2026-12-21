-- Desconto de pagamento: "no dinheiro ou no Pix, 10%".
--
-- E regra da LOJA, e nao de quem vende: o percentual e as formas ficam na
-- politica, e o balcao so pergunta se o cliente quer. O valor concedido fica
-- gravado no pedido, separado do resto, por dois motivos: o cartao fidelidade
-- nao da selo para compra com desconto de pagamento (e precisa saber, meses
-- depois, se houve), e o relatorio precisa distinguir o desconto da regra do
-- desconto negociado.

ALTER TABLE "sales_discount_policy"
  ADD COLUMN "payment_discount_percent" numeric(9,4) NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE "sales_discount_policy"
  ADD COLUMN "payment_discount_methods" text[] NOT NULL DEFAULT ARRAY['cash', 'pix']::text[];
--> statement-breakpoint
ALTER TABLE "sales_discount_policy"
  ADD CONSTRAINT "sales_discount_policy_pagamento_check"
  CHECK (
    "payment_discount_percent" >= 0 AND "payment_discount_percent" <= 100
    AND "payment_discount_methods" <@ ARRAY['cash', 'debit', 'credit', 'pix', 'voucher', 'other']::text[]
  );
--> statement-breakpoint

-- Parte do desconto dos ITENS que veio da regra de pagamento. Ja esta somada
-- em `sales_order_items.discount` (e assim no total e na nota, rateada por
-- item, como o fisco pede); esta coluna so registra quanto dele foi isso.
ALTER TABLE "sales_orders"
  ADD COLUMN "payment_discount" numeric(18,6) NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE "sales_orders"
  ADD CONSTRAINT "sales_orders_desconto_de_pagamento_check"
  CHECK ("payment_discount" >= 0);
