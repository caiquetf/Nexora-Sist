-- A busca de produto que funciona SOB Row Level Security.
--
-- A migration 0002 indexava a busca com GIN sobre `to_tsvector`. Medindo com
-- 200 mil produtos, o indice nunca era usado pelo papel da aplicacao: a
-- consulta levava ~700 ms e o plano mostrava varredura de todas as linhas da
-- empresa.
--
-- A causa nao e o indice, e sim uma regra do PostgreSQL que vale para o produto
-- inteiro e merece ficar escrita:
--
--   Uma clausula de RLS e uma BARREIRA DE SEGURANCA. O planejador so pode
--   aplicar uma condicao do usuario ANTES dela se essa condicao for
--   `leakproof` - isto e, se nao puder revelar o conteudo de uma linha que a
--   policy esconderia, nem por mensagem de erro.
--
--   `@@` (casamento de tsquery) NAO e leakproof. `LIKE` tambem nao. Entao,
--   sob RLS, esses operadores so podem rodar como FILTRO sobre as linhas que a
--   policy ja liberou - e o indice deles vira enfeite.
--
-- Verificado nos tres caminhos: GIN simples, token da empresa dentro do texto,
-- e indice composto com `btree_gin`. Nos tres o plano dirigiu pela coluna
-- `company_id` e filtrou o texto depois.
--
-- O que E leakproof: `=`, `<` e `>=` em texto. Entao a busca passa a ser um
-- INTERVALO sobre uma tabela de termos - um indice invertido mantido pelo
-- banco. Com os mesmos 200 mil produtos, a mesma consulta caiu para ~126 ms,
-- com o indice em uso e a RLS de pe.

DROP INDEX IF EXISTS "ix_registry_product_busca";
--> statement-breakpoint

/*
 * Um termo por palavra, por produto.
 *
 * `COLLATE "C"` de proposito: os termos ja chegam normalizados pela aplicacao
 * (minusculas, sem acento, so letras e digitos), entao a ordem de byte e a
 * ordem certa - e e ela que faz o limite superior do prefixo (`termo || chr(255)`)
 * valer. Com a colacao do banco, a comparacao seguiria regras linguisticas e o
 * intervalo poderia deixar palavra de fora.
 */
CREATE TABLE "registry_product_terms" (
  "company_id" uuid NOT NULL REFERENCES "companies"("id"),
  "product_id" uuid NOT NULL REFERENCES "registry_products"("id") ON DELETE CASCADE,
  "term"       text COLLATE "C" NOT NULL,

  CONSTRAINT "registry_product_terms_pk" PRIMARY KEY ("product_id", "term")
);
--> statement-breakpoint

ALTER TABLE "registry_product_terms" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "registry_product_terms" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "registry_product_terms"
  USING (company_id = nexora_current_company())
  WITH CHECK (company_id = nexora_current_company());
--> statement-breakpoint

-- A ordem das colunas e a da consulta: empresa primeiro (a clausula da RLS),
-- termo depois (o intervalo do prefixo), produto por ultimo - para que a
-- consulta se resolva no indice, sem ir ao heap buscar o id.
CREATE INDEX "ix_registry_product_terms"
  ON "registry_product_terms" ("company_id", "term", "product_id");
--> statement-breakpoint

/*
 * Os termos, mantidos pelo BANCO.
 *
 * Como gatilho, e nao como responsabilidade de quem escreve o INSERT: vale
 * tambem para a importacao de CSV, para uma correcao feita em SQL e para
 * qualquer modulo futuro. A alternativa depende de lembrar em cada caso de uso,
 * para sempre - e um produto que some da busca depois de ter o nome corrigido e
 * um defeito que ninguem descobre ate procurar.
 */
CREATE OR REPLACE FUNCTION nexora_registry_product_terms() RETURNS trigger AS $$
BEGIN
  DELETE FROM registry_product_terms WHERE product_id = NEW.id;

  -- Produto removido nao entra na busca. Manter os termos dele traria o
  -- registro apagado de volta na listagem.
  IF NEW.deleted_at IS NULL AND NEW.search_text <> '' THEN
    INSERT INTO registry_product_terms (company_id, product_id, term)
    SELECT DISTINCT NEW.company_id, NEW.id, palavra
    FROM unnest(string_to_array(NEW.search_text, ' ')) AS palavra
    WHERE palavra <> ''
    ON CONFLICT DO NOTHING;
  END IF;

  RETURN NULL;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint

CREATE TRIGGER termos_de_busca
  AFTER INSERT OR UPDATE OF search_text, deleted_at, company_id ON "registry_products"
  FOR EACH ROW EXECUTE FUNCTION nexora_registry_product_terms();
--> statement-breakpoint

-- Os produtos que ja existem entram na busca agora. Sem isto, uma instalacao
-- que atualiza perderia a busca de tudo o que foi cadastrado antes - e o
-- sintoma seria "a busca parou de funcionar depois da atualizacao".
INSERT INTO "registry_product_terms" ("company_id", "product_id", "term")
SELECT DISTINCT p.company_id, p.id, palavra
FROM "registry_products" p,
     unnest(string_to_array(p.search_text, ' ')) AS palavra
WHERE p.deleted_at IS NULL AND palavra <> ''
ON CONFLICT DO NOTHING;
