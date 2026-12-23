# Instalação Windows

O NEXORA como um programa de Windows: um instalador `.exe`, um ícone na área de
trabalho e uma janela própria. É a implantação de **uma loja num computador** (um
notebook no balcão, por exemplo). A implantação em servidor Linux com Docker
(`INSTALL.md`) continua existindo e não muda.

Quem usa não vê Docker, terminal nem navegador: avança o instalador, clica no
ícone e o sistema abre.

---

## 1. O que o instalador coloca na máquina

| Onde                      | O quê                                                     | Atualização           | Desinstalação |
| ------------------------- | --------------------------------------------------------- | --------------------- | ------------- |
| `C:\Program Files\Nexora` | Node, PostgreSQL 17, API, telas, janela, WinSW            | substituída           | removida      |
| `C:\ProgramData\Nexora`   | `config\` (senhas, chaves), `banco\`, `backups\`, `logs\` | **nunca substituída** | **mantida**   |

Quatro serviços do Windows, com início automático:

| Serviço        | O que é                        | Conta          | Escuta                    |
| -------------- | ------------------------------ | -------------- | ------------------------- |
| `NexoraBanco`  | PostgreSQL 17                  | NetworkService | `localhost:43102`         |
| `NexoraApi`    | API (NestJS)                   | LocalService   | `127.0.0.1:43101`         |
| `NexoraTelas`  | Interface (Next.js standalone) | LocalService   | `127.0.0.1:43100`         |
| `NexoraBackup` | Backup cifrado diário          | LocalService   | nenhuma (chama `pg_dump`) |

O ícone abre `Nexora.exe`, uma janela Tauri que usa o WebView2 do próprio
Windows. Ela mostra uma tela de espera até as telas responderem e então as
exibe. **Fechar a janela não para o sistema**: os serviços continuam de pé.

## 2. As regras, e onde cada uma é garantida

Cada uma tem conferência automática em `teste/conferir.ps1`, que o workflow
roda numa máquina Windows de verdade.

1. **Nada escuta fora deste computador.** Banco, API e telas só em `127.0.0.1`.
   Sem Nginx, `0.0.0.0` poria a API no Wi-Fi da loja; por isso existe
   `API_HOST` (`apps/api/src/config/env.ts`).
2. **Atualizar nunca regera senha.** Senha regerada é banco que não abre e
   backups que viram arquivos ilegíveis. O configurador mantém o que existe, e
   recusa continuar se encontrar um banco sem a configuração que o abre
   (`runtime/configurar.mjs`, `carregarOuCriarConfig`).
3. **Desinstalar não apaga os dados.** Regra 1 do produto: os dados são do
   cliente. O desinstalador remove os serviços e deixa `C:\ProgramData\Nexora`;
   instalar de novo os reaproveita. O workflow testa exatamente isso.
4. **Serviços sem privilégio.** LocalService e NetworkService, nunca SYSTEM. Um
   defeito na API não vira controle da máquina.
5. **Usuário comum do Windows não lê senha nem banco.** As pastas `config`,
   `banco` e `backups` perdem a herança de `ProgramData` (que deixa qualquer
   usuário ler). As permissões usam SID, não nome: num Windows em português,
   `NT AUTHORITY\SYSTEM` se chama `AUTORIDADE NT\SISTEMA`.
6. **Os papéis do banco continuam sujeitos a RLS.** O mesmo `nexora_owner` e
   `nexora_app` do Docker (`database/scripts/bootstrap-roles.sh`), reafirmados a
   cada instalação. A exceção é `nexora_backup`: só leitura, com `BYPASSRLS`,
   porque o `pg_dump` erra sob RLS (`BACKUP.md` §7). Uma instalação anterior
   ganha a senha dele na atualização, sem que nenhuma outra mude.
7. **Os serviços rodam em produção, sempre.** O ambiente de cada serviço é
   montado do zero (`ambienteDoServico`): um `NODE_ENV=development` esquecido
   na máquina ligaria as permissões de desenvolvimento do licenciamento.

## 3. Como o instalador é gerado

Pelo workflow `.github/workflows/instalador-windows.yml`, num runner Windows:

1. `pnpm install --config.node-linker=hoisted` e `pnpm build`.
2. `node desktop/windows/montar-pacote.mjs`: API com `pnpm deploy`, migrations
   do kernel e de cada módulo, telas standalone com `.next/static`, e o runtime.
3. `baixar-dependencias.ps1`: Node, PostgreSQL e WinSW, **com SHA-256
   conferido** contra `dependencias.json`. Hash vazio reprova.
4. `cargo build` da janela (`janela/`).
5. Inno Setup (`nexora.iss`) gera `Nexora-Instalador-<versão>.exe`.

E depois, noutro runner limpo: instala em silêncio, confere tudo (§2), instala
de novo por cima (atualização), desinstala, confere que banco e configuração
ficaram, e instala mais uma vez sobre esses dados.

### Duas armadilhas já pagas

- **O build precisa de `node_modules` plano (`hoisted`).** Com o layout padrão
  do pnpm, o `standalone` do Next é feito de links simbólicos com caminho
  absoluto para o repositório. O Inno Setup não cria link: segue e copia,
  separando cada pacote das dependências vizinhas que o Next procura. O sintoma
  é `Cannot find module 'styled-jsx'`, e só na máquina da loja, porque na de
  quem constrói os links ainda apontam para algo. O `montar-pacote.mjs` recusa
  empacotar um build com links.
- **O Tauri precisa da feature `custom-protocol`.** Sem ela, `cargo build
--release` compila em modo de desenvolvimento e a janela procura um servidor
  de dev que não existe.

### Build de teste e build de lançamento

A API em produção recusa subir sem chave pública de licença embarcada
(`apps/api/src/licensing/keys.ts`). Desde que a chave de produção `nxr-2026-a`
foi embarcada, todo build a leva, e o de teste já não precisa de uma chave
descartável. O que separa os dois é a tag: fora dela, o arquivo sai com `-teste`
no nome e **sem** versão nem chave de atualização, então nunca se atualiza
sozinho. Numa tag `v*`, o workflow **reprova** se a chave de licença embarcada
estiver vazia, ou se `chave-de-atualizacao.txt` estiver vazio.

## 4. Atualização automática

Ao abrir, a janela pergunta ao repositório **público**
`caiquetf/nexora-atualizacoes` se há versão nova (até 4 segundos; sem internet,
abre normalmente). O código continua privado: lá só ficam os instaladores
prontos e o `atualizacao.json` de cada versão.

1. Há versão mais nova → a tela mostra "Atualizando para a versão X" e não
   abre o sistema (uma venda começada seria interrompida).
2. A janela pede o UAC para **ela mesma** com `--atualizar`. O processo
   elevado busca o manifesto de novo, confere a **assinatura Ed25519**, baixa,
   confere o **SHA-256**, grava em `{app}\atualizacao` (só administrador
   escreve ali) e dispara o instalador com `/SILENT /ABRIR=1`.
3. O instalador para os serviços, troca os arquivos e roda o configurador, que
   faz **backup antes das migrations** (`backups\antes-de-atualizar`, as três
   últimas) e recusa migrar se o backup falhar.
4. No fim, reabre a janela pelo `explorer.exe`, como o usuário, e não como o
   administrador que o instalador é.

O celular não tem nada instalado: ele vê as telas do notebook, e a versão nova
aparece nele assim que o notebook atualiza.

Por que assinatura, se o download é HTTPS: o HTTPS prova que veio do GitHub,
não que fomos nós que publicamos. Um token do repositório de atualizações
vazado instalaria qualquer coisa, como administrador, em cada loja. A versão
entra na mensagem assinada, então um manifesto antigo republicado com número
maior também é recusado (`atualizador/tests/manifesto.rs`).

Por que o processo elevado baixa de novo, em vez de receber o arquivo da
janela: o que a janela baixa fica numa pasta que o usuário pode gravar, e
poderia ser trocado entre a conferência e a execução como administrador.

**Quando a consulta falha, fica escrito.** A janela registra a falha em
`%LOCALAPPDATA%\Nexora\atualizacao.log` (o usuário não grava em
`ProgramData\Nexora\logs`, que é do processo elevado). Antes ela descartava o
erro, e a primeira loja ficou na 1.0.0 sem nenhum sinal do motivo: na rede
dela, o TLS 1.3 com `release-assets.githubusercontent.com`, onde o GitHub
guarda os arquivos, falha no aperto de mão pelo SChannel, e o TLS 1.2
funciona. Desde a 1.1.1, falha de **rede** é tentada de novo limitada ao
TLS 1.2. Erro de assinatura ou de SHA-256 nunca é repetido. Uma instalação
anterior à 1.1.1 nessa rede não chega a ver a versão nova e precisa receber o
instalador uma vez à mão.

**Só build de lançamento se atualiza.** A versão e a chave pública entram no
executável só numa tag `v*`; o instalador `-teste` não tem como se atualizar
(nem virar o de produção).

### Publicar uma versão

1. Subir `version` em `package.json` (X.Y.Z) e criar a tag `vX.Y.Z`.
2. O workflow gera, testa e, no job `publicar`, assina e cria o lançamento em
   `nexora-atualizacoes`.

Preparação, uma vez:

| Onde                                | O quê                                                                                                      |
| ----------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `chave-de-atualizacao.txt`          | A chave **pública** (32 bytes em base64). Vazio reprova a tag.                                             |
| Segredo `NEXORA_ATUALIZACAO_CHAVE`  | A chave **privada**, em PEM. `node desktop/windows/assinar-atualizacao.mjs --gerar-chave atualizacao.pem`. |
| Segredo `NEXORA_ATUALIZACOES_TOKEN` | Token de acesso _fine-grained_ só ao `nexora-atualizacoes`, com **Contents: Read and write**.              |

A chave de atualização **não é** a de licença, de propósito: esta precisa
estar no CI, a de licença nunca entra nele. Vazar o segredo do CI não deve
dar o poder de emitir licença.

## 5. Depois de instalar

1. Clicar no ícone **NEXORA**. Na primeira vez abre a tela de instalação: nome
   da loja e o administrador.
2. Aplicar a licença (menu Licença). O par de chaves que assina as licenças é
   gerado **uma vez**, no computador de quem vende, com
   `node tools/licensing/gerar-chave.mjs` (só precisa do Node). A metade
   pública vai para `apps/api/src/licensing/keys.ts`; a privada nunca sai
   daquele computador. Sem licença o sistema abre e mostra tudo,
   mas **não grava** (`LICENSING.md` §2). A licença é emitida para o código de
   instalação que essa tela mostra.
3. Guardar `BACKUP_PASSPHRASE`, de `C:\ProgramData\Nexora\config\nexora.env`,
   **fora deste computador**. Sem ela, nenhum backup abre.

Logs: `C:\ProgramData\Nexora\logs` (instalação e serviços) e
`C:\ProgramData\Nexora\banco\log` (PostgreSQL).

## 5.1 O celular, pelo Tailscale

Os serviços continuam escutando **só em 127.0.0.1**. O celular entra pelo
[Tailscale](https://tailscale.com): uma rede particular entre os aparelhos da
mesma conta, cifrada de ponta a ponta (WireGuard), com o `tailscale serve`
terminando HTTPS com certificado válido de `*.ts.net` e repassando para
`http://127.0.0.1:43100`. O notebook não abre porta nenhuma no Wi-Fi da loja, e
o celular funciona dentro e fora dela.

