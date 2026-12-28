-- Nome na etiqueta: o nome abreviado que cabe nos 38 mm da etiqueta de
-- prateleira ("BAU MADAME NOVA ERA" para o "Bau Madame Nova Era Laranja").
--
-- Coluna propria, e nao o nome cortado na hora: cortar pelo tamanho tira a
-- palavra que distingue um produto do outro - e a etiqueta de roupa da loja ja
-- saia com o nome cortado na impressao. Quem abrevia e a loja, uma vez.
-- Trinta caracteres e o que cabe numa linha legivel; vazio, vale o nome.
ALTER TABLE "registry_products" ADD COLUMN "label_name" varchar(30);
