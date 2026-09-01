-- Loja: canal de venda, anuncio e pedido vindo de fora.
--
-- O que este modulo NAO tem e uma tabela de venda. Um pedido aceito vira uma
-- VENDA, no modulo de Vendas, pela porta - guardar a venda aqui criaria um
-- segundo lugar para responder "quanto vendi hoje" (CLAUDE.md, defeito 4), e a
-- loja passaria a ter faturamento proprio que nao aparece no balancete.
--
-- O que e daqui e o que so existe na loja: de qual canal o pedido veio, com que
-- preco ele foi anunciado naquele momento, e a janela entre o clique do cliente
-- e o aceite de alguem aqui dentro.

-- ---------------------------------------------------------------------------
-- O canal de venda
-- ---------------------------------------------------------------------------
--
-- Onde a loja vende: a vitrine propria, o Mercado Livre, a Shopee. Cada canal
-- tem preco, anuncio e pedido proprios, e sai de um deposito escolhido - sem
-- ele, cada pedido precisaria escolher de onde a mercadoria sai, e ninguem
-- escolhe deposito para um pedido que chegou de madrugada.
CREATE TABLE "ecommerce_channels" (
  "id"           uuid PRIMARY KEY NOT NULL,
  "company_id"   uuid NOT NULL REFERENCES "companies"("id"),
  "branch_id"    uuid NOT NULL,
  "warehouse_id" uuid NOT NULL,
  "code"         varchar(30) NOT NULL,
  "name"         text NOT NULL,

  -- `storefront` e a vitrine propria, lida pela borda publica deste modulo.
  -- `marketplace` e uma praca de terceiro, de onde o pedido chega por
  -- integracao. A diferenca importa: o marketplace informa o total dele, e a
  -- vitrine propria nao tem com quem divergir.
  "kind"         varchar(20) NOT NULL DEFAULT 'storefront',

  -- A chave que a vitrine publica usa para se identificar, e a UNICA coisa que
  -- resolve empresa sem autenticacao. Unica na instalacao inteira, e nao por
  -- empresa: e ela que DESCOBRE a empresa, entao nao pode depender de saber a
  -- empresa antes. Nao e segredo - ela aparece na URL do catalogo - e por isso
  -- nao da acesso a nada alem do que esta publicado.
  "public_key"   varchar(64),

  -- A credencial do marketplace NAO mora aqui. Esta coluna guarda o NOME da
  -- variavel de ambiente que a contem no servidor do cliente
  -- (`NEXORA_CANAL_ML_TOKEN`, por exemplo). Guardar o token em coluna o poria
  -- no dump de backup, no log de uma consulta lenta e na tela de quem tem
  -- acesso de leitura ao banco - e um token de marketplace vende em nome da
  -- empresa. E a mesma regra da chave privada de licenciamento (SECURITY.md).
  "credential_ref" varchar(80),

  -- Quanto todo anuncio deste canal guarda e nao vende, salvo se o anuncio
  -- disser outro numero. O saldo do sistema erra por quebra, furto e contagem,
  -- quase sempre para menos, e num marketplace cancelar por falta custa
  -- reputacao.
  "safety_stock" numeric(18,6) NOT NULL DEFAULT 0,

  "is_active"    boolean NOT NULL DEFAULT true,
  "created_at"   timestamptz NOT NULL DEFAULT now(),
  "updated_at"   timestamptz NOT NULL DEFAULT now(),
  "created_by"   uuid,
  "updated_by"   uuid,
  "deleted_at"   timestamptz,

  -- Chave COMPOSTA, e nao FK simples: uma FK simples prova que a filial existe,
  -- e nao que ela e desta empresa. A conferencia de FK roda como dono da tabela,
  -- por fora da policy de RLS, entao a RLS nao pega (CLAUDE.md, defeito 1).
  CONSTRAINT "ecommerce_channels_filial_fk"
    FOREIGN KEY ("company_id", "branch_id")
    REFERENCES "branches" ("company_id", "id"),
  CONSTRAINT "ecommerce_channels_deposito_fk"
    FOREIGN KEY ("company_id", "warehouse_id")
    REFERENCES "inventory_warehouses" ("company_id", "id"),

  CONSTRAINT "uq_ecommerce_channel_por_empresa" UNIQUE ("company_id", "id"),
  CONSTRAINT "ck_ecommerce_channel_kind"
    CHECK ("kind" IN ('storefront', 'marketplace')),
  CONSTRAINT "ck_ecommerce_channel_reserva"
    CHECK ("safety_stock" >= 0)
);
--> statement-breakpoint

