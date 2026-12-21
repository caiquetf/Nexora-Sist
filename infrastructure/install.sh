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
#   2. gera os segredos - senhas dos dois papeis do banco, par EdDSA dos tokens,
#      a senha do backup e o certificado TLS;
#   3. escreve o `.env`, com permissao restrita;
#   4. sobe os servicos e espera ficarem saudaveis;
#   5. VERIFICA: migrations aplicadas, papel da aplicacao sem BYPASSRLS,
#      instalacao aguardando o primeiro usuario;
#   6. entrega o endereco da tela de instalacao inicial.
#
# `--somente-preparar` para nos passos 1 a 3: gera a configuracao para
# conferencia antes de qualquer contentor subir.
#
# `--sem-tls` serve em http puro. E uma decisao com preco: sem HTTPS o cookie
# de sessao nao recebe `Secure`, e sessao e senha trafegam em claro na rede do
# cliente. So faz sentido quando ja existe um proxy terminando TLS na frente.
set -euo pipefail

DIRETORIO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
COMPOSE="${DIRETORIO}/infrastructure/docker/compose.prod.yml"
SOMENTE_PREPARAR=0
SEM_TLS=0
PORTA_HTTPS="${NEXORA_PORTA_HTTPS:-443}"
# Vai no CN e no SAN do certificado. Com dominio proprio, passe-o aqui: o
# navegador confere o nome, e um certificado para "localhost" avisa em toda
# maquina que nao e o servidor.
DOMINIO="${NEXORA_DOMINIO:-$(hostname -f 2>/dev/null || hostname)}"

while [ $# -gt 0 ]; do
  case "$1" in
    --diretorio) DIRETORIO="$2"; shift 2 ;;
    --somente-preparar) SOMENTE_PREPARAR=1; shift ;;
    --sem-tls) SEM_TLS=1; shift ;;
    --dominio) DOMINIO="$2"; shift 2 ;;
    --ajuda|-h)
      sed -n '2,31p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'
      exit 0 ;;
    *) echo "Opcao desconhecida: $1" >&2; exit 2 ;;
  esac
done

ENV_ARQUIVO="${DIRETORIO}/.env"
SEGREDOS="${DIRETORIO}/secrets"
CERTS="${DIRETORIO}/infrastructure/nginx/certs"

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
NEXORA_BACKUP_PASSWORD="$(segredo 32)"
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

# Certificado TLS. Autoassinado, gerado aqui, valido por 825 dias - o teto que
# os navegadores aceitam. Ele avisa na primeira visita, e esse aviso e o
# preco; servir em http puro nao avisa NADA, e o cookie de sessao sai sem
# `Secure` - sessao e senha em claro na rede do cliente. Trocar por um
# certificado de autoridade e substituir os dois arquivos e reiniciar o nginx.
if [ "$SEM_TLS" -eq 0 ]; then
  mkdir -p "$CERTS"
  if [ ! -f "${CERTS}/nexora.crt" ]; then
    openssl req -x509 -newkey rsa:4096 -nodes -days 825 \
      -keyout "${CERTS}/nexora.key" -out "${CERTS}/nexora.crt" \
      -subj "/CN=${DOMINIO}" \
      -addext "subjectAltName=DNS:${DOMINIO},DNS:localhost,IP:127.0.0.1" \
      -addext "basicConstraints=critical,CA:FALSE" \
      -addext "keyUsage=critical,digitalSignature,keyEncipherment" \
      -addext "extendedKeyUsage=serverAuth" 2>/dev/null
    chmod 600 "${CERTS}/nexora.key"
    chmod 644 "${CERTS}/nexora.crt"
    echo "  certificado TLS gerado para ${DOMINIO}"
  else
    echo "  certificado TLS ja existia; mantido"
  fi
else
  aviso "instalando SEM TLS: o cookie de sessao nao tera 'Secure', e sessao e"
  aviso "senha vao trafegar em claro na rede. So use se ja houver um proxy"
  aviso "terminando TLS na frente - e ele precisa mandar X-Forwarded-Proto: https."
fi

