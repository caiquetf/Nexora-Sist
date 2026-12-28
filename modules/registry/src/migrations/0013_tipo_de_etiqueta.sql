-- O tipo de etiqueta e do PRODUTO, como no sistema anterior da loja.
--
-- A camiseta sai sempre na etiqueta de roupa, e o terco sempre na de produto.
-- Escolher na hora de mandar para a fila era decidir de novo, a cada lote, o
-- que o cadastro ja sabe - e a importacao do cadastro antigo traz essa
-- classificacao pronta. Na fila a linha ainda pode mudar, para a excecao.
ALTER TABLE "registry_products"
  ADD COLUMN "label_model" varchar(10) NOT NULL DEFAULT 'produto';
--> statement-breakpoint
ALTER TABLE "registry_products"
  ADD CONSTRAINT "registry_products_label_model_check"
    CHECK ("label_model" IN ('produto', 'roupa'));