CREATE UNIQUE INDEX "uq_ecommerce_channel_codigo"
  ON "ecommerce_channels" ("company_id", "code")
  WHERE "deleted_at" IS NULL;
--> statement-breakpoint

-- Unico na INSTALACAO, nao por empresa. Duas empresas com a mesma chave
-- publica fariam a vitrine de uma responder com o catalogo da outra - e como a
-- chave e o que resolve a empresa, nao haveria escopo para desempatar.
CREATE UNIQUE INDEX "uq_ecommerce_channel_chave_publica"
  ON "ecommerce_channels" ("public_key")
  WHERE "public_key" IS NOT NULL AND "deleted_at" IS NULL;
--> statement-breakpoint

ALTER TABLE "ecommerce_channels" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "ecommerce_channels" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "ecommerce_channels"
  USING (company_id = nexora_current_company())
  WITH CHECK (company_id = nexora_current_company());
--> statement-breakpoint
CREATE TRIGGER touch_updated BEFORE UPDATE ON "ecommerce_channels"
  FOR EACH ROW EXECUTE FUNCTION nexora_touch_updated();
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- A funcao que resolve a empresa a partir da chave publica
-- ---------------------------------------------------------------------------
--
-- Este e o unico ponto do sistema que le uma tabela com company_id SEM escopo,
-- e ele existe por necessidade mecanica: a vitrine e anonima, entao no instante
-- da consulta ainda nao ha empresa para publicar em `app.company_id`. Com a RLS
-- valendo, a busca pela chave devolveria zero linhas - e a vitrine responderia
-- "loja nao encontrada" para toda loja que existe.
--
-- O buraco e estreito de proposito, e as tres restricoes abaixo sao o que o
-- tornam aceitavel:
--
--   1. Devolve APENAS os dois identificadores. Nao devolve nome, credencial,
--      deposito nem qualquer outra coluna - quem quiser mais tem de abrir uma
--      transacao com escopo, ja sabendo a empresa, e passar pela RLS como todo
--      o resto.
--   2. So enxerga canal ATIVO e nao removido. Desligar o canal apaga a vitrine
--      na requisicao seguinte, sem restart.
--   3. `STABLE` e sem efeito: nao escreve nada, em nenhum caminho.
--
-- SECURITY DEFINER e o que faz a funcao rodar como dona da tabela, por fora da
-- policy. Sem `search_path` fixo, um schema plantado na frente do `public`
-- poderia trocar a tabela lida por outra - e a funcao entregaria a resposta de
-- quem a plantou.
CREATE OR REPLACE FUNCTION nexora_ecommerce_canal_por_chave(chave text)
RETURNS TABLE (company_id uuid, channel_id uuid)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT c."company_id", c."id"
  FROM "ecommerce_channels" c
  WHERE c."public_key" = chave
    AND c."is_active" = true
    AND c."deleted_at" IS NULL
  LIMIT 1;