# --- 3. Configuracao ----------------------------------------------------------
passo "Escrevendo ${ENV_ARQUIVO}"

if [ "$SEM_TLS" -eq 1 ]; then NGINX_CONF="nexora-sem-tls.conf"; else NGINX_CONF="nexora.conf"; fi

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
NEXORA_BACKUP_PASSWORD=${NEXORA_BACKUP_PASSWORD}

# Backup. Esta senha NAO e recuperavel: sem ela, nenhum backup abre - nem com
# ajuda do fabricante, porque nao existe chave mestra.
BACKUP_PASSPHRASE=${BACKUP_PASSPHRASE}
BACKUP_HOUR=2
BACKUP_KEEP=7

TZ=${TZ:-America/Sao_Paulo}
NEXORA_VERSION=${NEXORA_VERSION:-latest}

# Qual configuracao o nginx monta. O padrao tem TLS; a outra serve em http puro
# e esta comentada por dentro com o que se perde.
NEXORA_NGINX_CONF=${NGINX_CONF}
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
# `-k` porque o certificado e autoassinado e o alvo e o proprio loopback: o que
# se verifica aqui e que a aplicacao subiu, nao a cadeia de confianca.
if [ "$SEM_TLS" -eq 1 ]; then BASE="http://localhost"; else BASE="https://localhost:${PORTA_HTTPS}"; fi

# Espera a API, e nao "algum contentor saudavel": so o postgres tem
# healthcheck, entao a condicao antiga era satisfeita assim que o BANCO subia -
# antes das migrations e antes da API existir. A verificacao seguinte rodava
# cedo e falhava por um motivo que nao era o real.
pronta=0
for _ in $(seq 1 60); do
  if curl -fsSk "${BASE}/api/v1/health" >/dev/null 2>&1; then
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

# TLS de pe, e a porta 80 subindo para ela. Sem esta conferencia, um erro na
# configuracao do nginx entrega uma instalacao que ABRE - em http - e o cookie
# de sessao sai sem `Secure`: sessao e senha em claro na rede do cliente, sem
# nenhuma mensagem de erro em lugar nenhum. E o modo de falha que este passo
# existe para tornar impossivel.
if [ "$SEM_TLS" -eq 0 ]; then
  curl -fsSk --head "https://localhost:${PORTA_HTTPS}/" >/dev/null 2>&1 \
    || erro "a porta ${PORTA_HTTPS} nao completou o handshake TLS. Confira ${CERTS}."
  redirecionamento="$(curl -sS -o /dev/null -w '%{http_code} %{redirect_url}' "http://localhost/" || true)"
  case "$redirecionamento" in
    30[12]\ https://*) echo "  TLS ativo, e a porta 80 redireciona para ele" ;;
    *) erro "http://localhost/ nao redireciona para HTTPS (resposta: ${redirecionamento}). Sessao e senha trafegariam em claro." ;;
  esac
fi

estado="$(curl -fsSk "${BASE}/api/v1/bootstrap/status" || true)"
case "$estado" in
  *'"pending":true'*) echo "  aguardando o primeiro usuario" ;;
  *'"pending":false'*) echo "  instalacao ja configurada" ;;
  *) erro "a API nao respondeu em ${BASE}. Veja: docker compose -f ${COMPOSE} logs" ;;
esac

passo "Pronto"
if [ "$SEM_TLS" -eq 0 ]; then
  echo "O certificado e autoassinado: o navegador vai avisar na primeira visita."
  echo "Para tirar o aviso, substitua ${CERTS}/nexora.crt e nexora.key por um"
  echo "certificado da sua autoridade e reinicie o nginx."
  echo
fi
echo "Abra ${BASE//localhost/<endereco-do-servidor>}/ e crie a empresa e o primeiro"
echo "usuario. Depois disso, a tela de instalacao deixa de existir."
echo
echo "Backup automatico: todo dia as 2h, mantendo 7 arquivos. Prove-o de vez em"
echo "quando com: docker compose -f ${COMPOSE} run --rm backup node dist/backup.js provar --arquivo /backups/<arquivo>"
