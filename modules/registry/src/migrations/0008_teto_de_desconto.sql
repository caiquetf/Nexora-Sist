-- Teto de desconto por produto.
--
-- O cigarro e a vela de sete dias tem margem de centavos; a imagem de resina
-- aguenta 20%. O limite da PESSOA nao sabe disso - ele e sobre o documento
-- inteiro -, entao o produto carrega o proprio teto: em reais por unidade
-- ("ate R$ 15 de desconto nesta imagem") ou em percentual. Um OU outro: os dois
-- juntos seriam duas respostas para "quanto posso dar aqui".
ALTER TABLE "registry_products" ADD COLUMN "max_discount_percent" numeric(9,4);
--> statement-breakpoint
ALTER TABLE "registry_products" ADD COLUMN "max_discount_amount" numeric(18,6);
--> statement-breakpoint
ALTER TABLE "registry_products"
  ADD CONSTRAINT "registry_products_teto_check" CHECK (
    ("max_discount_percent" IS NULL OR "max_discount_amount" IS NULL)
    AND ("max_discount_percent" IS NULL
         OR ("max_discount_percent" >= 0 AND "max_discount_percent" <= 100))
    AND ("max_discount_amount" IS NULL OR "max_discount_amount" >= 0)
  );
