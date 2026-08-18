#!/bin/bash
# Separacao de papeis do banco. Roda UMA vez, na inicializacao do PostgreSQL.
#
# A imagem oficial do PostgreSQL executa os arquivos de
# /docker-entrypoint-initdb.d na primeira subida, como superusuario. E o unico
# momento em que temos privilegio para criar papeis, e o lugar certo para
# estabelecer a separacao.
#
# Por que ela importa: Row Level Security NAO se aplica a superusuario nem a
# papel com BYPASSRLS. Se a aplicacao conectar como superusuario - o padrao
# preguicoso de instalador de ERP - todas as policies viram decoracao e o
# isolamento multiempresa perde a segunda barreira, sem nenhum sinal.
#
#   nexora_owner  dono do schema. Executa migrations (DDL). Nao e superusuario,
#                 entao FORCE ROW LEVEL SECURITY tambem vale para ele.
#   nexora_app    o papel da aplicacao em execucao. So DML: um defeito nela nao
#                 altera estrutura nem desliga policy.
set -euo pipefail

: "${NEXORA_OWNER_PASSWORD:?defina NEXORA_OWNER_PASSWORD}"
: "${NEXORA_APP_PASSWORD:?defina NEXORA_APP_PASSWORD}"

psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<SQL
DO \$\$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'nexora_owner') THEN
    CREATE ROLE nexora_owner LOGIN PASSWORD '${NEXORA_OWNER_PASSWORD}';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'nexora_app') THEN
    CREATE ROLE nexora_app LOGIN PASSWORD '${NEXORA_APP_PASSWORD}';
  END IF;
END
\$\$;

-- Reafirmado a cada inicializacao: um ALTER manual em producao nao sobrevive.
ALTER ROLE nexora_owner NOSUPERUSER NOBYPASSRLS NOCREATEROLE;
ALTER ROLE nexora_app   NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB;

GRANT CONNECT ON DATABASE "$POSTGRES_DB" TO nexora_owner, nexora_app;
GRANT USAGE, CREATE ON SCHEMA public TO nexora_owner;
GRANT USAGE ON SCHEMA public TO nexora_app;

-- Tabela criada por migration futura ja nasce com a concessao certa, sem
-- exigir que cada migration se lembre de conceder.
ALTER DEFAULT PRIVILEGES FOR ROLE nexora_owner IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO nexora_app;
ALTER DEFAULT PRIVILEGES FOR ROLE nexora_owner IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO nexora_app;
SQL

echo "Papeis nexora_owner e nexora_app criados."
