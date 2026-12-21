# BACKUP.md

Backup, verificação e restauração do NEXORA. Cobre a §22 do briefing e o
critério de saída da Fase 4.5: **um backup tirado, restaurado num banco vazio e
verificado automaticamente**.

Uma frase resume a postura do documento inteiro: **backup configurado não é
backup válido**, e a diferença só aparece no dia em que ele é necessário.

---

## 1. O que o arquivo é

```
NEXORABK1\n
{"formato":1,"criadoEm":"...","instalacao":"NXR-...","migrations":[...]}\n
<corpo cifrado em AES-256-GCM><tag de 16 bytes>
```

O **cabeçalho é legível sem a senha**, de propósito. Quem olha uma pasta com
trinta arquivos precisa saber de quando cada um é, de qual instalação e de qual
schema — senão escolher entre eles exige tentar restaurar os trinta. Ele não
carrega nenhum dado de negócio, e há teste que verifica isso.

O cabeçalho entra na **autenticação** do GCM. Colar o corpo de um backup sob o
cabeçalho de outro, ou mentir sobre a versão do schema, quebra a verificação em
vez de produzir uma restauração silenciosamente errada.

O corpo é um `pg_dump --data-only`. O schema vem das migrations, e é isso que
permite **restaurar um backup antigo num sistema mais novo**: aplica-se o schema
até a migration registrada no cabeçalho, carregam-se os dados, e só então seguem
as migrations mais recentes. Aplicar tudo antes faria uma migration que
transforma dados rodar contra tabelas vazias.

---

## 2. A senha

Vem de `BACKUP_PASSPHRASE`, mínimo 12 caracteres, sempre por variável de
ambiente — **nunca** em argumento de linha de comando, porque `ps` de qualquer
usuário da máquina mostra a linha de comando de todos os processos.

**Ela não é recuperável.** Não existe chave mestra, não existe cópia no
fabricante, não existe caminho de suporte que abra o arquivo. É escolha, e a
mesma que a `SECURITY.md` §7 assume: qualquer mecanismo capaz de abrir o backup
do cliente sem a senha dele seria um backdoor — inclusive quando quem o usasse
fosse o suporte, com boa intenção.

**Guarde-a fora do servidor.** Um backup cifrado com uma senha que só existe na
máquina que ele deveria salvar não protege de incêndio, roubo nem ransomware.

---

## 3. Comandos

Todos no mesmo binário da API, como as migrations — processo próprio, que
termina.

```bash
# Tirar (e verificar o que acabou de escrever)
node dist/backup.js criar --destino /backups/nexora-20260819-0200.nxbk

# De quando é este arquivo? (não pede senha)
node dist/backup.js info --arquivo /backups/nexora-20260819-0200.nxbk

# O arquivo está íntegro e a senha é esta?
node dist/backup.js verificar --arquivo /backups/nexora-20260819-0200.nxbk

# Ele restaura mesmo? (restaura num banco temporário e confere)
node dist/backup.js provar --arquivo /backups/nexora-20260819-0200.nxbk

# Restaurar num banco VAZIO
node dist/backup.js restaurar --arquivo /backups/nexora-20260819-0200.nxbk
```

| Variável                 | Para que serve                                             |
| ------------------------ | ---------------------------------------------------------- |
| `BACKUP_DATABASE_URL`    | Origem (criar) ou destino (restaurar).                     |
| `BACKUP_MAINTENANCE_URL` | Conexão com direito de criar banco — só para `provar`.     |
| `BACKUP_PASSPHRASE`      | A senha. Sem ela, nada acontece.                           |
| `NEXORA_INSTALLATION`    | Código da instalação, gravado no cabeçalho.                |
| `BACKUP_HOUR`            | Hora do backup automático, no fuso do servidor (padrão 2). |
| `BACKUP_KEEP`            | Quantos arquivos manter (padrão 7).                        |

---

