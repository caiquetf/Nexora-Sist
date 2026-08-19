-- Identidade da instalacao e licenca ativa (LICENSING.md 3 e 8).
--
-- `installation` tem UMA linha, garantida pelo banco e nao por disciplina de
-- quem escreve o proximo INSERT: a coluna `singleton` so aceita `true` pelo
-- CHECK, e o indice unico sobre ela impede a segunda linha. Duas identidades
-- numa instalacao significariam duas licencas validas ao mesmo tempo, com
-- metade do sistema respondendo por cada uma - o tipo de defeito que aparece
-- meses depois, no cliente, como comportamento inexplicavel.
--
-- Nenhuma das duas tabelas tem `company_id`, e por isso nenhuma entra na Row
-- Level Security: a instalacao e ANTERIOR a qualquer empresa, vale para todas, e
-- a partida precisa le-la antes de existir requisicao - logo, antes de existir
-- escopo. Mesma natureza de `users`.

CREATE TABLE "installation" (
	"id"                     uuid PRIMARY KEY NOT NULL,
	"code"                   varchar(20) NOT NULL,
	"license_envelope"       text,
	"license_applied_at"     timestamp with time zone,
	"license_applied_by"     uuid REFERENCES "users"("id"),
	"created_at"             timestamp with time zone DEFAULT now() NOT NULL,
	"singleton"              boolean DEFAULT true NOT NULL,
	CONSTRAINT "ck_installation_singleton" CHECK ("singleton" = true)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "uq_installation_singleton" ON "installation" USING btree ("singleton");
--> statement-breakpoint
CREATE UNIQUE INDEX "uq_installation_code" ON "installation" USING btree ("code");
--> statement-breakpoint

-- Historico: toda licenca aplicada fica registrada, inclusive a substituida.
-- Numa disputa comercial, ou num chamado do tipo "isso funcionava semana
-- passada", a pergunta e sempre qual licenca estava valendo e desde quando - e
-- essa resposta nao pode depender de log rotacionado.
CREATE TABLE "license_history" (
	"id"          uuid PRIMARY KEY NOT NULL,
	"license_id"  varchar(64) NOT NULL,
	"envelope"    text NOT NULL,
	"source"      varchar(16) NOT NULL,
	"applied_at"  timestamp with time zone DEFAULT now() NOT NULL,
	"applied_by"  uuid REFERENCES "users"("id"),
	CONSTRAINT "ck_license_history_source" CHECK ("source" IN ('file', 'api', 'heartbeat'))
);
--> statement-breakpoint
CREATE INDEX "ix_license_history_applied" ON "license_history" USING btree ("applied_at" DESC);