No notebook, uma vez (o Tailscale guarda a configuração e volta sozinho depois
de reiniciar):

```powershell
winget install --id Tailscale.Tailscale -e
tailscale up --unattended
tailscale serve --bg http://127.0.0.1:43100
tailscale serve status
```

`--unattended` mantém a rede de pé sem ninguém logado no Windows. O primeiro
`serve` pede para ligar HTTPS na conta (um link, um clique). O endereço do
celular é o que o `serve status` mostra: `https://<computador>.<rede>.ts.net`.

No celular: instalar o app Tailscale, entrar com a mesma conta, abrir o
endereço e usar "Adicionar à tela inicial" — o manifesto
(`apps/web/src/app/manifest.ts`) faz o NEXORA abrir como aplicativo. Não há
service worker de propósito: tela guardada no aparelho mostraria estoque e
caixa de ontem como se fossem de agora.

Duas coisas que o proxy exigiu das telas, ambas cobertas por teste:

- **Redirecionamento do portão de login pelo `Host` do navegador.** O Next,
  escutando em 127.0.0.1, monta `nextUrl` com `localhost`; a URL dele escapava
  para o navegador e mandava o celular para ele mesmo
  (`apps/web/src/lib/redirecionar.ts`). As rotas de sessão respondem com
  `Location` relativo.
