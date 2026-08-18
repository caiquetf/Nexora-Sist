-- `updated_at` e `updated_by` passam a ser mantidos pelo banco.
--
-- As colunas existiam e a convencao estava documentada, mas nada as atualizava:
-- o Drizzle nao faz isso sozinho e nenhum caminho do codigo as tocava. O valor
-- ficava congelado na criacao, entao a coluna mentia - pior do que nao existir,
-- porque alguem confiaria nela.
--
-- Como trigger, e nao como responsabilidade de quem escreve o UPDATE, porque a
-- alternativa depende de lembrar em cada caso de uso, em cada modulo, para
-- sempre. Aqui vale tambem para SQL cru, para seed e para modulo de terceiro.
--
-- `updated_by` vem de `app.user_id`, publicado por withTenantTransaction junto
-- com o escopo da empresa. Fora de uma transacao com escopo - uma rotina do
-- sistema, por exemplo - fica nulo, que e a resposta honesta: nao houve
-- usuario.

CREATE OR REPLACE FUNCTION nexora_touch_updated() RETURNS trigger AS $$
BEGIN
  NEW.updated_at := now();
  BEGIN
    NEW.updated_by := NULLIF(current_setting('app.user_id', true), '')::uuid;
  EXCEPTION WHEN undefined_column THEN
    -- Nem toda tabela com updated_at tem updated_by.
    NULL;
  END;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER touch_updated BEFORE UPDATE ON "companies"
  FOR EACH ROW EXECUTE FUNCTION nexora_touch_updated();
--> statement-breakpoint
CREATE TRIGGER touch_updated BEFORE UPDATE ON "branches"
  FOR EACH ROW EXECUTE FUNCTION nexora_touch_updated();
--> statement-breakpoint
CREATE TRIGGER touch_updated BEFORE UPDATE ON "users"
  FOR EACH ROW EXECUTE FUNCTION nexora_touch_updated();
--> statement-breakpoint
CREATE TRIGGER touch_updated BEFORE UPDATE ON "user_company_access"
  FOR EACH ROW EXECUTE FUNCTION nexora_touch_updated();
--> statement-breakpoint
CREATE TRIGGER touch_updated BEFORE UPDATE ON "user_branch_access"
  FOR EACH ROW EXECUTE FUNCTION nexora_touch_updated();
--> statement-breakpoint
-- settings tem updated_at e updated_by, mas nao o restante das colunas de
-- auditoria; o mesmo gatilho serve.
CREATE TRIGGER touch_updated BEFORE UPDATE ON "settings"
  FOR EACH ROW EXECUTE FUNCTION nexora_touch_updated();
