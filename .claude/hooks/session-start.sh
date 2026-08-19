#!/bin/bash
#
# SessionStart do NEXORA ERP - prepara o ambiente para `pnpm test` e `pnpm lint`
# funcionarem na PRIMEIRA tentativa.
#
# Existe porque a suite deste projeto nao usa mock de banco, de proposito: o
# isolamento multiempresa depende de Row Level Security do PostgreSQL, e RLS so
# se testa contra um banco real, por um papel que nao contorna policy. Sem este
# preparo, cada sessao nova no Claude Code na web gasta os primeiros minutos
# subindo cluster e criando papeis a mao - e o caminho refeito a mao erra.
#
# Idempotente: pode rodar quantas vezes for.
set -euo pipefail

# Somente em ambiente remoto. Na maquina de um desenvolvedor, o PostgreSQL e a
# instalacao dele - este script nao mexe nisso.
if [ "${CLAUDE_CODE_REMOTE:-}" != "true" ]; then
  exit 0
fi

cd "${CLAUDE_PROJECT_DIR:-$(dirname "$0")/../..}"

# Credenciais do banco de TESTE, num contentor efemero. Sao as mesmas do
# .github/workflows/ci.yml, para que o ambiente local reproduza o CI. Nenhuma
# credencial de producao aparece aqui: as de producao sao geradas pelo
# instalador, no servidor do cliente (ver LICENSING.md e SECURITY.md 5).
PGPORT="${NEXORA_TEST_PGPORT:-5432}"
DB_NAME="${NEXORA_TEST_DB:-nexora_test}"
OWNER_ROLE="nexora"
APP_ROLE="nexora_app"
TEST_PASSWORD="nexora"

echo "[nexora] instalando dependencias"
pnpm install --prefer-offline

# --- PostgreSQL -------------------------------------------------------------
# Sem banco, os testes de integracao nao rodam. Falhar aqui derrubaria a sessao
# inteira, entao o script avisa e segue: lint, typecheck e os testes de unidade
# continuam disponiveis.
start_postgres() {
  if pg_isready -h 127.0.0.1 -p "$PGPORT" >/dev/null 2>&1; then
    echo "[nexora] postgres ja esta de pe"
    return 0
  fi

  if command -v pg_ctlcluster >/dev/null 2>&1; then
    local versao
    versao="$(ls -1 /etc/postgresql 2>/dev/null | sort -V | tail -1)"
    if [ -n "$versao" ]; then
      echo "[nexora] iniciando cluster postgres $versao"
      pg_ctlcluster "$versao" main start >/dev/null 2>&1 || true
    fi
  fi

  # Espera a porta responder: o cluster aceita conexao alguns instantes depois
  # do comando de partida retornar, e conectar cedo falha sem motivo aparente.
  local tentativa=0
  until pg_isready -h 127.0.0.1 -p "$PGPORT" >/dev/null 2>&1; do
    tentativa=$((tentativa + 1))
    [ "$tentativa" -gt 30 ] && return 1
    sleep 1
  done
  echo "[nexora] postgres respondendo na porta $PGPORT"
}

if ! start_postgres; then
  echo "[nexora] AVISO: postgres indisponivel. Lint, typecheck e testes de" >&2
  echo "[nexora] unidade funcionam; os de integracao vao falhar na conexao." >&2
  exit 0
fi

# Tudo abaixo roda pelo superusuario do cluster.
psql_super() { su postgres -c "psql -p $PGPORT -v ON_ERROR_STOP=1 $*"; }

echo "[nexora] garantindo papeis e banco de teste"

# `CREATE ROLE`/`CREATE DATABASE` nao tem `IF NOT EXISTS`, e recriar apagaria o
# banco de uma sessao retomada. Cada passo confere antes de agir.
psql_super -tAc "\"SELECT 1 FROM pg_roles WHERE rolname='$OWNER_ROLE'\"" | grep -q 1 || \
  psql_super -c "\"CREATE ROLE $OWNER_ROLE LOGIN SUPERUSER PASSWORD '$TEST_PASSWORD'\""

# O papel da aplicacao NAO pode ser superusuario nem ter BYPASSRLS. Superusuario
# ignora TODA policy em silencio: a suite passaria verde sem exercitar a segunda
# barreira do isolamento multiempresa, que foi exatamente como tres defeitos de
# isolamento deste projeto passaram despercebidos.
psql_super -tAc "\"SELECT 1 FROM pg_roles WHERE rolname='$APP_ROLE'\"" | grep -q 1 || \
  psql_super -c "\"CREATE ROLE $APP_ROLE LOGIN PASSWORD '$TEST_PASSWORD'\""
psql_super -c "\"ALTER ROLE $APP_ROLE NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB\""

psql_super -tAc "\"SELECT 1 FROM pg_database WHERE datname='$DB_NAME'\"" | grep -q 1 || \
  psql_super -c "\"CREATE DATABASE $DB_NAME OWNER $OWNER_ROLE\""

# Privilegios no banco: o mesmo conteudo de database/scripts/bootstrap-roles.sh.
# `ALTER DEFAULT PRIVILEGES` cobre as tabelas que migrations futuras criarem -
# sem ele, migration nova deixa tabela invisivel para o papel restrito.
psql_super -d "$DB_NAME" <<SQL
GRANT CONNECT ON DATABASE $DB_NAME TO $APP_ROLE;
GRANT USAGE ON SCHEMA public TO $APP_ROLE;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO $APP_ROLE;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO $APP_ROLE;
ALTER DEFAULT PRIVILEGES FOR ROLE $OWNER_ROLE IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO $APP_ROLE;
ALTER DEFAULT PRIVILEGES FOR ROLE $OWNER_ROLE IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO $APP_ROLE;
SQL

# --- Ambiente da sessao -----------------------------------------------------
# As duas URLs sao obrigatorias: o arranjo de teste aplica as migrations pela
# primeira e sobe a aplicacao pela segunda.
if [ -n "${CLAUDE_ENV_FILE:-}" ]; then
  {
    echo "export TEST_ADMIN_DATABASE_URL=postgresql://$OWNER_ROLE:$TEST_PASSWORD@127.0.0.1:$PGPORT/$DB_NAME"
    echo "export TEST_APP_DATABASE_URL=postgresql://$APP_ROLE:$TEST_PASSWORD@127.0.0.1:$PGPORT/$DB_NAME"
  } >> "$CLAUDE_ENV_FILE"
  echo "[nexora] TEST_ADMIN_DATABASE_URL e TEST_APP_DATABASE_URL exportadas"
fi

echo "[nexora] pronto: pnpm lint | pnpm typecheck | pnpm test"
