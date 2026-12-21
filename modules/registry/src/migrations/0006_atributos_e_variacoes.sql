-- Atributos de produto e variacoes.
--
-- Nasceu da loja de artigos religiosos, mas nao sabe nada dela: "Santo",
-- "Material" e "Tamanho" sao LINHAS desta tabela, cadastradas por empresa, e
-- nao colunas. A papelaria do lado cadastra "Cor" e "Gramatura" com o mesmo
-- codigo - e coluna fixa viraria migration a cada segmento novo.

-- O atributo: "Santo / devocao", "Material", "Tamanho".
CREATE TABLE "registry_attributes" (
  "id"          uuid PRIMARY KEY NOT NULL,
  "company_id"  uuid NOT NULL REFERENCES "companies"("id"),
  "name"        text NOT NULL,
  -- A ordem em que aparece no formulario e na ficha do produto.
  "position"    smallint NOT NULL DEFAULT 0,
  "is_active"   boolean NOT NULL DEFAULT true,
  "created_at"  timestamptz NOT NULL DEFAULT now(),
  "updated_at"  timestamptz NOT NULL DEFAULT now(),
  "created_by"  uuid,
  "updated_by"  uuid,

  CONSTRAINT "uq_registry_attribute_por_empresa" UNIQUE ("company_id", "id")
);
--> statement-breakpoint

-- O valor: "Nossa Senhora Aparecida", "Resina", "30 cm".
--
-- Lista fechada por atributo, e nao texto livre no produto: com texto livre,
-- "Resina", "resina" e "Resina " viram tres materiais, e o filtro "Material:
-- resina" deixa dois tercos das pecas de fora sem avisar.
CREATE TABLE "registry_attribute_values" (
  "id"            uuid PRIMARY KEY NOT NULL,
  "company_id"    uuid NOT NULL REFERENCES "companies"("id"),
  "attribute_id"  uuid NOT NULL,
  "value"         text NOT NULL,
  "is_active"     boolean NOT NULL DEFAULT true,
  "created_at"    timestamptz NOT NULL DEFAULT now(),
  "updated_at"    timestamptz NOT NULL DEFAULT now(),
  "created_by"    uuid,
  "updated_by"    uuid,

  -- Chave composta: o atributo precisa ser da MESMA empresa. A FK simples
  -- provaria so que ele existe (CLAUDE.md, defeito 1).
  CONSTRAINT "fk_registry_attribute_value_attribute"
    FOREIGN KEY ("company_id", "attribute_id")
    REFERENCES "registry_attributes" ("company_id", "id"),
  -- Publicada para o vinculo com o produto, que precisa provar que o valor e
  -- DESTE atributo, e nao so desta empresa.
  CONSTRAINT "uq_registry_attribute_value_do_atributo"
    UNIQUE ("company_id", "attribute_id", "id"),
  CONSTRAINT "registry_attribute_values_value_check" CHECK (length(btrim("value")) > 0)
);
--> statement-breakpoint

-- O vinculo produto -> valor. Um valor por atributo por produto: a imagem e de
-- 30 cm OU de 40 cm, e as duas coisas ao mesmo tempo e erro de cadastro.
CREATE TABLE "registry_product_attributes" (
  "company_id"    uuid NOT NULL REFERENCES "companies"("id"),
  "product_id"    uuid NOT NULL,
  "attribute_id"  uuid NOT NULL,
  "value_id"      uuid NOT NULL,
  "created_at"    timestamptz NOT NULL DEFAULT now(),
  "created_by"    uuid,

  PRIMARY KEY ("product_id", "attribute_id"),
  CONSTRAINT "fk_registry_product_attribute_product"
    FOREIGN KEY ("company_id", "product_id")
    REFERENCES "registry_products" ("company_id", "id") ON DELETE CASCADE,
  -- O par (atributo, valor) na chave: sem o atributo, um produto poderia ter
  -- "Material: 30 cm" - o valor e da empresa certa e do atributo errado, e a
  -- RLS aprovaria as duas linhas.
  CONSTRAINT "fk_registry_product_attribute_value"
    FOREIGN KEY ("company_id", "attribute_id", "value_id")
    REFERENCES "registry_attribute_values" ("company_id", "attribute_id", "id")
);
--> statement-breakpoint

ALTER TABLE "registry_attributes" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "registry_attributes" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "registry_attributes"
  USING (company_id = nexora_current_company())
  WITH CHECK (company_id = nexora_current_company());
