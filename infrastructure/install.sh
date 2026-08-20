#!/usr/bin/env bash
#
# Instalador do NEXORA ERP.
#
# Um caminho unico e verificavel, no lugar de uma sequencia de comandos
# documentada. A diferenca nao e conveniencia: uma sequencia manual erra em
# silencio - o passo dos papeis do banco pulado deixa a aplicacao conectando
# como superusuario, que ignora toda policy de Row Level Security sem avisar, e
# o isolamento multiempresa perde a segunda barreira sem nenhum sinal.
#
# O que ele faz, nesta ordem:
#
#   1. confere o que precisa existir antes (docker, openssl, portas, disco);
#   2. gera os segredos - senhas dos dois papeis do banco, par EdDSA dos tokens
#      e a senha do backup;
#   3. escreve o `.env`, com permissao restrita;
#   4. sobe os servicos e espera ficarem saudaveis;
#   5. VERIFICA: migrations aplicadas, papel da aplicacao sem BYPASSRLS,
#      instalacao aguardando o primeiro usuario;
#   6. entrega o endereco da tela de instalacao inicial.
#
# `--somente-preparar` para nos passos 1 a 3: gera a configuracao para
# conferencia antes de qualquer contentor subir.
set -euo pipefail

DIRETORIO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
COMPOSE="${DIRETORIO}/infrastructure/docker/compose.prod.yml"
SOMENTE_PREPARAR=0
PORTA_HTTPS="${NEXORA_PORTA_HTTPS:-443}"

while [ $# -gt 0 ]; do
  case "$1" in
    --diretorio) DIRETORIO="$2"; shift 2 ;;
    --somente-preparar) SOMENTE_PREPARAR=1; shift ;;
    --ajuda|-h)
      sed -n '2,25p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'
      exit 0 ;;
    *) echo "Opcao desconhecida: $1" >&2; exit 2 ;;
  esac
done

ENV_ARQUIVO="${DIRETORIO}/.env"
SEGREDOS="${DIRETORIO}/secrets"

erro() { echo "ERRO: $*" >&2; exit 1; }
passo() { echo; echo "==> $*"; }
aviso() { echo "  ! $*"; }

# --- 1. O que precisa existir antes ------------------------------------------
passo "Conferindo o ambiente"

command -v openssl >/dev/null || erro "openssl nao encontrado. E ele que gera as chaves e as senhas."

if [ "$SOMENTE_PREPARAR" -eq 0 ]; then
  command -v docker >/dev/null || erro "docker nao encontrado."
  docker compose version >/dev/null 2>&1 || erro "docker compose (v2) nao encontrado."
  [ -f "$COMPOSE" ] || erro "compose nao encontrado em ${COMPOSE}."

  # Porta ocupada e a falha mais comum, e sem esta conferencia ela aparece como
  # um contentor que reinicia em laco - dez minutos depois, num log.
  if command -v ss >/dev/null && ss -ltn "( sport = :${PORTA_HTTPS} )" | grep -q LISTEN; then
    erro "a porta ${PORTA_HTTPS} ja esta em uso. Libere-a ou defina NEXORA_PORTA_HTTPS."
  fi

  # Espaco em disco: o banco cresce, e o backup guarda varios arquivos. Ficar
  # sem disco derruba os dois de uma vez, e o backup e o que se perde primeiro.
  livre_kb="$(df -Pk "$DIRETORIO" | awk 'NR==2 {print $4}')"
  if [ "${livre_kb:-0}" -lt 10485760 ]; then
    aviso "menos de 10 GB livres em ${DIRETORIO}. O banco e os backups crescem juntos."
  fi
fi

# `.env` existente NUNCA e sobrescrito. Ele guarda as senhas do banco em uso e a
# senha do backup - regerar qualquer uma delas transformaria os backups
# existentes em arquivos que ninguem consegue abrir.
[ -f "$ENV_ARQUIVO" ] && erro "${ENV_ARQUIVO} ja existe. Apague-o so se souber que nao ha dados nem backups dependendo dele."

# --- 2. Segredos --------------------------------------------------------------
passo "Gerando segredos"

# Alfanumerico: senha com '/' ou '+' quebra a URL de conexao do PostgreSQL, e o
# sintoma - "autenticacao falhou" com a senha certa - custa horas.
segredo() { openssl rand -base64 32 | tr -dc 'A-Za-z0-9' | head -c "${1:-32}"; }

POSTGRES_PASSWORD="$(segredo 32)"
NEXORA_OWNER_PASSWORD="$(segredo 32)"
NEXORA_APP_PASSWORD="$(segredo 32)"
BACKUP_PASSPHRASE="$(segredo 48)"

mkdir -p "$SEGREDOS"
chmod 700 "$SEGREDOS"

# Par EdDSA dos tokens de acesso. Gerado AQUI, no servidor do cliente: a chave
# privada dos tokens nao existe em imagem, em repositorio nem no fabricante.
if [ ! -f "${SEGREDOS}/jwt-private.pem" ]; then
  openssl genpkey -algorithm ed25519 -out "${SEGREDOS}/jwt-private.pem" 2>/dev/null
  openssl pkey -in "${SEGREDOS}/jwt-private.pem" -pubout -out "${SEGREDOS}/jwt-public.pem"
  chmod 600 "${SEGREDOS}/jwt-private.pem"
  chmod 644 "${SEGREDOS}/jwt-public.pem"
  echo "  par EdDSA gerado em ${SEGREDOS}"