$$;
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- O anuncio
-- ---------------------------------------------------------------------------
--
-- A decisao de publicar um produto num canal, com o que aquele canal mostra
-- dele. Nao e uma copia do produto: titulo e descricao aqui sao SOBRESCRITAS
-- opcionais, e o que nao for preenchido vem do cadastro. Copiar o produto
-- inteiro faria a vitrine envelhecer sozinha - o nome mudaria no cadastro e
-- continuaria antigo na internet, calado.
CREATE TABLE "ecommerce_publications" (
  "id"          uuid PRIMARY KEY NOT NULL,
  "company_id"  uuid NOT NULL REFERENCES "companies"("id"),
  "channel_id"  uuid NOT NULL,
  "product_id"  uuid NOT NULL,

  "title"       text,
  "description" text,
  -- Preco do anuncio. Nulo cai para o preco de tabela do cadastro.
  "price"       numeric(18,6),
  -- Reserva propria deste anuncio. Nula cai para a do canal.
  "safety_stock" numeric(18,6),

  "is_published" boolean NOT NULL DEFAULT false,
  "published_at" timestamptz,

  -- O id que o marketplace deu a este anuncio. E por ele que o pedido de la
  -- volta a apontar para o produto daqui.
  "external_listing_id" varchar(80),

  "created_at"  timestamptz NOT NULL DEFAULT now(),
  "updated_at"  timestamptz NOT NULL DEFAULT now(),
  "created_by"  uuid,
  "updated_by"  uuid,

  CONSTRAINT "ecommerce_publications_canal_fk"
    FOREIGN KEY ("company_id", "channel_id")
    REFERENCES "ecommerce_channels" ("company_id", "id"),
  CONSTRAINT "ecommerce_publications_produto_fk"
    FOREIGN KEY ("company_id", "product_id")
    REFERENCES "registry_products" ("company_id", "id"),

  CONSTRAINT "uq_ecommerce_publication_por_empresa" UNIQUE ("company_id", "id"),
  CONSTRAINT "ck_ecommerce_publication_preco"
    CHECK ("price" IS NULL OR "price" > 0),
  CONSTRAINT "ck_ecommerce_publication_reserva"
    CHECK ("safety_stock" IS NULL OR "safety_stock" >= 0)
);
--> statement-breakpoint

-- Um produto tem UM anuncio por canal. Dois anuncios do mesmo produto no mesmo
-- canal dariam dois precos para a mesma coisa, e a vitrine mostraria um dos
-- dois conforme a ordem fisica das linhas - que muda com um VACUUM.
CREATE UNIQUE INDEX "uq_ecommerce_publication_produto"
  ON "ecommerce_publications" ("company_id", "channel_id", "product_id");
--> statement-breakpoint

CREATE INDEX "ix_ecommerce_publications_vitrine"
  ON "ecommerce_publications" ("company_id", "channel_id", "is_published");
--> statement-breakpoint

ALTER TABLE "ecommerce_publications" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "ecommerce_publications" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "ecommerce_publications"
  USING (company_id = nexora_current_company())
  WITH CHECK (company_id = nexora_current_company());
