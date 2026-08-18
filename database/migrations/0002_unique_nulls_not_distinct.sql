-- Corrige dois indices unicos que nao restringiam nada quando havia NULL.
--
-- Em SQL padrao, dois NULL NAO sao iguais, entao UNIQUE(a, b, c) permite
-- infinitas linhas com o mesmo (a, NULL, c). Nos dois casos abaixo o NULL e o
-- caso COMUM, nao a excecao:
--
--   document_sequences  branch_id NULL = serie da empresa inteira. Sem esta
--                       correcao, duas emissoes concorrentes criavam DUAS
--                       linhas de sequencia e ambas devolviam o numero 1 -
--                       numero de documento duplicado, encontrado pelo teste
--                       de concorrencia em numbering-audit.test.ts.
--
--   settings            company_id/branch_id/user_id NULL = configuracao de
--                       nivel sistema. Sem esta correcao, a mesma chave podia
--                       existir duas vezes no mesmo nivel, e qual delas vence
--                       dependeria da ordem de leitura.
--
-- NULLS NOT DISTINCT (PostgreSQL 15+) faz o indice tratar NULL como um valor
-- comparavel, que e a semantica que estas duas chaves sempre quiseram.

DROP INDEX IF EXISTS "uq_sequence_scope";
--> statement-breakpoint
CREATE UNIQUE INDEX "uq_sequence_scope"
  ON "document_sequences" ("company_id", "branch_id", "series") NULLS NOT DISTINCT;
--> statement-breakpoint
DROP INDEX IF EXISTS "uq_settings_scope";
--> statement-breakpoint
CREATE UNIQUE INDEX "uq_settings_scope"
  ON "settings" ("key", "company_id", "branch_id", "user_id") NULLS NOT DISTINCT;