## 4. `verificar` e `provar` respondem perguntas diferentes

**`verificar`** decifra o arquivo e confere a tag: a senha é esta, o arquivo não
foi corrompido, o cabeçalho não foi trocado. É necessário e **não é
suficiente** — um arquivo perfeitamente cifrado pode conter um dump que não
carrega.

**`provar`** restaura de verdade, num banco temporário que ele cria e descarta, e
confere:

1. **Voltou alguma coisa.** Um backup de uma base viva que restaura vazio é o
   pior desfecho possível: passa por backup até alguém precisar dele.
2. **Nenhum órfão de chave estrangeira.** A carga usa `--disable-triggers`, que
   desliga _também_ a checagem de integridade referencial — é a troca que torna
   a restauração possível sem depender da ordem das tabelas. Desligar a checagem
   sem refazê-la depois transformaria o `pg_restore` num carregador que aceita
   qualquer coisa. Aqui ela é refeita, restrição a restrição, lida do catálogo
   do banco — uma chave estrangeira criada por migration futura entra sozinha.

Rode `provar` periodicamente. É a única forma de saber que o backup serve.

---

## 5. Automático

O serviço `backup` do `compose.prod.yml` roda num laço que dorme até a hora
configurada. Sem `cron` e sem agendador do sistema operacional: o processo vive
no mesmo compose dos demais, reinicia com eles e não depende de configuração na
máquina do cliente — que é onde o agendamento costuma se perder numa migração de
servidor.

Uma falha **não derruba o laço**. Disco cheio hoje não pode significar nenhum
backup amanhã, quando o disco tiver sido liberado.

E uma falha **não deixa arquivo**. O backup cresce sob `<nome>.parcial` e só
recebe o nome final quando o `pg_dump` sai com zero — publicação atômica. Sem
isso, um `pg_dump` que morria no meio produzia um arquivo **completo, válido e
pela metade**: o `stdout` do processo fecha normalmente, a cifra encerra, a tag
do GCM é gravada, e `verificar` respondia "íntegro" — porque a integridade
criptográfica de fato estava correta. No laço, o erro virava uma linha de log e
o arquivo truncado ficava na pasta como o mais recente, empurrando um backup bom
para fora da retenção. Exatamente o desfecho que este módulo existe para
impedir, e agora com teste: um `pg_dump` de mentira que escreve alguns bytes e
sai com `1`, e a exigência de que nenhum arquivo sobre.

A retenção guarda os `BACKUP_KEEP` mais **recentes**. Sem retenção o disco enche,
a escrita falha e — se ninguém estiver olhando — a instalação passa meses sem
backup novo achando que tem. Uma configuração inválida (`0` ou negativo) **não
apaga nada**: ficar sem backup por causa de um zero digitado errado é o único
desfecho pior do que disco cheio.

---

## 6. Restaurar

**Não há rota, botão nem caminho pela interface**, e isso não é esquecimento.
Restaurar é a operação mais destrutiva do produto e exige superusuário do banco
— por causa do `--disable-triggers`. Uma operação capaz de substituir a base
inteira não pode estar a um clique de distância de quem entrou com a senha de um
operador.

O destino precisa estar **vazio**, e a recusa é explícita. Restaurar por cima ou
apaga o que estava lá, ou mistura duas realidades num banco só. Quem quer
substituir uma base cria outra, restaura nela e troca.

Durante a restauração existe, por alguns instantes, um **dump em claro** no
disco — a tag do GCM só pode ser conferida depois do último byte, e alimentar o
`pg_restore` direto do fluxo significaria escrever no banco dados que ainda não
foram autenticados. Esse arquivo é removido no `finally`, inclusive quando a
restauração falha, e há teste para os dois casos.