--> statement-breakpoint
CREATE TRIGGER touch_updated BEFORE UPDATE ON "ecommerce_publications"
  FOR EACH ROW EXECUTE FUNCTION nexora_touch_updated();
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- O pedido que chega de fora
-- ---------------------------------------------------------------------------
--
-- Todo outro documento deste sistema nasce de alguem autenticado que respondera
-- por ele. Este nasce de um desconhecido na internet, ou de um marketplace que
-- reentrega o mesmo aviso tres vezes quando nao recebe confirmacao rapido.
--
-- Por isso ele tem tabela propria e um estado a mais no comeco: `recebido` e o
-- lugar onde um pedido pode ser examinado, recusado ou cancelado ANTES de
-- existir como venda - antes de baixar estoque, gerar titulo e entrar no
-- faturamento.
CREATE TABLE "ecommerce_orders" (
  "id"          uuid PRIMARY KEY NOT NULL,
  "company_id"  uuid NOT NULL REFERENCES "companies"("id"),
  "channel_id"  uuid NOT NULL,
  "branch_id"   uuid NOT NULL,

  -- O identificador do pedido NO CANAL. E a chave da idempotencia: o mesmo
  -- aviso entregue duas vezes tem o mesmo external_id, e o indice unico abaixo
  -- transforma a segunda entrega em conflito - no BANCO, e nao numa leitura
  -- seguida de escrita, que duas entregas simultaneas atravessam juntas.
  "external_id" varchar(120) NOT NULL,
  -- O numero que o cliente ve no e-mail do marketplace. So para a tela.
  "external_number" varchar(60),

  "status"      varchar(12) NOT NULL DEFAULT 'recebido',

  -- Quem comprou, como o canal informou. NAO e o cadastro de parceiro: quem
  -- compra uma vez no site nao vira cliente do ERP automaticamente, e criar um
  -- parceiro por pedido encheria o cadastro de linhas que ninguem pediu. O
  -- vinculo com o parceiro acontece no ACEITE, e ai com decisao humana.
  "customer_name"     text NOT NULL,
  "customer_document" varchar(20),
  "customer_email"    varchar(160),
  "customer_phone"    varchar(30),

  "shipping_address"  text,
  "shipping_city"     varchar(120),
  "shipping_state"    varchar(2),
  "shipping_zip"      varchar(9),

  -- Congelados: o preco do anuncio muda a cada hora, e o pedido carrega o preco
  -- com que foi feito, para sempre (a mesma regra de sales_order_items).
  "items_total" numeric(18,6) NOT NULL DEFAULT 0,
  "freight"     numeric(18,6) NOT NULL DEFAULT 0,
  "discount"    numeric(18,6) NOT NULL DEFAULT 0,
  "total"       numeric(18,6) NOT NULL DEFAULT 0,

  -- O total que o CANAL afirmou. Recalculamos e comparamos: ignorar o numero
  -- dele deixaria o pedido entrar com o nosso e o cliente cobrado por outro.
  -- A divergencia nao derruba o pedido - marca para conferencia humana.
  "channel_total" numeric(18,6),
  "divergent"     boolean NOT NULL DEFAULT false,

  -- Preenchido no aceite. A venda e que passa a mandar dali em diante.
  "sale_id"     uuid,
  "accepted_at" timestamptz,

  -- Preenchidos na recusa. Motivo fechado, para que "por que estamos recusando
  -- tanto?" tenha resposta por consulta, e nao por leitura de texto livre.
  "refusal_reason" varchar(30),
  "refusal_note"   text,

  "placed_at"   timestamptz NOT NULL,
  "notes"       text,
  "created_at"  timestamptz NOT NULL DEFAULT now(),
  "updated_at"  timestamptz NOT NULL DEFAULT now(),
  "created_by"  uuid,
  "updated_by"  uuid,

  CONSTRAINT "ecommerce_orders_canal_fk"
    FOREIGN KEY ("company_id", "channel_id")
    REFERENCES "ecommerce_channels" ("company_id", "id"),
  CONSTRAINT "ecommerce_orders_filial_fk"
    FOREIGN KEY ("company_id", "branch_id")
    REFERENCES "branches" ("company_id", "id"),
  -- A venda que este pedido virou. Chave COMPOSTA, como o PDV ja faz com o
  -- mesmo alvo: uma FK simples provaria que a venda existe, e nao que ela e
  -- desta empresa - e a conferencia de FK roda como dono da tabela, por fora da
  -- policy de RLS, entao a RLS nao pega (CLAUDE.md, defeito 1).
  CONSTRAINT "ecommerce_orders_venda_fk"
    FOREIGN KEY ("company_id", "sale_id")
    REFERENCES "sales_orders" ("company_id", "id"),

  CONSTRAINT "uq_ecommerce_order_por_empresa" UNIQUE ("company_id", "id"),
  CONSTRAINT "ck_ecommerce_order_status"
    CHECK ("status" IN ('recebido', 'aceito', 'recusado', 'cancelado')),
  CONSTRAINT "ck_ecommerce_order_motivo"
    CHECK ("refusal_reason" IS NULL OR "refusal_reason" IN
      ('sem_estoque', 'suspeita_de_fraude', 'endereco_invalido', 'preco_incorreto', 'outro')),

  -- `aceito` sem venda e mentira; venda sem `aceito` tambem. O estado e a venda
  -- andam juntos ou nao andam - deixar os dois se soltarem daria um pedido que
  -- diz "virou venda" sem venda nenhuma do outro lado.
  CONSTRAINT "ck_ecommerce_order_aceite_tem_venda"
    CHECK (("status" = 'aceito') = ("sale_id" IS NOT NULL)),
  -- Recusado sem motivo esvazia a unica pergunta que a recusa responde.
  CONSTRAINT "ck_ecommerce_order_recusa_tem_motivo"
    CHECK (("status" = 'recusado') = ("refusal_reason" IS NOT NULL))
);
--> statement-breakpoint

