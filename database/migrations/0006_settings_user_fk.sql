-- `settings.user_id` ganha a foreign key que faltava.
--
-- A coluna nasceu sem referencia por acidente de ordem de importacao no schema
-- TypeScript (settings e declarado antes de users), e a convencao do projeto e
-- que toda referencia tem integridade no banco. Sem ela, apagar um usuario
-- deixava a preferencia dele apontando para o nada.
--
-- ON DELETE CASCADE: a preferencia pessoal de um usuario nao sobrevive a ele.
-- Configuracao de empresa e de filial nao passa por esta coluna.

DELETE FROM "settings"
  WHERE user_id IS NOT NULL AND user_id NOT IN (SELECT id FROM "users");
--> statement-breakpoint
ALTER TABLE "settings" ADD CONSTRAINT "settings_user_id_fk"
  FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE;