- **Server Actions conferem a origem** contra o `X-Forwarded-Host`, que o
  `tailscale serve` publica; nada a configurar, e uma origem alheia é recusada.

**Regra de acesso da tailnet.** Uma tailnet com política própria (`grants`)
nega tudo o que não estiver escrito, e o sintoma é o celular esgotar o tempo —
pelo nome e pelo IP 100.x, sem erro nenhum no notebook, porque o pacote é
descartado antes de chegar nele. A política precisa liberar a 8443 do notebook
para os próprios aparelhos:

```json
{ "src": ["autogroup:member"], "dst": ["<IP 100.x do notebook>/32"], "ip": ["tcp:8443"] }
```

Nos `tests` da política, `src` é o **login do Tailscale** (`usuario@github`,
quando se entra pelo GitHub), não o e-mail: com um usuário que não existe na
tailnet, todo `deny` passa sem testar nada e todo `accept` falha.

## 6. O que ainda não existe

- **Backup na nuvem.** O backup é diário, cifrado e local, ao meio-dia (o
  notebook pode estar desligado de madrugada). Cópia para fora da máquina é a
  próxima etapa.
- **Assinatura de código.** Sem certificado, o Windows mostra "editor
  desconhecido" ao instalar.
- **Volta automática para a versão anterior.** Se a atualização falhar no
  meio, o banco fica como estava (há backup de antes) e o instalador mostra o
  erro, mas o sistema não volta sozinho para a versão antiga.
- **Atualização respeitando a manutenção da licença perpétua.** A janela
  oferece toda versão publicada; `maintenance_until` ainda não é consultado.
- **Troca de versão principal do PostgreSQL.** O configurador recusa subir
  binários do 18 sobre um banco do 17, em vez de tentar; a migração com
  `pg_upgrade` precisa ser escrita.
