-- CHAVE POR EMPRESA NO ESTOQUE.
--
-- Duas referencias ficaram simples, e as duas tem consequencia visivel para
-- quem opera. Ao contrario do Cadastro, aqui a chave composta nem era
-- EXPRESSAVEL: nenhuma das duas tabelas referenciadas publicava
-- `UNIQUE (company_id, id)`, entao a correcao comeca por cria-las.
--
-- Encontrado por `apps/api/src/__tests__/chave-por-empresa.test.ts`.

ALTER TABLE "inventory_counts"
  ADD CONSTRAINT "uq_inventory_count_por_empresa" UNIQUE ("company_id", "id");
--> statement-breakpoint

ALTER TABLE "inventory_moves"
  ADD CONSTRAINT "uq_inventory_move_por_empresa" UNIQUE ("company_id", "id");
--> statement-breakpoint

-- A LINHA DE CONTAGEM presa a contagem de OUTRA empresa.
--
-- O fechamento le os itens por (empresa, contagem) e aplica o ajuste de
-- estoque. Uma linha com `company_id` de uma empresa e `count_id` de uma
-- contagem de outra entrava no ajuste da primeira, referenciando uma contagem
-- que nao e dela.
ALTER TABLE "inventory_count_items"
  DROP CONSTRAINT "inventory_count_items_count_id_fkey",
  ADD CONSTRAINT "inventory_count_items_count_id_fkey"
    FOREIGN KEY ("company_id", "count_id")
    REFERENCES "inventory_counts" ("company_id", "id") ON DELETE CASCADE;
--> statement-breakpoint

-- O ESTORNO apontando para o movimento de outra empresa. Variante
-- auto-referente: o vinculo que importa e mais estreito do que "existe".
ALTER TABLE "inventory_moves"
  DROP CONSTRAINT "inventory_moves_reverses_id_fkey",
  ADD CONSTRAINT "inventory_moves_reverses_id_fkey"
    FOREIGN KEY ("company_id", "reverses_id")
    REFERENCES "inventory_moves" ("company_id", "id");
--> statement-breakpoint

-- O UNICO QUE UMA EMPRESA USAVA CONTRA A OUTRA.
--
-- `uq_inventory_count_item` estava em (contagem, produto), sem empresa. Uma
-- linha da Acme sobre a contagem da Globex fazia a GLOBEX receber erro de
-- chave duplicada ao contar aquele produto - conflito com uma linha que ela
-- nao enxerga, e sem nenhuma mensagem que explicasse.
DROP INDEX "uq_inventory_count_item";
--> statement-breakpoint
CREATE UNIQUE INDEX "uq_inventory_count_item"
  ON "inventory_count_items" ("company_id", "count_id", "product_id");
--> statement-breakpoint

-- O mesmo no estorno: o unico global deixava uma empresa ocupar o unico slot
-- de estorno de um movimento da outra, que passava a nao conseguir mais
-- estornar o proprio movimento.
DROP INDEX "uq_inventory_move_estorno";
--> statement-breakpoint
CREATE UNIQUE INDEX "uq_inventory_move_estorno"
  ON "inventory_moves" ("company_id", "reverses_id")
  WHERE "reverses_id" IS NOT NULL;
