-- Separacao de papeis do banco. Executado UMA vez pelo instalador, como
-- superusuario, antes da primeira migration.
--
-- Por que isto existe: Row Level Security nao se aplica a superusuario nem a
-- papel com BYPASSRLS. Se a aplicacao conectar como superusuario - o padrao
-- preguicoso de instalador de ERP - todas as policies do 0001_rls.sql viram
-- decoracao e o isolamento multiempresa fica valendo apenas pela camada de
-- aplicacao, sem a segunda barreira que prometemos.
--
-- Dois papeis, com responsabilidades diferentes:
--
--   nexora_owner  dono do schema. Executa migrations (DDL). Nao e superusuario,
--                 entao FORCE ROW LEVEL SECURITY tambem vale para ele.
--   nexora_app    o papel da aplicacao em execucao. So DML. Nenhuma permissao
--                 de DDL, entao um defeito na aplicacao nao consegue alterar
--                 estrutura nem desligar policy.

\set ON_ERROR_STOP on

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'nexora_owner') THEN
    CREATE ROLE nexora_owner LOGIN PASSWORD :'owner_password';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'nexora_app') THEN
    CREATE ROLE nexora_app LOGIN PASSWORD :'app_password';
  END IF;
END
$$;

-- Nenhum dos dois pode ser superusuario nem contornar RLS. Reafirmado aqui para
-- que um ALTER manual em producao seja revertido no proximo bootstrap.
ALTER ROLE nexora_owner NOSUPERUSER NOBYPASSRLS NOCREATEROLE;
ALTER ROLE nexora_app   NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB;

GRANT CONNECT ON DATABASE :"database" TO nexora_owner, nexora_app;
GRANT USAGE ON SCHEMA public TO nexora_owner, nexora_app;
GRANT CREATE ON SCHEMA public TO nexora_owner;

-- A aplicacao le e escreve, e nada alem disso.
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO nexora_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO nexora_app;

-- Tabela criada por migration futura ja nasce com a concessao certa, sem
-- exigir que cada migration se lembre de conceder.
ALTER DEFAULT PRIVILEGES FOR ROLE nexora_owner IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO nexora_app;
ALTER DEFAULT PRIVILEGES FOR ROLE nexora_owner IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO nexora_app;
