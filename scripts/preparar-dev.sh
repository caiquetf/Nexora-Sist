#!/usr/bin/env bash
# Deixa o NEXORA pronto para usar, em UM comando.
#
# Existe porque a alternativa era uma sequencia de oito comandos onde errar
# qualquer um deixa o sistema num estado que nao diz o que aconteceu - e quem vai
# rodar isto nao programa. Cada passo aqui confere antes de agir, e quando algo
# falta diz o que fazer em vez de so falhar.
#
# Idempotente: rodar de novo nao quebra nada e conserta o que faltou.
#
#   bash scripts/preparar-dev.sh
set -uo pipefail

VERDE=$'\033[32m'; AMARELO=$'\033[33m'; VERMELHO=$'\033[31m'; APAGA=$'\033[0m'
ok()    { echo "  ${VERDE}ok${APAGA}   $*"; }
aviso() { echo "  ${AMARELO}!${APAGA}    $*"; }
passo() { echo; echo "==> $*"; }
morre() { echo; echo "${VERMELHO}PAROU AQUI:${APAGA} $*"; echo; exit 1; }

RAIZ="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$RAIZ"

echo
echo "NEXORA - preparando o ambiente de desenvolvimento"
echo "================================================"

# ---------------------------------------------------------------------------
passo "1/6  Conferindo onde estamos"

[ -f "$RAIZ/docker-compose.yml" ] || morre \
  "este script precisa rodar de dentro da pasta do projeto.
  Tente:  cd ~/Nexora-Sist && bash scripts/preparar-dev.sh"

# A PASTA IMPORTA, e o custo de errar e invisivel ate ficar insuportavel.
#
# `/mnt/c/...` e o disco do Windows visto de dentro do WSL. Ele funciona, e e
# ordens de grandeza mais lento para milhares de arquivos pequenos - que e
# exatamente o que `node_modules` e. Pior: o `watch` do Next nao recebe os
# eventos de mudanca de arquivo dali, entao a pagina para de recarregar sozinha
# e parece que o sistema travou.
case "$RAIZ" in
  /mnt/*)
    aviso "o projeto esta em ${RAIZ}, que e o disco do Windows."
    aviso "isso deixa tudo MUITO mais lento e quebra a recarga automatica."
    aviso "o certo e ~/Nexora-Sist, dentro do Linux. Para mover:"
    echo
    echo "      cd ~ && git clone https://github.com/caiquetf/Nexora-Sist.git"
    echo
    read -r -p "  Continuar assim mesmo? [s/N] " resposta
    [ "${resposta,,}" = "s" ] || morre "nada foi alterado."
    ;;
  *) ok "pasta do projeto: $RAIZ" ;;
esac

# ---------------------------------------------------------------------------
passo "2/6  Conferindo o Docker"

command -v docker >/dev/null || morre \
  "o comando 'docker' nao existe aqui dentro.
  Abra o Docker Desktop no Windows e va em:
    Settings > Resources > WSL integration
  Ligue a chave principal, marque a sua Ubuntu, e clique em Apply & restart."

docker compose version >/dev/null 2>&1 || morre \
  "o Docker esta instalado, mas 'docker compose' nao responde.
  Atualize o Docker Desktop - versoes antigas usavam 'docker-compose' com hifen."

docker info >/dev/null 2>&1 || morre \
  "o Docker esta instalado mas nao esta rodando.
  Abra o Docker Desktop no Windows e espere ele dizer 'Engine running'."

ok "docker respondendo"

# ---------------------------------------------------------------------------
passo "3/6  Conferindo o Node e o pnpm"

# Node 22 e o minimo declarado no package.json. Versao menor falha mais tarde,
# em erro de sintaxe dentro de uma dependencia - longe da causa.
precisa_node=1
if command -v node >/dev/null; then
  maior="$(node -v | sed 's/^v//' | cut -d. -f1)"
  if [ "${maior:-0}" -ge 22 ]; then
    ok "node $(node -v)"
    precisa_node=0
  else
    aviso "node $(node -v) e antigo demais; o projeto exige 22 ou mais."
  fi
fi

if [ "$precisa_node" -eq 1 ]; then
  aviso "instalando o Node 22 - o sudo vai pedir a SENHA DO LINUX"
  sudo apt-get update -qq || morre "nao consegui atualizar a lista de pacotes."
  curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash - >/dev/null \
    || morre "nao consegui baixar o instalador do Node."
  sudo apt-get install -y -qq nodejs git || morre "a instalacao do Node falhou."
  ok "node $(node -v) instalado"
fi

if ! command -v pnpm >/dev/null; then
  aviso "ativando o pnpm"
  sudo corepack enable >/dev/null 2>&1
  corepack prepare pnpm@latest --activate >/dev/null 2>&1 \
    || morre "nao consegui ativar o pnpm."
fi
ok "pnpm $(pnpm -v)"

# ---------------------------------------------------------------------------
passo "4/6  Instalando as dependencias do projeto"
echo "     (na primeira vez leva alguns minutos)"

pnpm install --silent || morre "a instalacao das dependencias falhou. Me mande o erro acima."
ok "dependencias instaladas"

# ---------------------------------------------------------------------------
passo "5/6  Subindo o sistema"
echo "     (na primeira vez ele constroi as imagens: 5 a 15 minutos)"

# `-d` deixa rodando em segundo plano, de proposito: com o modo preso ao
# terminal seria preciso abrir uma segunda janela so para semear os dados, e
# fechar a janela sem querer derrubaria o sistema.
docker compose up -d --build || morre \
  "o Docker nao conseguiu subir. Me mande as ultimas linhas acima."

echo -n "     esperando a API responder"
pronta=0
for _ in $(seq 1 90); do
  if curl -fsS http://localhost:3001/api/v1/health >/dev/null 2>&1; then
    pronta=1; break
  fi
  echo -n "."
  sleep 2
done
echo

[ "$pronta" -eq 1 ] || morre \
  "a API nao respondeu em tres minutos.
  Veja o que ela disse com:  docker compose logs api"

ok "API no ar"

# ---------------------------------------------------------------------------
passo "6/6  Colocando os dados de demonstracao"

# O semeador confere se a instalacao ja existe e segue em frente se existir -
# por isso rodar de novo e seguro.
if node scripts/semear-demo.mjs; then
  ok "dados prontos"
else
  aviso "o semeador reclamou de algo. O sistema esta no ar mesmo assim."
fi

# ---------------------------------------------------------------------------
cat <<FIM

================================================
Pronto. Abra no navegador do Windows:

    http://localhost:3000

    usuario  admin@demo.local
    senha    demonstracao-2026

O sistema fica rodando em segundo plano. Para:

    desligar ................  docker compose down
    ligar de novo ...........  docker compose up -d
    ver o que a API diz .....  docker compose logs -f api
    conferir os numeros .....  pnpm nexora:conferir

FIM