Ele nasce numa pasta criada só para ele, com nome sorteado e permissão `700`, e
o arquivo é aberto com `O_CREAT|O_EXCL` e modo `600`. Antes ele ficava em
`<arquivo>.claro`, ao lado do backup: caminho previsível, na pasta que o compose
compartilha entre serviços, e aberto com `createWriteStream`, que **só aplica o
modo quando cria** — com o caminho já existente, ou sendo um link simbólico, o
dump da base inteira saía com a permissão que estivesse lá, ou do outro lado do
link. Dois testes cobrem isso: o modo do arquivo durante a restauração, e um
link plantado no caminho cujo alvo tem de sair intacto.

---

## 7. Requisito de instalação

**O backup conecta como `nexora_backup`**, um papel só de leitura
(`pg_read_all_data`) com `BYPASSRLS`. Não como o dono do schema.

O `pg_dump` desliga `row_security` e, em vez de exportar só o que a policy
deixaria ver, **erra** quando alguma policy se aplicaria a quem conecta. Com
`FORCE ROW LEVEL SECURITY`, ela se aplica ao dono. Até a correção, o backup
conectava como `nexora_owner` e **falhava todo dia nas instalações reais**,
enquanto os testes passavam, porque tiravam backup como superusuário. Quem
achou foi o teste do instalador Windows, no backup de antes de atualizar. O
caso `o papel de backup de producao` (`packages/core/src/__tests__/backup.test.ts`)
tira o backup com os mesmos atributos de produção, e o adversário sem
`BYPASSRLS` precisa ser recusado.

`BYPASSRLS` num papel que **só lê** é o mínimo para um backup completo:
exportar com `--enable-row-security` daria um arquivo íntegro e **vazio**, já
que fora de uma requisição nenhuma empresa está publicada. Instalação Docker
criada antes disso precisa do papel: rodar de novo
`database/scripts/bootstrap-roles.sh` (com `NEXORA_BACKUP_PASSWORD`) e apontar
`BACKUP_DATABASE_URL` para ele.

`pg_dump` e `pg_restore` precisam existir onde o backup roda, em versão **igual
ou maior** que a do servidor. A imagem da API já os traz na versão 17, a mesma do
compose. Ferramentas mais antigas recusam com _"server version mismatch"_ — é
assim que o backup de um cliente para de funcionar depois de uma atualização do
banco, e por isso o CI instala explicitamente a versão do servidor.

---

## 8. Exportação não é backup

São coisas diferentes, e confundi-las custa caro nos dois sentidos.

O **backup** é para _restaurar este sistema_: cifrado, com o schema exato a que
os dados pertencem, e só o NEXORA sabe lê-lo. A **exportação** (`GET /export`, ou
o botão em _Empresa → Seus dados_) é para _levar os dados embora_: formato
aberto, legível sem o produto, sem senha.

Restaurar uma exportação não devolve o sistema ao ar — ela não carrega o schema
nem as chaves. E um backup não serve para entregar dados ao contador — ele é
inútil sem a senha e sem o NEXORA.

A exportação funciona em **qualquer estado de licença**, e isso não é
concessão: os dados são do cliente (`LICENSING.md` §2). Uma instalação em
somente-leitura por licença vencida é exatamente aquela em que alguém precisa
levar os dados embora.

Ela deixa de fora, de propósito, o hash de senha, o nonce de sessão, os tokens
de refresh e os pedidos de recuperação. São credenciais, não dados de negócio: um
arquivo que circula entre o cliente, o contador e o próximo fornecedor não pode
carregar um alvo de quebra offline das senhas de todo mundo.

---

## 9. O que o CI garante

A cada mudança, o job `backup`:

1. aplica as migrations num banco limpo e insere dados;
2. tira um backup e o verifica;
3. **prova** o backup — restaura num banco temporário e confere a integridade;
4. restaura num banco vazio de verdade e confere que a linha voltou;
5. confirma que a verificação **reprova** a senha errada.

O passo 5 existe porque sem ele um defeito que fizesse a verificação passar
sempre deixaria o critério de saída verde e inútil.