-- A IDEMPOTENCIA, e ela mora aqui e nao no codigo.
--
-- Marketplace reentrega. A implementacao obvia - "consulta se ja existe, se nao
-- existir insere" - sao duas transacoes com uma janela no meio, e duas entregas
-- simultaneas passam pela janela juntas: as duas consultam, as duas nao acham,
-- as duas inserem. Dois pedidos, duas vendas, uma peca no galpao.
--
-- Com o indice unico, a segunda insercao levanta conflito e o servico o traduz
-- em "ja recebido" - o que e a resposta certa, e a unica que nao depende de
-- sorte de agendamento.
CREATE UNIQUE INDEX "uq_ecommerce_order_externo"
  ON "ecommerce_orders" ("company_id", "channel_id", "external_id");
--> statement-breakpoint

CREATE INDEX "ix_ecommerce_orders_fila"
  ON "ecommerce_orders" ("company_id", "status", "placed_at");
--> statement-breakpoint

ALTER TABLE "ecommerce_orders" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "ecommerce_orders" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "ecommerce_orders"
  USING (company_id = nexora_current_company())
  WITH CHECK (company_id = nexora_current_company());
--> statement-breakpoint
CREATE TRIGGER touch_updated BEFORE UPDATE ON "ecommerce_orders"
  FOR EACH ROW EXECUTE FUNCTION nexora_touch_updated();
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- Os itens do pedido
-- ---------------------------------------------------------------------------
CREATE TABLE "ecommerce_order_items" (
  "id"          uuid PRIMARY KEY NOT NULL,
  "company_id"  uuid NOT NULL REFERENCES "companies"("id"),
  "order_id"    uuid NOT NULL,
  "product_id"  uuid NOT NULL,

  "description" text NOT NULL,
  "unit_code"   varchar(6) NOT NULL DEFAULT 'UN',
  "quantity"    numeric(18,6) NOT NULL,
  "unit_price"  numeric(18,6) NOT NULL,
  "discount"    numeric(18,6) NOT NULL DEFAULT 0,
  "total"       numeric(18,6) NOT NULL,

  "created_at"  timestamptz NOT NULL DEFAULT now(),
  "updated_at"  timestamptz NOT NULL DEFAULT now(),
  "created_by"  uuid,
  "updated_by"  uuid,

  CONSTRAINT "ecommerce_order_items_pedido_fk"
    FOREIGN KEY ("company_id", "order_id")
    REFERENCES "ecommerce_orders" ("company_id", "id") ON DELETE CASCADE,
  CONSTRAINT "ecommerce_order_items_produto_fk"
    FOREIGN KEY ("company_id", "product_id")
    REFERENCES "registry_products" ("company_id", "id"),

  CONSTRAINT "uq_ecommerce_order_item_por_pedido"
    UNIQUE ("company_id", "order_id", "id"),
  CONSTRAINT "ck_ecommerce_order_item_quantidade"
    CHECK ("quantity" > 0),
  CONSTRAINT "ck_ecommerce_order_item_preco"
    CHECK ("unit_price" >= 0)
);
--> statement-breakpoint

