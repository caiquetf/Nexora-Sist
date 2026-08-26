-- O EMITENTE: o que a nota fiscal exige da empresa e da filial.
--
-- Mora no KERNEL, e nao no modulo fiscal, porque `companies` e `branches` sao
-- do kernel e um modulo nao altera tabela de outro (MODULE_SYSTEM.md 6). E
-- entra ANTES do modulo fiscal existir porque sem emitente completo nao ha nota
-- nenhuma: o XML da NF-e recusa o grupo `emit` incompleto, e a recusa vem da
-- SEFAZ, depois da venda concluida, com o cliente esperando a nota.
--
-- Nada aqui e obrigatorio no banco, e isso e deliberado: uma instalacao que
-- ainda nao emite nota nao pode ser impedida de cadastrar filial. Quem exige o
-- preenchimento e a EMISSAO, que recusa com a frase dizendo qual campo falta -
-- e nao um `NOT NULL` que quebra o cadastro de quem nem chegou na Fase 11.

-- ---------------------------------------------------------------------------
-- Empresa: o regime tributario
-- ---------------------------------------------------------------------------

-- O CRT decide a tributacao inteira, e nao um campo do XML.
--
-- No Simples Nacional a mercadoria sai com CSOSN e sem ICMS destacado; fora
-- dele, com CST e ICMS destacado. Sao dois caminhos de calculo diferentes, e
-- errar o regime nao produz um numero errado: produz uma nota que a SEFAZ
-- autoriza e o fisco glosa depois, com multa sobre o credito indevido que o
-- cliente da nota aproveitou.
--
-- Os codigos sao os da propria NF-e (campo `CRT`), e nao um enum inventado:
-- traduzir de um vocabulario proprio para o do XML e mais um lugar para errar.
ALTER TABLE "companies"
  ADD COLUMN "tax_regime" varchar(1);

ALTER TABLE "companies"
  ADD CONSTRAINT "ck_companies_tax_regime" CHECK (
    "tax_regime" IS NULL OR "tax_regime" IN ('1', '2', '3', '4')
  );

COMMENT ON COLUMN "companies"."tax_regime" IS
  'CRT da NF-e: 1 Simples Nacional, 2 Simples com excesso de sublimite, 3 Regime Normal, 4 MEI.';

-- ---------------------------------------------------------------------------
-- Filial: o estabelecimento emitente
-- ---------------------------------------------------------------------------

-- O endereco vive na FILIAL, e nao na empresa.
--
-- Quem emite a nota e o estabelecimento, e duas filiais da mesma empresa tem
-- enderecos, inscricoes estaduais e municipios diferentes - e o municipio
-- determina o ISS, a aliquota interna do ICMS e o DIFAL da operacao
-- interestadual. Guardar na empresa faria a segunda filial emitir com o
-- endereco da primeira, e o erro so aparece na fiscalizacao.
ALTER TABLE "branches"
  -- Inscricao estadual. `ISENTO` e valor legitimo, entao e texto e nao numero.
  ADD COLUMN "state_registration"     varchar(20),
  -- Inscricao municipal: exigida pela NFS-e, ignorada pela NF-e.
  ADD COLUMN "municipal_registration" varchar(20),
  -- Inscricao estadual de substituto tributario na UF de destino.
  ADD COLUMN "st_registration"        varchar(20),
  ADD COLUMN "cnae"                   varchar(7),

  ADD COLUMN "zip_code"   varchar(8),
  ADD COLUMN "street"     text,
  ADD COLUMN "number"     varchar(60),
  ADD COLUMN "complement" text,
  ADD COLUMN "district"   text,
  -- O codigo do IBGE, e nao o nome da cidade.
  --
  -- O XML pede `cMun`, e o nome e so acompanhamento. Guardar apenas o nome
  -- obrigaria a resolver "Santa Luzia" - que existe em oito estados - no
  -- momento da emissao, e a resolucao erraria calada.
  ADD COLUMN "city_code"  varchar(7),
  ADD COLUMN "city"       text,
  ADD COLUMN "state"      varchar(2),
  ADD COLUMN "phone"      varchar(20);

ALTER TABLE "branches"
  ADD CONSTRAINT "ck_branches_cep" CHECK (
    "zip_code" IS NULL OR "zip_code" ~ '^[0-9]{8}$'
  ),
  ADD CONSTRAINT "ck_branches_codigo_municipio" CHECK (
    "city_code" IS NULL OR "city_code" ~ '^[0-9]{7}$'
  ),
  ADD CONSTRAINT "ck_branches_cnae" CHECK (
    "cnae" IS NULL OR "cnae" ~ '^[0-9]{7}$'
  ),
  -- A UF em maiusculas, e das 27 que existem.
  --
  -- Sem isto, "sp" e "Sp" entram e o XML sai com a UF que a SEFAZ recusa - e a
  -- recusa chega como codigo numerico, longe da causa.
  ADD CONSTRAINT "ck_branches_uf" CHECK (
    "state" IS NULL OR "state" IN (
      'AC','AL','AP','AM','BA','CE','DF','ES','GO','MA','MT','MS','MG',
      'PA','PB','PR','PE','PI','RJ','RN','RS','RO','RR','SC','SP','SE','TO'
    )
  );

COMMENT ON COLUMN "branches"."city_code" IS
  'Codigo do municipio no IBGE (cMun do XML). O nome e acompanhamento.';