else
  echo "  par EdDSA ja existia; mantido"
fi

# --- 3. Configuracao ----------------------------------------------------------
passo "Escrevendo ${ENV_ARQUIVO}"

umask 077
cat > "$ENV_ARQUIVO" <<EOF
# Gerado pelo instalador em $(date -Iseconds).
# Contem segredos: nunca versione, nunca copie para um chamado de suporte.

POSTGRES_USER=postgres
POSTGRES_PASSWORD=${POSTGRES_PASSWORD}
POSTGRES_DB=nexora

# Dois papeis, de proposito. A aplicacao conecta pelo restrito, que e
# NOSUPERUSER NOBYPASSRLS: superusuario ignora toda policy de RLS em silencio.
NEXORA_OWNER_PASSWORD=${NEXORA_OWNER_PASSWORD}
NEXORA_APP_PASSWORD=${NEXORA_APP_PASSWORD}

# Backup. Esta senha NAO e recuperavel: sem ela, nenhum backup abre - nem com
# ajuda do fabricante, porque nao existe chave mestra.
BACKUP_PASSPHRASE=${BACKUP_PASSPHRASE}
BACKUP_HOUR=2
BACKUP_KEEP=7

TZ=${TZ:-America/Sao_Paulo}
NEXORA_VERSION=${NEXORA_VERSION:-latest}
EOF
chmod 600 "$ENV_ARQUIVO"

echo
echo "======================================================================"
echo " SENHA DO BACKUP - copie AGORA para fora deste servidor"
echo
echo "   ${BACKUP_PASSPHRASE}"
echo
echo " Ela cifra todos os backups. Nao e recuperavel: nao ha chave mestra"
echo " nem caminho de suporte que abra um arquivo sem ela."
echo
echo " Guardada apenas aqui, ela nao protege de incendio, roubo nem"
echo " ransomware - que sao exatamente os casos em que o backup e usado."
echo "======================================================================"
echo

if [ "$SOMENTE_PREPARAR" -eq 1 ]; then
  echo "Preparacao concluida. Confira o ${ENV_ARQUIVO} e rode sem --somente-preparar."
  exit 0
fi

# --- 4. Subir -----------------------------------------------------------------
passo "Subindo os servicos"
docker compose -f "$COMPOSE" --env-file "$ENV_ARQUIVO" up -d

passo "Esperando a aplicacao responder"
# Espera a API, e nao "algum contentor saudavel": so o postgres tem
# healthcheck, entao a condicao antiga era satisfeita assim que o BANCO subia -
# antes das migrations e antes da API existir. A verificacao seguinte rodava
# cedo e falhava por um motivo que nao era o real.
pronta=0
for _ in $(seq 1 60); do
  if curl -fsSk "https://localhost:${PORTA_HTTPS}/api/v1/health" >/dev/null 2>&1; then
    pronta=1
    break
  fi
  sleep 5
done
[ "$pronta" = "1" ] || erro "a API nao respondeu em 5 minutos. Veja: docker compose -f ${COMPOSE} logs"

# --- 5. Verificar -------------------------------------------------------------
# O passo que transforma "rodou" em "esta certo". Sem ele, o instalador entrega
# uma instalacao que parece pronta e falha na primeira empresa cadastrada.
passo "Verificando a instalacao"

executar_sql() {
  docker compose -f "$COMPOSE" --env-file "$ENV_ARQUIVO" exec -T postgres \
    psql -U postgres -d nexora -tAc "$1"
}

papel="$(executar_sql "SELECT rolsuper OR rolbypassrls FROM pg_roles WHERE rolname='nexora_app'")"
[ "$papel" = "f" ] || erro "o papel da aplicacao contorna RLS. O isolamento multiempresa ficaria sem a segunda barreira."
echo "  papel da aplicacao sujeito a RLS"

migrations="$(executar_sql "SELECT count(*) FROM nexora_migrations")"
[ "${migrations:-0}" -gt 0 ] || erro "nenhuma migration aplicada."
echo "  ${migrations} migrations aplicadas"

estado="$(curl -fsSk "https://localhost:${PORTA_HTTPS}/api/v1/bootstrap/status" || true)"
case "$estado" in
  *'"pending":true'*) echo "  aguardando o primeiro usuario" ;;
  *'"pending":false'*) echo "  instalacao ja configurada" ;;
  *) erro "a API nao respondeu em https://localhost:${PORTA_HTTPS}. Veja: docker compose -f ${COMPOSE} logs" ;;
esac

passo "Pronto"
echo "Abra https://<endereco-do-servidor>:${PORTA_HTTPS}/ e crie a empresa e o primeiro"
echo "usuario. Depois disso, a tela de instalacao deixa de existir."
echo
echo "Backup automatico: todo dia as 2h, mantendo 7 arquivos. Prove-o de vez em"
echo "quando com: docker compose -f ${COMPOSE} run --rm backup node dist/backup.js provar --arquivo /backups/<arquivo>"