CREATE INDEX "ix_ecommerce_order_items_pedido"
  ON "ecommerce_order_items" ("company_id", "order_id");
--> statement-breakpoint

-- Para o calculo do pendente: quanto de CADA produto esta preso em pedido ainda
-- nao aceito. Sem este indice a consulta varre todos os itens da empresa a cada
-- consulta de vitrine.
CREATE INDEX "ix_ecommerce_order_items_produto"
  ON "ecommerce_order_items" ("company_id", "product_id");
--> statement-breakpoint

ALTER TABLE "ecommerce_order_items" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "ecommerce_order_items" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "ecommerce_order_items"
  USING (company_id = nexora_current_company())
  WITH CHECK (company_id = nexora_current_company());
--> statement-breakpoint
CREATE TRIGGER touch_updated BEFORE UPDATE ON "ecommerce_order_items"
  FOR EACH ROW EXECUTE FUNCTION nexora_touch_updated();
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- O pedido que virou venda nao se apaga
-- ---------------------------------------------------------------------------
--
-- Ele e a prova de onde a venda veio: o endereco que o cliente digitou, o preco
-- que o site mostrou, o que o canal informou de total. Apagar a linha deixaria
-- a venda sem origem, e a pergunta "por que vendemos isto por R$ 89?" sem
-- resposta - inclusive numa disputa com o consumidor, que e quando ela e feita.
--
-- Pedido recebido, recusado ou cancelado PODE ser apagado: ele nunca virou
-- negocio. Isto nao e bloqueio de dado do cliente (regra 1 do CLAUDE.md) - o
-- pedido continua legivel, exportavel e migravel; o que a regra impede e apagar
-- a origem de um documento que existe.
CREATE OR REPLACE FUNCTION nexora_ecommerce_pedido_aceito_imutavel()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF OLD."sale_id" IS NOT NULL THEN
    RAISE EXCEPTION 'pedido % ja virou a venda %: apagar a linha deixaria a venda sem origem',
      OLD."id", OLD."sale_id"
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN OLD;
END;
$$;
--> statement-breakpoint

CREATE TRIGGER nexora_ecommerce_pedido_aceito_imutavel
  BEFORE DELETE ON "ecommerce_orders"
  FOR EACH ROW EXECUTE FUNCTION nexora_ecommerce_pedido_aceito_imutavel();
--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- O aceite nao volta atras
-- ---------------------------------------------------------------------------
--
-- Trocar a venda de um pedido ja aceito, ou desfazer o aceite por UPDATE,
-- deixaria uma venda orfa no faturamento - baixada do estoque, com titulo
-- emitido, e sem nada apontando para ela. Desfazer e uma DEVOLUCAO no modulo de
-- Vendas, que estorna as duas coisas; nao e um UPDATE aqui.
CREATE OR REPLACE FUNCTION nexora_ecommerce_aceite_nao_volta()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF OLD."sale_id" IS NOT NULL AND NEW."sale_id" IS DISTINCT FROM OLD."sale_id" THEN
    RAISE EXCEPTION 'pedido % ja aponta para a venda %: desfazer o aceite deixaria a venda orfa - use a devolucao em Vendas',
      OLD."id", OLD."sale_id"
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD."status" = 'aceito' AND NEW."status" <> 'aceito' THEN
    RAISE EXCEPTION 'pedido % ja foi aceito: use a devolucao em Vendas', OLD."id"
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint

CREATE TRIGGER nexora_ecommerce_aceite_nao_volta
  BEFORE UPDATE ON "ecommerce_orders"
  FOR EACH ROW EXECUTE FUNCTION nexora_ecommerce_aceite_nao_volta();