--> statement-breakpoint
ALTER TABLE "registry_attribute_values" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "registry_attribute_values" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "registry_attribute_values"
  USING (company_id = nexora_current_company())
  WITH CHECK (company_id = nexora_current_company());
--> statement-breakpoint
ALTER TABLE "registry_product_attributes" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "registry_product_attributes" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "registry_product_attributes"
  USING (company_id = nexora_current_company())
  WITH CHECK (company_id = nexora_current_company());
--> statement-breakpoint

CREATE TRIGGER touch_updated BEFORE UPDATE ON "registry_attributes"
  FOR EACH ROW EXECUTE FUNCTION nexora_touch_updated();
--> statement-breakpoint
CREATE TRIGGER touch_updated BEFORE UPDATE ON "registry_attribute_values"
  FOR EACH ROW EXECUTE FUNCTION nexora_touch_updated();
--> statement-breakpoint

CREATE UNIQUE INDEX "uq_registry_attribute_nome"
  ON "registry_attributes" ("company_id", lower("name"));
--> statement-breakpoint
-- Sem distinguir maiuscula: "Resina" e "resina" sao o mesmo material.
CREATE UNIQUE INDEX "uq_registry_attribute_value_texto"
  ON "registry_attribute_values" ("company_id", "attribute_id", lower("value"));
--> statement-breakpoint
-- O filtro da listagem: "todos os produtos com Santo = Sao Bento".
CREATE INDEX "ix_registry_product_attribute_valor"
  ON "registry_product_attributes" ("company_id", "value_id", "product_id");
--> statement-breakpoint

-- Variacoes.
--
-- A imagem de Nossa Senhora Aparecida em 20, 30 e 40 cm sao TRES produtos:
-- cada uma tem codigo, preco e saldo proprios, e e assim que Estoque, Vendas,
-- PDV e Fiscal ja as tratam - nenhum deles precisa saber que variacao existe.
-- `variant_of` so diz que elas sao a mesma peca, e aponta para a principal.
ALTER TABLE "registry_products" ADD COLUMN "variant_of" uuid;
--> statement-breakpoint
ALTER TABLE "registry_products"
  ADD CONSTRAINT "fk_registry_product_variant_of"
    FOREIGN KEY ("company_id", "variant_of")
    REFERENCES "registry_products" ("company_id", "id");
--> statement-breakpoint
ALTER TABLE "registry_products"
  ADD CONSTRAINT "registry_products_variant_self_check"
    CHECK ("variant_of" IS NULL OR "variant_of" <> "id");
--> statement-breakpoint
CREATE INDEX "ix_registry_product_variant_of"
  ON "registry_products" ("company_id", "variant_of")
  WHERE "variant_of" IS NOT NULL;
--> statement-breakpoint

/*
 * Um nivel so: a principal nao e variacao de ninguem.
 *
 * Cadeia (C variacao de B, B variacao de A) faria "as variacoes desta peca"
 * depender de quantos saltos a consulta segue - e a tela que segue um salto
 * mostraria C numa familia e B noutra.
 *
 * No banco, e nao no servico: a importacao e o SQL escrito a mao tambem
 * gravam. O `FOR UPDATE` serializa as duas pontas - sem ele, "A vira variacao
 * de B" e "C vira variacao de A" em transacoes simultaneas passariam as duas
 * conferencias e montariam a cadeia.
 */
CREATE OR REPLACE FUNCTION nexora_registry_variant_check() RETURNS trigger AS $$
DECLARE
  principal_de_quem uuid;
BEGIN
  IF NEW.variant_of IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT variant_of INTO principal_de_quem
    FROM registry_products
   WHERE id = NEW.variant_of
   FOR UPDATE;

  IF principal_de_quem IS NOT NULL THEN
    RAISE EXCEPTION 'a variacao aponta para outra variacao; aponte para o produto principal'
      USING ERRCODE = 'check_violation';
  END IF;

  IF EXISTS (SELECT 1 FROM registry_products WHERE variant_of = NEW.id) THEN
    RAISE EXCEPTION 'este produto ja tem variacoes e nao pode ser variacao de outro'
      USING ERRCODE = 'check_violation';
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER variant_check
  BEFORE INSERT OR UPDATE OF "variant_of" ON "registry_products"
  FOR EACH ROW EXECUTE FUNCTION nexora_registry_variant_check();
