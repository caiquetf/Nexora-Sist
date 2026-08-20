-- Produtos, categorias e unidades.
--
-- Tres decisoes atravessam este arquivo, e as tres existem por causa do
-- criterio de saida da fase: 200 mil produtos, listagem com filtro em menos de
-- 300 ms.

-- Unidades de medida.
--
-- Por EMPRESA, e nao globais: a mesma instalacao atende a loja que vende em
-- "UN" e a distribuidora que vende em "FD" (fardo), e uma lista fixa do
-- fabricante viraria pedido de suporte na primeira semana.
CREATE TABLE "registry_units" (
  "id"          uuid PRIMARY KEY NOT NULL,
  "company_id"  uuid NOT NULL REFERENCES "companies"("id"),
  -- Curto e estavel: entra na nota, no romaneio e na etiqueta de prateleira.
  "code"        varchar(6) NOT NULL,
  "name"        text NOT NULL,
  -- Quantas casas decimais a quantidade aceita nesta unidade. Peca vendida em
  -- "UN" nao tem meia unidade; carne vendida em "KG" tem tres casas. Sem isto,
  -- 0,5 peca entra no estoque e nunca mais fecha a contagem.
  "decimals"    smallint NOT NULL DEFAULT 0,
  "is_active"   boolean NOT NULL DEFAULT true,
  "created_at"  timestamptz NOT NULL DEFAULT now(),
  "updated_at"  timestamptz NOT NULL DEFAULT now(),
  "created_by"  uuid,
  "updated_by"  uuid,

  CONSTRAINT "registry_units_decimals_check" CHECK ("decimals" BETWEEN 0 AND 6)
);
--> statement-breakpoint

-- Categorias, hierarquicas.
--
-- `path` e o caminho materializado - `/id-avo/id-pai/id/`. Existe porque a
-- pergunta real da tela nao e "filhos desta categoria", e sim "todos os
-- produtos ABAIXO dela, em qualquer profundidade": "Bebidas" precisa trazer o
-- refrigerante que esta em Bebidas > Nao alcoolicas > Refrigerantes. Com CTE
-- recursiva isso custa uma travessia por consulta; com caminho materializado
-- vira um `LIKE '/a/b/%'` que usa indice.
--
-- O preco e manter o caminho na mao quando a categoria muda de pai - e o gatilho
-- abaixo faz isso, inclusive para a subarvore inteira.
CREATE TABLE "registry_categories" (
  "id"          uuid PRIMARY KEY NOT NULL,
  "company_id"  uuid NOT NULL REFERENCES "companies"("id"),
  "parent_id"   uuid REFERENCES "registry_categories"("id"),
  "name"        text NOT NULL,
  "path"        text NOT NULL DEFAULT '',
  "depth"       smallint NOT NULL DEFAULT 0,
  "is_active"   boolean NOT NULL DEFAULT true,
  "created_at"  timestamptz NOT NULL DEFAULT now(),
  "updated_at"  timestamptz NOT NULL DEFAULT now(),
  "created_by"  uuid,
  "updated_by"  uuid,

  -- Uma arvore rasa e uma arvore que se navega. Dez niveis ja e mais do que
  -- qualquer operador consegue percorrer, e o limite impede que um erro de
  -- reparentamento produza profundidade infinita.
  CONSTRAINT "registry_categories_depth_check" CHECK ("depth" BETWEEN 0 AND 9)
);
--> statement-breakpoint

-- Produtos.
CREATE TABLE "registry_products" (
  "id"            uuid PRIMARY KEY NOT NULL,
  "company_id"    uuid NOT NULL REFERENCES "companies"("id"),
  -- O codigo pelo qual a empresa chama o produto. Unico por empresa: e a chave
  -- que a importacao de CSV usa para saber se a linha e cadastro novo ou
  -- atualizacao do que ja existe.
  "sku"           varchar(60) NOT NULL,
  -- Codigo de barras. Nao e unico de proposito: o mesmo GTIN aparece em
  -- embalagens diferentes do mesmo item, e produto a granel nao tem nenhum.
  "barcode"       varchar(20),
  "name"          text NOT NULL,
  "description"   text,
  "kind"          varchar(16) NOT NULL DEFAULT 'product',
  "category_id"   uuid REFERENCES "registry_categories"("id"),
  "unit_id"       uuid NOT NULL REFERENCES "registry_units"("id"),

  -- Dinheiro em NUMERIC, nunca em ponto flutuante: 0,1 + 0,2 em `double` nao e
  -- 0,3, e num ERP essa diferenca vira centavo que ninguem explica.
  "cost_price"    numeric(18, 6),
  "sale_price"    numeric(18, 6),

  -- Peso e dimensao entram no frete e na nota. Guardados na unidade do SI -
  -- quilo e metro - para nao existir a duvida "isto esta em grama ou em quilo?".
  "net_weight"    numeric(18, 6),
  "gross_weight"  numeric(18, 6),
  "width"         numeric(18, 6),
  "height"        numeric(18, 6),
  "depth_cm"      numeric(18, 6),

  -- Campos fiscais, coletados na Fase 5 e usados na 11. Descobrir la que o dado
  -- nunca foi coletado significaria revisitar o cadastro inteiro do cliente -
  -- e o NCM errado e multa, nao aviso.
  "ncm"           varchar(8),
  "cest"          varchar(7),
  "tax_origin"    varchar(1),

  -- Texto de busca ja NORMALIZADO pela aplicacao: minusculas e sem acento.
  -- E o que faz "acucar" achar "Açúcar" sem depender da extensao `unaccent`,
  -- que um papel NOSUPERUSER pode nao conseguir instalar no cliente.
  "search_text"   text NOT NULL DEFAULT '',

  "is_active"     boolean NOT NULL DEFAULT true,
  "created_at"    timestamptz NOT NULL DEFAULT now(),
  "updated_at"    timestamptz NOT NULL DEFAULT now(),
  "created_by"    uuid,
  "updated_by"    uuid,
  "deleted_at"    timestamptz,

  CONSTRAINT "registry_products_kind_check" CHECK ("kind" IN ('product', 'service')),
  CONSTRAINT "registry_products_origin_check"
    CHECK ("tax_origin" IS NULL OR "tax_origin" ~ '^[0-8]$'),
  CONSTRAINT "registry_products_ncm_check"
    CHECK ("ncm" IS NULL OR "ncm" ~ '^[0-9]{8}$'),
  -- Preco negativo nao existe. Zero existe - brinde, amostra, bonificacao.
  CONSTRAINT "registry_products_price_check"
    CHECK (("cost_price" IS NULL OR "cost_price" >= 0)
       AND ("sale_price" IS NULL OR "sale_price" >= 0))
);
--> statement-breakpoint

