-- Preco de compra e custo financeiro, como a ficha do Venda Plus.
--
-- A loja pensa o custo em duas partes: o que paga ao fornecedor (preco de
-- compra) e o que pesa por cima - frete, imposto, taxa do cartao com que
-- pagou - em percentual (custo financeiro). O custo e a soma.
--
-- O CUSTO, quando ha preco de compra, e valor derivado, e quem o mantem e o
-- banco (defeito 4 do CLAUDE.md): a tela calcula para mostrar, a importacao
-- grava o dela, e se a aplicacao escrevesse, a primeira rota que esquecesse
-- deixaria "compra 59 + 10%" com custo 59 - e o markup, a margem e o relatorio
-- de lucro passariam a mentir juntos. Sem preco de compra, o custo e digitado
-- direto, como sempre foi.
--
-- O markup NAO e coluna: e a razao entre venda e custo, e guardado seria um
-- terceiro numero para divergir dos dois.
ALTER TABLE "registry_products" ADD COLUMN "purchase_price" numeric(18,6);
--> statement-breakpoint
ALTER TABLE "registry_products" ADD COLUMN "cost_extra_percent" numeric(9,4);
--> statement-breakpoint
ALTER TABLE "registry_products"
  ADD CONSTRAINT "registry_products_compra_check" CHECK (
    ("purchase_price" IS NULL OR "purchase_price" >= 0)
    AND ("cost_extra_percent" IS NULL
         OR ("cost_extra_percent" >= 0 AND "cost_extra_percent" <= 1000))
  );
--> statement-breakpoint

CREATE FUNCTION registry_custo_da_compra() RETURNS trigger AS $$
BEGIN
  IF NEW.purchase_price IS NOT NULL THEN
    NEW.cost_price := round(
      NEW.purchase_price * (1 + coalesce(NEW.cost_extra_percent, 0) / 100), 6
    );
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint

-- BEFORE, e em toda escrita que toca qualquer das tres colunas: um UPDATE que
-- mudasse so o custo, com preco de compra preenchido, tambem e recalculado -
-- e o custo volta a concordar com a compra, em vez de aceitar o numero solto.
CREATE TRIGGER registry_custo_da_compra
  BEFORE INSERT OR UPDATE OF purchase_price, cost_extra_percent, cost_price
  ON "registry_products"
  FOR EACH ROW EXECUTE FUNCTION registry_custo_da_compra();
