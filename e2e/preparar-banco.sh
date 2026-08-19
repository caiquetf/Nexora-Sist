#!/bin/bash
#
# Prepara o banco do E2E: um banco PROPRIO, separado do usado pelos testes de
# integracao. Os dois truncam tabelas, e compartilhar o mesmo banco faria uma
# suite apagar o cenario da outra - que aparece como teste instavel, nunca como
# erro claro.
#
# Idempotente: pode rodar quantas vezes for.
set -euo pipefail

PGHOST="${NEXORA_E2E_PGHOST:-127.0.0.1}"
PGPORT="${NEXORA_E2E_PGPORT:-5432}"
DB="${NEXORA_E2E_DB:-nexora_e2e}"
OWNER_URL="postgresql://nexora:nexora@${PGHOST}:${PGPORT}"

psql "${OWNER_URL}/postgres" -tAc "SELECT 1 FROM pg_database WHERE datname='${DB}'" \
  | grep -q 1 || psql "${OWNER_URL}/postgres" -c "CREATE DATABASE ${DB} OWNER nexora"

# O papel da aplicacao e NOSUPERUSER NOBYPASSRLS: superusuario ignora TODA
# policy de Row Level Security em silencio, e um E2E que rodasse como
# superusuario nao provaria isolamento nenhum.
psql "${OWNER_URL}/postgres" <<'SQL'
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'nexora_app') THEN
    CREATE ROLE nexora_app LOGIN PASSWORD 'nexora';
  END IF;
END
$$;
ALTER ROLE nexora_app NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB;
SQL

psql "${OWNER_URL}/${DB}" <<SQL
GRANT CONNECT ON DATABASE ${DB} TO nexora_app;
GRANT USAGE ON SCHEMA public TO nexora_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO nexora_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO nexora_app;
ALTER DEFAULT PRIVILEGES FOR ROLE nexora IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO nexora_app;
ALTER DEFAULT PRIVILEGES FOR ROLE nexora IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO nexora_app;
SQL

echo "[nexora] banco de E2E pronto: ${DB}"
