-- CHAVE POR EMPRESA DENTRO DO PROPRIO CADASTRO.
--
-- As migrations 0004 e 0005 publicaram `UNIQUE (company_id, id)` em produto,
-- unidade, categoria e parceiro - justamente para permitir a chave composta -
-- e converteram as referencias que vinham de FORA do modulo. As tabelas filhas
-- do proprio Cadastro ficaram como estavam, na FK simples.
--
-- Por que isso e um furo real, e nao zelo: a chave simples prova que a linha
-- EXISTE, nao que ela e da mesma empresa. A RLS nao pega - a linha apontada
-- tem o escopo dela correto - e a conferencia de FK roda como DONO da tabela,
-- por fora da policy.
--
-- O pior caminho e o `ON DELETE CASCADE`: um endereco gravado com o id de um
-- parceiro de outra empresa e aceito pelo banco, e quando aquela empresa
-- remove o parceiro, a linha da PRIMEIRA e apagada junto. Apagamento de dado
-- de um cliente disparado por outro, que e o oposto da regra 1 do produto.
--
-- Encontrado por `apps/api/src/__tests__/chave-por-empresa.test.ts`, que deriva
-- do catalogo do banco. As nove ocorrencias anteriores deste mesmo defeito
-- foram todas achadas por leitura humana.

ALTER TABLE "registry_partner_addresses"
  DROP CONSTRAINT "registry_partner_addresses_partner_id_fkey",
  ADD CONSTRAINT "registry_partner_addresses_partner_id_fkey"
    FOREIGN KEY ("company_id", "partner_id")
    REFERENCES "registry_partners" ("company_id", "id") ON DELETE CASCADE;
--> statement-breakpoint

ALTER TABLE "registry_partner_contacts"
  DROP CONSTRAINT "registry_partner_contacts_partner_id_fkey",
  ADD CONSTRAINT "registry_partner_contacts_partner_id_fkey"
    FOREIGN KEY ("company_id", "partner_id")
    REFERENCES "registry_partners" ("company_id", "id") ON DELETE CASCADE;
--> statement-breakpoint

-- A arvore de categorias podia CRUZAR empresas. O filtro por subarvore monta o
-- `path` e faz `LIKE`; com um pai de outra empresa, o `path` gravado carrega um
-- trecho que a RLS esconde, e o filtro devolve lista vazia para uma categoria
-- que tem produtos - o operador conclui que nao ha produto nenhum.
ALTER TABLE "registry_categories"
  DROP CONSTRAINT "registry_categories_parent_id_fkey",
  ADD CONSTRAINT "registry_categories_parent_id_fkey"
    FOREIGN KEY ("company_id", "parent_id")
    REFERENCES "registry_categories" ("company_id", "id");
--> statement-breakpoint

ALTER TABLE "registry_products"
  DROP CONSTRAINT "registry_products_category_id_fkey",
  ADD CONSTRAINT "registry_products_category_id_fkey"
    FOREIGN KEY ("company_id", "category_id")
    REFERENCES "registry_categories" ("company_id", "id"),
  DROP CONSTRAINT "registry_products_unit_id_fkey",
  ADD CONSTRAINT "registry_products_unit_id_fkey"
    FOREIGN KEY ("company_id", "unit_id")
    REFERENCES "registry_units" ("company_id", "id");
--> statement-breakpoint

ALTER TABLE "registry_product_units"
  DROP CONSTRAINT "registry_product_units_product_id_fkey",
  ADD CONSTRAINT "registry_product_units_product_id_fkey"
    FOREIGN KEY ("company_id", "product_id")
    REFERENCES "registry_products" ("company_id", "id") ON DELETE CASCADE,
  DROP CONSTRAINT "registry_product_units_unit_id_fkey",
  ADD CONSTRAINT "registry_product_units_unit_id_fkey"
    FOREIGN KEY ("company_id", "unit_id")
    REFERENCES "registry_units" ("company_id", "id");
--> statement-breakpoint

-- A tabela que alimenta a BUSCA de produto. Aqui o sintoma e o defeito 3 do
-- CLAUDE.md em roupa nova: a busca afirma que o produto nao existe.
ALTER TABLE "registry_product_terms"
  DROP CONSTRAINT "registry_product_terms_product_id_fkey",
  ADD CONSTRAINT "registry_product_terms_product_id_fkey"
    FOREIGN KEY ("company_id", "product_id")
    REFERENCES "registry_products" ("company_id", "id") ON DELETE CASCADE;
--> statement-breakpoint

-- OS UNICOS GLOBAIS, pelo mesmo motivo por outro caminho.
--
-- Um unico que nao inclui `company_id` deixa uma empresa receber erro de chave
-- duplicada por causa de uma linha de OUTRA, que ela nem enxerga. Para quem
-- opera, o sistema simplesmente "nao deixa" - sem nada explicando por que.
DROP INDEX "uq_registry_partner_default_address";
--> statement-breakpoint
CREATE UNIQUE INDEX "uq_registry_partner_default_address"
  ON "registry_partner_addresses" ("company_id", "partner_id")
  WHERE "is_default";
--> statement-breakpoint

DROP INDEX "uq_registry_product_unit";
--> statement-breakpoint
CREATE UNIQUE INDEX "uq_registry_product_unit"
  ON "registry_product_units" ("company_id", "product_id", "unit_id");
