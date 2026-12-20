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
   cada instalação.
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
(`apps/api/src/licensing/keys.ts`). Fora de tag, o workflow embute uma chave
**descartável** (`chave-de-teste.mjs`), cuja metade privada nunca é escrita, e o
arquivo sai com `-teste` no nome: ele não serve para loja nenhuma. Numa tag
`v*`, o workflow **reprova** se a chave embarcada for vazia ou a de teste.

## 4. Depois de instalar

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

## 5. O que ainda não existe

- **Acesso pelo celular.** Só o próprio computador acessa. Abrir para a rede
  exige TLS antes: sem ele, a senha e a sessão passariam em claro no Wi-Fi
  (`SECURITY.md` §5).
- **Backup na nuvem.** O backup é diário, cifrado e local, ao meio-dia (o
  notebook pode estar desligado de madrugada). Cópia para fora da máquina é a
  próxima etapa.
- **Assinatura de código.** Sem certificado, o Windows mostra "editor
  desconhecido" ao instalar.
- **Atualização automática.** Hoje, atualizar é rodar o instalador novo.
- **Troca de versão principal do PostgreSQL.** O configurador recusa subir
  binários do 18 sobre um banco do 17, em vez de tentar; a migração com
  `pg_upgrade` precisa ser escrita.