-- Unidades alternativas do produto, com o fator de conversao.
--
-- Por PRODUTO, e nao global: "caixa" nao tem quantidade fixa - a caixa de
-- refrigerante tem 12 e a de cerveja tem 24. Uma tabela global de conversao
-- acertaria o metro e o centimetro e erraria justamente o caso que aparece todo
-- dia no balcao.
CREATE TABLE "registry_product_units" (
  "id"          uuid PRIMARY KEY NOT NULL,
  "company_id"  uuid NOT NULL REFERENCES "companies"("id"),
  "product_id"  uuid NOT NULL REFERENCES "registry_products"("id") ON DELETE CASCADE,
  "unit_id"     uuid NOT NULL REFERENCES "registry_units"("id"),
  -- Quantas unidades BASE cabem em uma desta. Caixa de 12: fator 12.
  "factor"      numeric(18, 10) NOT NULL,
  "barcode"     varchar(20),
  "created_at"  timestamptz NOT NULL DEFAULT now(),
  "updated_at"  timestamptz NOT NULL DEFAULT now(),
  "created_by"  uuid,
  "updated_by"  uuid,

  -- Fator zero ou negativo dividiria por zero ou inverteria o estoque.
  CONSTRAINT "registry_product_units_factor_check" CHECK ("factor" > 0)
);
--> statement-breakpoint

-- Row Level Security nas quatro.
ALTER TABLE "registry_units" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "registry_units" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "registry_units"
  USING (company_id = nexora_current_company())
  WITH CHECK (company_id = nexora_current_company());
--> statement-breakpoint

ALTER TABLE "registry_categories" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "registry_categories" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "registry_categories"
  USING (company_id = nexora_current_company())
  WITH CHECK (company_id = nexora_current_company());
--> statement-breakpoint

ALTER TABLE "registry_products" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "registry_products" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "registry_products"
  USING (company_id = nexora_current_company())
  WITH CHECK (company_id = nexora_current_company());
--> statement-breakpoint

ALTER TABLE "registry_product_units" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "registry_product_units" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "registry_product_units"
  USING (company_id = nexora_current_company())
  WITH CHECK (company_id = nexora_current_company());
--> statement-breakpoint

-- Unicidade por empresa.
CREATE UNIQUE INDEX "uq_registry_unit_code" ON "registry_units" ("company_id", upper("code"));
--> statement-breakpoint
CREATE UNIQUE INDEX "uq_registry_product_sku"
  ON "registry_products" ("company_id", "sku")
  WHERE "deleted_at" IS NULL;
--> statement-breakpoint
-- Irmas com o mesmo nome confundem: "Bebidas > Refrigerantes" duas vezes na
-- mesma pasta e um erro de digitacao, nao uma escolha. `NULLS NOT DISTINCT`
-- porque as raizes tem `parent_id` nulo e precisam competir entre si.
CREATE UNIQUE INDEX "uq_registry_category_sibling"
  ON "registry_categories" ("company_id", "parent_id", lower("name"))
  NULLS NOT DISTINCT;
--> statement-breakpoint
-- Uma unidade alternativa por produto: dizer que a caixa tem 12 e tambem 24
-- deixaria a conversao dependendo da ordem da consulta.
CREATE UNIQUE INDEX "uq_registry_product_unit"
  ON "registry_product_units" ("product_id", "unit_id");
--> statement-breakpoint

