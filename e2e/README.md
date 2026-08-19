# Testes de ponta a ponta

Sobem a API e o Next **de verdade**, contra um PostgreSQL de verdade, e dirigem
um navegador de verdade. Nao ha mock: o que estes testes provam — que o token
nunca chega ao JavaScript, que a rota protegida redireciona, que mexer na matriz
de permissoes muda o menu de quem ja esta dentro — depende do comportamento real
dos tres, e um duble de qualquer um deles provaria apenas que o duble concorda
com quem o escreveu.

Rodam contra o **artefato de producao** (`next build` em modo standalone e a API
compilada), e nao contra o servidor de desenvolvimento: e o que o cliente
instala.

## Rodar

```bash
bash e2e/preparar-banco.sh          # uma vez: banco, papel restrito e permissoes
pnpm build                          # os testes usam o artefato, nao o dev server
pnpm --filter @nexora/e2e exec playwright install chromium
pnpm --filter @nexora/e2e test:e2e
```

Um caso especifico, ou so o criterio de 360px:

```bash
pnpm --filter @nexora/e2e exec playwright test --project=celular
pnpm --filter @nexora/e2e exec playwright test -g "matriz de permissoes"
```

## Variaveis

| Variavel                                      | Para que serve                                                                               |
| --------------------------------------------- | -------------------------------------------------------------------------------------------- |
| `NEXORA_E2E_WEB_PORT` / `NEXORA_E2E_API_PORT` | Portas dos servicos (3100 e 3101).                                                           |
| `NEXORA_E2E_APP_DATABASE_URL`                 | Conexao da aplicacao — papel **restrito**.                                                   |
| `NEXORA_E2E_ADMIN_DATABASE_URL`               | Conexao do dono, para migrations e limpeza.                                                  |
| `NEXORA_E2E_CHROMIUM`                         | Caminho de um Chromium ja instalado, quando a maquina traz o navegador fora do lugar padrao. |

## Decisoes que custaram caro

**Banco proprio.** Separado do `nexora_test` usado pelos testes de integracao:
os dois truncam tabelas, e compartilhar faria uma suite apagar o cenario da
outra — o que aparece como teste instavel, nunca como erro claro.

**Papel restrito.** A API conecta por `nexora_app`, que e `NOSUPERUSER
NOBYPASSRLS`. Superusuario ignora **toda** policy de Row Level Security em
silencio, e um E2E que rodasse como superusuario nao provaria isolamento nenhum.

**Nunca reaproveitar servidor.** `reuseExistingServer: false`, inclusive fora do
CI. Reaproveitar um servidor que ja estivesse na porta parece economizar alguns
segundos e custa muito mais: a suite passa a testar a build **anterior**,
enquanto a mudanca recem-compilada nunca chega ao navegador. Aconteceu aqui, e a
unica pista foi um teste que continuou passando depois de uma sabotagem
deliberada.

**Copiar os estaticos faz parte de subir o servidor.** O `next build` standalone
nao copia `.next/static` para dentro do proprio bundle. Sem a copia o servidor
sobe, responde 200, entrega o HTML e nao entrega o JavaScript: a tela aparece
inteira e nao reage a clique nenhum. Como o sintoma nao se parece nem um pouco
com a causa, o passo virou parte do comando (`preparar-estaticos.mjs`) em vez de
uma linha na documentacao que alguem esquece.

**Um worker so.** Os testes compartilham **uma** instalacao — a janela do
bootstrap so abre uma vez. Em paralelo, um caso alteraria a permissao que o
outro esta conferindo. O caso que mexe na matriz devolve o padrao no fim, pelo
mesmo motivo.
