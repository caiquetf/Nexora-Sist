-- A REGRA TRIBUTARIA: a tabela que decide o imposto.
--
-- O calculo (`domain/tributos.ts`) recebe a regra pronta e aplica. Qual regra
-- vale para este produto, nesta operacao e para este destino se decide aqui - e
-- os dois erram de formas diferentes: o calculo erra o numero, e a resolucao
-- erra a regra INTEIRA, com um numero que continua plausivel.
--
-- ---------------------------------------------------------------------------
-- Como uma regra e escolhida
-- ---------------------------------------------------------------------------
--
-- Cada dimensao aceita NULO como CURINGA: uma regra com `ncm` preenchido e o
-- resto nulo vale para aquele NCM em qualquer destino, para qualquer perfil de
-- cliente e em qualquer operacao. Vence a regra MAIS ESPECIFICA que casa.
--
-- A precedencia e fixa, e da mais para a menos especifica:
--
--     produto > NCM > UF de destino > perfil do cliente > operacao
--
-- "Mais especifica" precisa ser uma ordem TOTAL, senao duas regras empatam e o
-- banco devolve uma das duas conforme a ordem fisica das linhas - que muda com
-- um VACUUM. O mesmo pedido daria impostos diferentes em dias diferentes, sem
-- erro nenhum. Por isso duas coisas, e as duas no BANCO:
--
-- 1. `specificity` e coluna GERADA, e nao escrita pela aplicacao (CLAUDE.md,
--    defeito 4). Pesos em potencia de dois somados dao uma ordem total, e uma
--    rota nova que esquecesse de recalcular nao tem como existir.
--
-- 2. `NULLS NOT DISTINCT` no indice unico. O padrao do PostgreSQL e tratar
--    cada NULO como distinto de qualquer outro, entao a unicidade normal
--    deixaria entrar DUAS regras curinga identicas - as duas com a mesma
--    especificidade, empatadas. Sem esta clausula a garantia 1 nao vale nada.
--
-- ---------------------------------------------------------------------------
-- O que esta tabela AINDA nao faz: vigencia
-- ---------------------------------------------------------------------------
--
-- Nao ha `valid_from`/`valid_to`. Aliquota muda por lei, e uma mudanca agendada
-- para o dia 1 precisaria disso. Ficou de fora porque periodo que se sobrepoe
-- reabre exatamente o empate que o resto desta tabela existe para impedir, e
-- impedi-lo de verdade pede constraint de exclusao com `btree_gist` - extensao
-- que exige privilegio que a migration nao tem no cliente.
--
-- Nao e um esquecimento, e nao quebra documento antigo: o imposto calculado e
-- gravado no documento como FATO daquela emissao, e nao recalculado na leitura.
-- Trocar a aliquota hoje nao mexe na nota de ontem.

