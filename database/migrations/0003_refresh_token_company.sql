-- A sessao passa a lembrar em qual empresa foi aberta.
--
-- Sem esta coluna, o refresh escolhia a primeira empresa da lista de acessos do
-- usuario, e nao aquela em que ele havia entrado. Um usuario com acesso a duas
-- empresas trocava de empresa E DE PAPEL a cada renovacao de token, sem acao
-- dele e sem registro: entrava como viewer na empresa B e voltava como admin na
-- empresa A.
--
-- Sessoes existentes sao invalidadas de proposito: nao ha como descobrir
-- retroativamente em qual empresa cada uma foi aberta, e chutar seria repetir o
-- mesmo defeito. Todos entram de novo uma vez.

DELETE FROM "refresh_tokens";
--> statement-breakpoint
ALTER TABLE "refresh_tokens" ADD COLUMN "company_id" uuid NOT NULL
  REFERENCES "companies"("id");
--> statement-breakpoint
CREATE INDEX "ix_refresh_company" ON "refresh_tokens" ("company_id");