-- O indice do criterio de saida.
--
-- Busca por palavra, com prefixo: `to_tsquery('simple', 'acuc:*')` acha
-- "acucar cristal" mesmo com o termo no MEIO do nome, e usa indice. `simple`, e
-- nao `portuguese`: o texto ja chega normalizado pela aplicacao, e o lematizador
-- portugues mutilaria codigo de produto - "PROD-1234" nao e palavra de lingua
-- nenhuma.
CREATE INDEX "ix_registry_product_busca"
  ON "registry_products"
  USING gin (to_tsvector('simple', "search_text"));
--> statement-breakpoint

CREATE INDEX "ix_registry_product_categoria"
  ON "registry_products" ("company_id", "category_id")
  WHERE "deleted_at" IS NULL;
--> statement-breakpoint
CREATE INDEX "ix_registry_product_barcode"
  ON "registry_products" ("company_id", "barcode")
  WHERE "deleted_at" IS NULL AND "barcode" IS NOT NULL;
--> statement-breakpoint
-- A ordenacao padrao da listagem. Sem ele, ordenar 200 mil linhas por nome
-- custa uma ordenacao inteira a cada pagina.
CREATE INDEX "ix_registry_product_nome"
  ON "registry_products" ("company_id", lower("name"), "id")
  WHERE "deleted_at" IS NULL;
--> statement-breakpoint
-- Subarvore de categoria: `path LIKE '/a/b/%'` usa este indice.
CREATE INDEX "ix_registry_category_path"
  ON "registry_categories" ("company_id", "path" text_pattern_ops);
--> statement-breakpoint
CREATE INDEX "ix_registry_product_unit_product"
  ON "registry_product_units" ("company_id", "product_id");
--> statement-breakpoint

/*
 * O caminho materializado, mantido pelo BANCO.
 *
 * Como gatilho, e nao como responsabilidade de quem escreve o INSERT: a
 * alternativa depende de lembrar em cada caso de uso, em cada modulo, para
 * sempre - e vale tambem para a importacao de CSV e para SQL escrito a mao.
 *
 * Mover uma categoria de pai reescreve o caminho da SUBARVORE inteira. Sem
 * isso, o filho continuaria apontando para o caminho antigo e sumiria da
 * consulta por subarvore - em silencio, que e o pior modo de falha aqui.
 */
CREATE OR REPLACE FUNCTION nexora_registry_category_path() RETURNS trigger AS $$
DECLARE
  caminho_do_pai text;
  profundidade_do_pai smallint;
BEGIN
  IF NEW.parent_id IS NULL THEN
    NEW.path := '/' || NEW.id::text || '/';
    NEW.depth := 0;
  ELSE
    SELECT path, depth INTO caminho_do_pai, profundidade_do_pai
    FROM registry_categories WHERE id = NEW.parent_id;

    IF caminho_do_pai IS NULL THEN
      RAISE EXCEPTION 'categoria pai % nao encontrada', NEW.parent_id;
    END IF;

    -- Ciclo: mover uma categoria para dentro do proprio ramo produziria uma
    -- arvore sem raiz, e a consulta por subarvore entraria em laco.
    IF caminho_do_pai LIKE '%/' || NEW.id::text || '/%' THEN
      RAISE EXCEPTION 'uma categoria nao pode ser movida para dentro dela mesma';
    END IF;

    NEW.path := caminho_do_pai || NEW.id::text || '/';
    NEW.depth := profundidade_do_pai + 1;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint

CREATE TRIGGER path_antes_de_gravar
  BEFORE INSERT OR UPDATE OF parent_id ON "registry_categories"
  FOR EACH ROW EXECUTE FUNCTION nexora_registry_category_path();
--> statement-breakpoint

CREATE OR REPLACE FUNCTION nexora_registry_category_subtree() RETURNS trigger AS $$
BEGIN
  IF NEW.path IS DISTINCT FROM OLD.path THEN
    UPDATE registry_categories
    SET path = NEW.path || substring(path from length(OLD.path) + 1),
        depth = NEW.depth + (depth - OLD.depth)
    WHERE company_id = NEW.company_id
      AND path LIKE OLD.path || '_%';
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint

CREATE TRIGGER path_da_subarvore
  AFTER UPDATE OF parent_id ON "registry_categories"
  FOR EACH ROW EXECUTE FUNCTION nexora_registry_category_subtree();
--> statement-breakpoint

CREATE TRIGGER touch_updated BEFORE UPDATE ON "registry_units"
  FOR EACH ROW EXECUTE FUNCTION nexora_touch_updated();
--> statement-breakpoint
CREATE TRIGGER touch_updated BEFORE UPDATE ON "registry_categories"
  FOR EACH ROW EXECUTE FUNCTION nexora_touch_updated();
--> statement-breakpoint
CREATE TRIGGER touch_updated BEFORE UPDATE ON "registry_products"
  FOR EACH ROW EXECUTE FUNCTION nexora_touch_updated();
--> statement-breakpoint
CREATE TRIGGER touch_updated BEFORE UPDATE ON "registry_product_units"
  FOR EACH ROW EXECUTE FUNCTION nexora_touch_updated();