CREATE TABLE "fiscal_tax_rules" (
  "id"          uuid PRIMARY KEY NOT NULL,
  "company_id"  uuid NOT NULL REFERENCES "companies"("id"),

  -- ---------------------------------------------------------------------
  -- As dimensoes. NULO e curinga.
  -- ---------------------------------------------------------------------
  "product_id"         uuid,
  "ncm"                varchar(8),
  "destination_state"  varchar(2),
  -- Quem e o destinatario, do ponto de vista do ICMS. E ele que decide se ha
  -- DIFAL: consumidor final NAO contribuinte gera DIFAL, contribuinte nao.
  "customer_profile"   varchar(20),
  "operation"          varchar(20),

  -- ---------------------------------------------------------------------
  -- A regra
  -- ---------------------------------------------------------------------
  -- CFOP sugerido. So os tres ultimos digitos importam: o primeiro e
  -- consequencia do sentido e do ambito, e quem o resolve e o dominio.
  "cfop"               varchar(4),

  "icms_situation"     varchar(3) NOT NULL,
  "icms_rate"                numeric(18,10) NOT NULL DEFAULT 0,
  "icms_base_reduction"      numeric(18,10) NOT NULL DEFAULT 0,
  "fcp_rate"                 numeric(18,10) NOT NULL DEFAULT 0,
  -- Aliquota INTERNA do estado de destino: e ela que forma o ST.
  "icms_st_rate"             numeric(18,10) NOT NULL DEFAULT 0,
  "mva"                      numeric(18,10) NOT NULL DEFAULT 0,
  "icms_st_base_reduction"   numeric(18,10) NOT NULL DEFAULT 0,
  "ipi_rate"                 numeric(18,10) NOT NULL DEFAULT 0,
  "pis_rate"                 numeric(18,10) NOT NULL DEFAULT 0,
  "cofins_rate"              numeric(18,10) NOT NULL DEFAULT 0,
  "ipi_in_icms_base"         boolean NOT NULL DEFAULT false,

  -- Peso da regra na disputa. GERADA: a aplicacao nao escreve, e nao tem como
  -- esquecer de atualizar.
  "specificity" integer NOT NULL GENERATED ALWAYS AS (
    (CASE WHEN "product_id"        IS NULL THEN 0 ELSE 16 END) +
    (CASE WHEN "ncm"               IS NULL THEN 0 ELSE  8 END) +
    (CASE WHEN "destination_state" IS NULL THEN 0 ELSE  4 END) +
    (CASE WHEN "customer_profile"  IS NULL THEN 0 ELSE  2 END) +
    (CASE WHEN "operation"         IS NULL THEN 0 ELSE  1 END)
  ) STORED,

  "created_at"  timestamptz NOT NULL DEFAULT now(),
  "updated_at"  timestamptz NOT NULL DEFAULT now(),
  "created_by"  uuid,
  "updated_by"  uuid,

  CONSTRAINT "fiscal_tax_rules_produto_fk"
    FOREIGN KEY ("company_id", "product_id")
    REFERENCES "registry_products" ("company_id", "id"),

  CONSTRAINT "uq_fiscal_tax_rule_por_empresa" UNIQUE ("company_id", "id"),

  -- Aliquota e FRACAO, e nunca percentual.
  --
  -- 18 no lugar de 0,18 multiplica o imposto por cem e sai como um numero -
  -- nao como erro. O teto em 1 e o que separa "aliquota de 18%" de "aliquota
  -- de 1800%", e nenhum tributo deste sistema passa de 100% da base.
  CONSTRAINT "ck_fiscal_rule_aliquotas" CHECK (
    "icms_rate"              BETWEEN 0 AND 1 AND
    "icms_base_reduction"    BETWEEN 0 AND 1 AND
    "fcp_rate"               BETWEEN 0 AND 1 AND
    "icms_st_rate"           BETWEEN 0 AND 1 AND
    "icms_st_base_reduction" BETWEEN 0 AND 1 AND
    "ipi_rate"               BETWEEN 0 AND 1 AND
    "pis_rate"               BETWEEN 0 AND 1 AND
    "cofins_rate"            BETWEEN 0 AND 1
  ),

  -- A MVA passa de 100% com frequencia (MVA de 120% e comum), entao aqui so o
  -- piso. Negativa, porem, reduziria a base do ST abaixo do valor da propria
  -- mercadoria - e nao existe substituicao que devolva imposto.
  CONSTRAINT "ck_fiscal_rule_mva" CHECK ("mva" >= 0),

  -- A situacao e de uma das duas tabelas, e nunca um codigo inventado.
  CONSTRAINT "ck_fiscal_rule_situacao" CHECK (
    "icms_situation" IN (
      '00','10','20','30','40','41','50','51','60','70','90',
      '101','102','103','201','202','203','300','400','500','900'
    )
  ),

  CONSTRAINT "ck_fiscal_rule_ncm" CHECK ("ncm" IS NULL OR "ncm" ~ '^[0-9]{8}$'),
  CONSTRAINT "ck_fiscal_rule_cfop" CHECK ("cfop" IS NULL OR "cfop" ~ '^[123567][0-9]{3}$'),
  CONSTRAINT "ck_fiscal_rule_uf" CHECK (
    "destination_state" IS NULL OR "destination_state" ~ '^[A-Z]{2}$'
  ),
  CONSTRAINT "ck_fiscal_rule_perfil" CHECK (
    "customer_profile" IS NULL OR
    "customer_profile" IN ('contribuinte', 'nao_contribuinte', 'consumidor_final')
  ),
  CONSTRAINT "ck_fiscal_rule_operacao" CHECK (
    "operation" IS NULL OR
    "operation" IN ('venda', 'devolucao', 'transferencia', 'remessa', 'bonificacao')
  )
);
--> statement-breakpoint

-- Duas regras com as MESMAS dimensoes empatariam na especificidade, e o banco
-- devolveria uma das duas conforme a ordem fisica das linhas.
--
-- `NULLS NOT DISTINCT` e o que faz isto valer para as regras curinga: sem ele,
-- duas linhas com todas as dimensoes nulas seriam consideradas diferentes
-- entre si - cada NULO e distinto de qualquer outro no padrao do PostgreSQL -
-- e as duas entrariam.
CREATE UNIQUE INDEX "uq_fiscal_tax_rule_dimensoes"
  ON "fiscal_tax_rules" (
    "company_id", "product_id", "ncm", "destination_state", "customer_profile", "operation"
  )
  NULLS NOT DISTINCT;
--> statement-breakpoint

-- A resolucao filtra por empresa e ordena por especificidade. O indice cobre
-- as duas pontas: sem ele, cada item de cada nota faria varredura da tabela.
CREATE INDEX "ix_fiscal_tax_rule_resolucao"
  ON "fiscal_tax_rules" ("company_id", "specificity" DESC);
--> statement-breakpoint

ALTER TABLE "fiscal_tax_rules" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "fiscal_tax_rules" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "fiscal_tax_rules"
  USING (company_id = nexora_current_company())
  WITH CHECK (company_id = nexora_current_company());
--> statement-breakpoint
CREATE TRIGGER nexora_touch_updated BEFORE UPDATE ON "fiscal_tax_rules"
  FOR EACH ROW EXECUTE FUNCTION nexora_touch_updated();
