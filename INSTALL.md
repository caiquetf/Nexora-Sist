# INSTALL.md

Instalação do NEXORA ERP no servidor do cliente. Cobre a §21 do briefing.

Um comando:

```bash
sudo bash infrastructure/install.sh
```

---

## 1. Por que um instalador, e não uma lista de comandos

Uma sequência manual erra em **silêncio**. O exemplo que motivou este arquivo: se
o passo dos papéis do banco for pulado, a aplicação conecta como superusuário —
que **ignora toda policy de Row Level Security sem avisar**. O sistema sobe, a
tela funciona, os testes do cliente passam, e o isolamento multiempresa está sem
a segunda barreira. Ninguém descobre até o dia em que uma empresa vê dado de
outra.

Por isso o instalador não apenas executa: ele **verifica**, e recusa terminar se
a instalação não estiver certa.

---

## 2. O que ele faz

1. **Confere o ambiente** — `docker`, `docker compose` v2, `openssl`, a porta
   443 livre e espaço em disco. Porta ocupada é a falha mais comum; sem esta
   conferência ela aparece como um contêiner reiniciando em laço, dez minutos
   depois, num log.
2. **Gera os segredos** — senhas dos dois papéis do banco, o par EdDSA dos tokens,
   a senha do backup e o **certificado TLS**. Tudo com `openssl`, **no servidor
   do cliente**: a chave privada dos tokens não existe em imagem, em repositório
   nem no fabricante.
3. **Escreve o `.env`** com permissão `600`, e as chaves em `secrets/` com `700`.
4. **Sobe os serviços** e espera ficarem saudáveis.
5. **Verifica**: migrations aplicadas, papel da aplicação **sem** `BYPASSRLS`,
   **TLS de pé com a porta 80 redirecionando para ele**, e a API respondendo que
   aguarda o primeiro usuário.
6. **Entrega o endereço** da tela de instalação inicial.

### 2.1 TLS não é opcional

O certificado é autoassinado, gerado no servidor, válido por 825 dias. O
navegador **vai avisar** na primeira visita, e esse aviso incomoda — mas o custo
do outro caminho é maior e silencioso:

> O cookie de sessão só recebe o atributo `Secure` quando a requisição chega por
> HTTPS. Servindo em `http`, a sessão de qualquer usuário — inclusive a do
> proprietário, que vale 30 dias — e a senha digitada na tela de entrada
> trafegam **em claro** na rede do cliente. Qualquer máquina no mesmo segmento
> lê as duas coisas, e nada em lugar nenhum reclama.

Para tirar o aviso do navegador, substitua os dois arquivos por um certificado
da sua autoridade e reinicie o nginx:

```bash
cp seu.crt infrastructure/nginx/certs/nexora.crt
cp sua.key infrastructure/nginx/certs/nexora.key
chmod 600 infrastructure/nginx/certs/nexora.key
docker compose -f infrastructure/docker/compose.prod.yml restart nginx
```

Com domínio próprio, passe-o na instalação para o nome entrar no certificado:
`./infrastructure/install.sh --dominio erp.suaempresa.com.br`.

**`--sem-tls`** existe para a instalação que já está atrás de um proxy
terminando TLS. Nesse caso o proxy da frente **precisa** mandar
`X-Forwarded-Proto: https`; sem isso o problema acima continua de pé.

`--somente-preparar` para nos passos 1 a 3, para conferir a configuração antes de
qualquer contêiner subir.

---

## 3. A senha do backup

O instalador a imprime **uma vez**, em destaque, e manda copiá-la para fora do
servidor.

Ela cifra todos os backups e **não é recuperável** — não há chave mestra nem
caminho de suporte que abra um arquivo sem ela (`BACKUP.md` §2). Guardada apenas
no servidor, ela não protege de incêndio, roubo nem ransomware, que são
exatamente os casos em que o backup é usado.

---

## 4. O `.env` nunca é sobrescrito

Se ele já existe, o instalador **para**. Ele guarda as senhas do banco em uso e a
senha do backup: regerar qualquer uma transformaria os backups existentes em
arquivos que ninguém consegue abrir, e o banco em uma base inacessível.

Reinstalar por cima de uma instalação com dados é uma decisão que precisa ser
tomada por uma pessoa, não por um script.

---

## 5. Detalhes que custaram tempo

**Senhas alfanuméricas.** `openssl rand -base64` produz `/` e `+`, que quebram a
URL de conexão do PostgreSQL. O sintoma — _"autenticação falhou"_ com a senha
certa — custa horas de procura no lugar errado.

**Fuso do servidor.** `TZ` vai para o compose porque "backup às 2h" significa 2h
da madrugada de quem opera a loja. Em UTC, um cliente no Brasil teria o backup às
23h, no meio do fechamento do caixa.

---

## 6. Depois de instalar

Abra `https://<servidor>/` e crie a empresa e o primeiro usuário. Depois disso a
tela de instalação **deixa de existir** — a janela se fecha no instante em que o
primeiro usuário passa a existir.

Prove o backup de vez em quando:

```bash
docker compose -f infrastructure/docker/compose.prod.yml \
  run --rm backup node dist/backup.js provar --arquivo /backups/<arquivo>
```

`provar` restaura de verdade num banco temporário e confere a integridade. É a
única forma de saber que o backup serve — ver o arquivo na pasta não é.
