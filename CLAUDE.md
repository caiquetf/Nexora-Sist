# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

O `README.md` diz o que o produto é e como subi-lo. Este arquivo cobre o que só
se descobre lendo vários arquivos — ou errando primeiro.

---

## Comandos

```bash
pnpm install
pnpm lint          # ESLint, inclui as regras de fronteira entre módulos
pnpm typecheck     # TypeScript strict
pnpm test          # turbo run test --concurrency=1
pnpm test:coverage # o que o CI roda; os limites reprovam o PR
pnpm build
pnpm format        # Prettier; `format:check` é o que o CI verifica
```

**Os testes exigem um PostgreSQL real** — não há mock de banco, de propósito, e
sem as duas URLs abaixo eles falham na conexão:

```bash
export TEST_ADMIN_DATABASE_URL=postgresql://nexora:nexora@127.0.0.1:5432/nexora_test
export TEST_APP_DATABASE_URL=postgresql://nexora_app:nexora@127.0.0.1:5432/nexora_test
```

Dois papéis, e a diferença é o ponto: `nexora` é dono do schema e aplica as
migrations; `nexora_app` é `NOSUPERUSER NOBYPASSRLS` e é por ele que a aplicação
sob teste conecta. Superusuário **ignora toda policy de Row Level Security em
silêncio** — enquanto a suíte rodava como superusuário, três defeitos de
isolamento passaram verdes. O passo "Criar o papel da aplicação" em
`.github/workflows/ci.yml` é a receita exata; `database/scripts/bootstrap-roles.sh`
é o equivalente de produção.

**Os testes de ponta a ponta** sobem a API e o Next de verdade e dirigem um
navegador, contra um banco **próprio** (`nexora_e2e`) — os dois truncam tabelas,
e compartilhar faria uma suíte apagar o cenário da outra:

```bash
bash e2e/preparar-banco.sh                                   # uma vez
pnpm build                                                   # rodam contra o artefato, não contra o dev server
pnpm --filter @nexora/e2e exec playwright install chromium
pnpm --filter @nexora/e2e test:e2e
```

Duas armadilhas já pagas, ambas com o mesmo sintoma — teste verde que não
testou nada, ou falha que não se parece com a causa — e ambas resolvidas dentro
do `e2e/playwright.config.ts`: servidor **nunca** é reaproveitado (senão a suíte
testa a build anterior), e a cópia de `.next/static` para dentro do standalone
faz parte do comando que sobe o servidor (sem ela o Next entrega o HTML e não
entrega o JavaScript: a tela aparece inteira e não reage a clique nenhum).
`e2e/README.md` tem o resto.

Um arquivo ou caso específico:

```bash
pnpm --filter @nexora/core exec vitest run src/__tests__/migrate.test.ts
pnpm --filter @nexora/api exec vitest run src/__tests__/auth.e2e.test.ts -t "bloqueia a conta"
```

`fileParallelism: false` em cada pacote e `--concurrency=1` no turbo não são
pessimismo: os testes de integração compartilham um banco e truncam tabelas entre
casos, então em paralelo um apaga o cenário do outro — e isso aparece como teste
instável, nunca como erro claro.

Migrations, fora do teste:

```bash
MIGRATION_DATABASE_URL=... node apps/api/dist/migrate.js   # exige build antes
```

---

## Arquitetura: o que precisa ser entendido antes de mexer

Monólito modular em workspaces pnpm + Turborepo. `packages/core` é o kernel
(domínio puro e persistência), `packages/contracts` os schemas Zod compartilhados
com a interface, `apps/api` o NestJS, `apps/web` o Next.js, `modules/` os módulos
de negócio (`registry`, `inventory`, `sales`, `finance`, `purchases`, `pos`), `database/migrations` as migrations do kernel.

### Isolamento multiempresa: duas barreiras, e as duas importam

1. **`ScopedDb`** (`packages/core/src/persistence/scope.ts`) — o escopo faz parte
   do tipo; consulta sem escopo não compila.
2. **Row Level Security** — as policies leem `app.company_id`, publicado por
   `withTenantTransaction` com `SET LOCAL`.

As duas existem porque falham de formas diferentes: o `ScopedDb` protege o código
que passa por ele, a RLS protege também SQL cru, migration distraída e módulo de
terceiro.

**Ler dentro de uma transação aberta exige passar o `tx`.** `withTenantTransaction`
sobre `this.db` pega **outra** conexão do pool, que não enxerga escrita ainda não
commitada. O `PATCH /users/:id` respondia com a lista de filiais anterior à
atualização que ele mesmo acabara de fazer.

**A armadilha mais frequente deste repositório:** ler uma tabela protegida **fora**
de uma transação com escopo devolve **zero linhas em produção** e funciona
perfeitamente em teste com superusuário. Silencioso dos dois lados. Já aconteceu
com as concessões de permissão, com a lista de filiais e com a leitura de módulos
ativos. Se um repositório precisa de uma tabela com `company_id`, ele lê dentro de
`withTenantTransaction`. O caso derivado do catálogo do banco em
`packages/core/src/__tests__/rls-coverage.test.ts` existe para que a próxima
ocorrência seja encontrada por máquina, e não em produção.

### Autorização é lida do banco a cada requisição

O token de acesso é afirmação de **identidade**. O que aquela identidade pode
fazer — vínculo com a empresa, papel, empresa ativa — vem do banco, na mesma
consulta que confere o nonce de sessão (`apps/api/src/auth/auth.guard.ts`). Nunca
tire papel nem permissão do token: um usuário rebaixado operaria como admin até
o token expirar, e um usuário removido da empresa continuaria dentro dela.

O nonce de sessão é o que faz logout, troca de senha e desativação valerem na
hora, sem lista negra. Girar o nonce derruba todo token já emitido.

Ordem dos gates (`ARCHITECTURE.md` §6.3): autenticado → módulo ativo → permissão.
Módulo antes de permissão porque negar por módulo não contratado é conversa
comercial, e negar por permissão é configuração interna do cliente — respostas
diferentes.

### Permissões

Catálogo **fechado** (`packages/core/src/authorization/permissions.ts`): chave
fora dele não existe e falha fechada. Papéis são **independentes** — `admin` não
herda de `manager`. Cada permissão tem **piso**, aplicado na leitura, então
concessão antiga ou gravada à mão nunca desce abaixo dele. Permissão `grantable:
false` **jamais** consulta concessões.

A matriz por empresa vive em `settings` sob a chave `core.role_grants`, e
`settings` é única por (chave, empresa, filial, usuário) — leitura da matriz fixa
`branch_id IS NULL AND user_id IS NULL`, senão uma preferência pessoal passa a
valer como matriz da empresa.

O menu (`/modules/navigation`) usa **as mesmas** concessões que os guards. O menu
não protege nada — cada rota tem o próprio guard — mas não pode discordar do
backend.

### Migrations

Runner próprio (`packages/core/src/persistence/migrate.ts`), não o do drizzle-kit,
por duas exigências:

- **Checksum por arquivo.** Migration aplicada é fato histórico daquela
  instalação. **Nunca edite uma migration já aplicada** — nem para acrescentar um
  comentário; o guard derruba a partida. Crie outra.
- **Advisory lock numa conexão reservada.** Advisory lock é de sessão, e sessão é
  conexão: pedi-lo "pelo pool" faz o destravamento cair numa sessão que não segura
  a trava, o que devolve `false` com WARNING em vez de erro, e a trava fica
  pendurada até aquela conexão morrer.

A API **recusa a partida** contra banco desatualizado, e recusa em produção se o
papel do banco não estiver sujeito a RLS. As duas verificações estão em
`apps/api/src/main.ts`.

### Sistema de módulos

Manifesto declarativo validado por Zod (`defineModule`), resolvido em ordem
topológica na partida — conjunto incoerente derruba o processo em vez de falhar na
primeira requisição que tocar o módulo com problema. Ativação é **por empresa**,
uma linha em `company_modules`, e vale na requisição seguinte sem restart: as
rotas são registradas uma vez e o gate decide por empresa.

Regras verificadas por teste de arquitetura (`MODULE_SYSTEM.md` §6):

- Módulo **nunca** importa outro módulo. Use evento de domínio ou porta declarada
  por quem consome.
- `src/domain/` é regra de negócio pura: sem NestJS, sem ORM, sem HTTP.
- Toda tabela de módulo nasce com `company_id`, RLS habilitada **e forçada**, e o
  gatilho `nexora_touch_updated`.
- O kernel não sabe nada de módulo de negócio.

`pnpm nexora:module:new <id> [--name "Nome"]` gera a estrutura certa.

### Licenciamento

Licença assinada em Ed25519, verificada **offline**, resolvida no servidor a cada
requisição com cache in-process de segundos — nunca embutida em token.

Dois modelos de cobrança no mesmo formato, separados **no tipo** (união
discriminada por `billing_model`): `valid_until` não existe na perpétua, então
código que tentasse verificar vencimento de uso numa perpétua não compila.
Assinatura degrada em três estágios; **perpétua nunca degrada** — manutenção
vencida congela atualização e encerra suporte, e não altera nada na operação.
Bloquear uma perpétua é quebra de contrato, e é a regra mais fácil de quebrar
numa refatoração distraída.

O que **nenhum** estado de licença pode fazer: impedir ler, exportar ou migrar
dados. Não existe ramo em `license.guard.ts` capaz de negar um `GET`, e é assim
que deve continuar.

O gate de escrita falha fechado — toda rota que muda estado exige direito de
escrita, salvo `@LicenseExempt(motivo)`, com o motivo no código. Rota nova nasce
protegida.

Duas condições distintas para um módulo: `MODULE_NOT_LICENSED` (não contratado,
conversa comercial) e `MODULE_NOT_ACTIVE` (contratado e desligado pela empresa).

Chave privada **nunca** entra aqui. `EMBEDDED_LICENSE_KEYS` guarda só as
públicas; `LICENSE_PUBLIC_KEYS` é recusada em produção. Emissão é
`tools/licensing/issue-license.mjs`, que nunca entra numa imagem.

A renovação que chega pelo **heartbeat só amplia** (`renovacaoAmplia`): mais
nova que a em uso, sem tirar módulo, teto, prazo, edição ou recurso, e nunca
trocando perpétua por assinatura. Sem isso, o servidor do fabricante — ou quem
repetisse uma resposta antiga dele — teria uma trava remota sobre a escrita do
cliente. Reduzir é pela tela, por decisão de quem administra a instalação.

Fora de produção e sem licença, `usesDevelopmentLicense` libera tudo. Depende de
`NODE_ENV !== "production"` de propósito — não de arquivo ou variável ausente —
para que nenhuma configuração a ligue no servidor de um cliente.

### Dinheiro e numeração

Valor monetário em `decimal.js`, persistido como string em `NUMERIC` —
`money()` é `NUMERIC(18,6)`, `rate()` é `NUMERIC(18,10)`, e a distinção é
proposital: valor respeita a escala da moeda (ISO 4217), taxa não. Nunca `float`,
nunca `number` para dinheiro.

Numeração de documento é **sem lacuna**, por `SELECT ... FOR UPDATE` em
`document_sequences` — não por `SEQUENCE`, que não volta atrás em rollback e
deixaria buraco na numeração fiscal.

Somar e multiplicar esses valores é `packages/core/src/money/decimal6.ts`, e não
`decimal.js`: `money.ts` arredonda pela **moeda**, e o que se precisa ao comparar
com o banco é espelhar `numeric(18,6)` exatamente. Está no kernel porque já
estava escrito duas vezes, idêntico, em `sales` e em `finance` — e a terceira
cópia seria a garantia de que uma delas divergiria, como um total que não bate,
sem erro nenhum. **Não escreva uma quarta.**

### Erros e log

`HttpExceptionFilter` monta o envelope com `code`, `message`, `details` e
`traceId`. O `traceId` nasce no `RequestLoggerMiddleware`, chega ao cliente no
cabeçalho e no corpo do erro, e o que vem do cliente em `x-trace-id` é **entrada
validada**. Log técnico é JSON, uma linha por requisição, e nunca registra corpo,
`Authorization` nem query string.

---

## Regras que não se negociam

Vêm do briefing do produto e de `SECURITY.md`. Uma mudança que as contrarie está
errada mesmo que os testes passem.

1. **Os dados são do cliente.** Nenhum mecanismo pode impedi-lo de ler, exportar
   ou migrar os próprios dados — em nenhuma circunstância, licença vencida
   inclusive. Nada de backdoor, apagamento remoto, corrupção deliberada ou
   bloqueio de dados. Desativar módulo esconde funcionalidade e **preserva
   dados**; remoção é ação separada, explícita e confirmada.
2. **A chave privada de licenciamento nunca entra no repositório, no artefato nem
   no CI.** Só a pública é embutida. Nada de credencial, token, `.env` real,
   certificado privado ou dado de cliente versionado.
3. **A regra comercial vive no backend.** Esconder no frontend não é proteção:
   código de navegador é inspecionável. Módulo não contratado responde 403.
4. **Feature sem teste não está pronta.** E teste que passa com superusuário não
   testou RLS.
5. **Schema só muda por migration.** Nunca `ALTER TABLE` à mão em cliente.

---

## Ao trabalhar aqui

- **Analise antes de mudar.** Não reescreva partes grandes sem necessidade, não
  remova funcionalidade sem autorização, não adicione dependência sem
  justificativa (e ela passa por `scripts/check-licenses.mjs`), não faça refatoração
  estética ampla.
- **Discorde quando for o caso.** Se uma ideia for ruim, diga que é ruim e por
  quê, com a alternativa. Concordar automaticamente aqui custa caro depois.
- **Corrija a função, não o teste.** Quando um teste falha, a hipótese padrão é
  que o código está errado.
- **Três armadilhas de JavaScript que já custaram defeito real aqui**, todas
  com o mesmo formato — o valor errado atravessa a comparação sem reclamar:
  - `Boolean("false")` é `true`. `z.coerce.boolean()` numa query string fazia
    `?includeInactive=false` **ligar** o filtro. Use `booleanoDeQuery`.
  - `NaN < 1` é falso e `slice(NaN)` devolve a lista inteira. `BACKUP_KEEP=sete`
    apagaria **todos** os backups. Valide com `Number.isInteger`, nunca só com
    comparação.
  - `setHours(NaN)` produz `Invalid Date`, e `setTimeout(NaN)` dispara na hora.
    Um agendamento inválido vira laço em rajada, não erro.
  - `new Date("2026-02-30")` **não** é `Invalid Date`: o JavaScript rola o dia
    excedente e devolve 2 de março, calado. Conferir por `Invalid Date` não
    valida data nenhuma — só a ida e volta pelo formato prova que ela existe.
- **Comentário explica _por quê_.** O código já diz o _o quê_. Os comentários
  deste repositório registram a decisão e o defeito que a motivou — mantenha esse
  padrão, em português, sem acento nos comentários de código.
- **Atualize o documento junto com o código.** `ARCHITECTURE.md`,
  `MODULE_SYSTEM.md`, `SECURITY.md` e `LICENSING.md` são parte do produto; uma
  decisão nova que não aparece neles vira folclore.
- **Antes de abrir PR:** `pnpm format:check && pnpm lint && pnpm typecheck &&
pnpm test:coverage && pnpm build` e `node scripts/check-licenses.mjs`. É o que o
  CI exige.

---

## Os defeitos que se repetem

As revisões de código das Fases 5 a 9 e a do projeto inteiro, depois delas,
acharam dezenas de defeitos. Estes padrões apareceram **mais de uma vez**, em
módulos diferentes, escritos com semanas de distância. Procure por eles antes de
a revisão procurar.

### 1. Chave estrangeira simples entre módulos

Uma FK simples prova que a linha **existe**, e não que ela é da mesma empresa. A
RLS não pega: a linha apontada tem o escopo dela correto, e a conferência de FK
roda como dono da tabela, por fora da policy.

Toda referência entre tabelas com `company_id` usa a chave composta
`(company_id, id)`, e a tabela referenciada publica `UNIQUE (company_id, id)`.
Esqueceu em produto (0004), em parceiro (0005) e em filial (0010) — três vezes,
sempre descoberto pela revisão, nunca por teste.

Compras trouxe uma variante que a regra acima **não** cobre: quando duas tabelas
do mesmo módulo se referenciam, a chave por empresa não basta. Uma linha de
recebimento aponta para um item de pedido, e nada impede que esse item seja de
**outro pedido da mesma empresa** — as duas linhas estão no escopo certo, e a RLS
aprova as duas. A chave precisa carregar também o `order_id`, e a tabela
referenciada publicar `UNIQUE (company_id, order_id, id)`. Sempre que o vínculo
que importa for mais estreito do que "mesma empresa", ele entra na chave.

### 2. Porta chamada de dentro de transação

Uma porta abre a **própria** transação. Chamá-la de dentro de outra pega uma
segunda conexão do pool com a primeira ainda na mão; com `max` requisições
simultâneas, a API trava inteira — sem erro, sem log, sem voltar.

Toda chamada de porta acontece **fora** da transação: antes, para validar, ou
depois, para completar a resposta. Quando o dado precisa entrar na escrita,
busque antes e passe o valor. Quando o caso de uso precisa dos dois na mesma
transação, exponha um método que **recebe** a transação (`lancarNaTransacao`),
em vez de abrir outra.

A revisão do projeto achou mais duas (contagem de inventário e reativação de
filial). `apps/api/src/__tests__/pool-de-uma-conexao.e2e.test.ts` sobe a API com
**uma** conexão no pool: ali, porta dentro de transação não trava em silêncio —
falha. Fluxo novo que chama porta entra nesse arquivo.

### 3. Janela fixa de busca que mente

`?pageSize=200` e comparação em JavaScript depois. O item 201 some, e a tela
afirma que ele **não existe** — "nenhum produto com o código", "(removido do
cadastro)". Afirmar que o dado sumiu é pior do que não mostrá-lo.

Aconteceu na busca de produto (Fase 7), na lista de títulos (Fase 8) e na lista
de fornecedores (Fase 9). A correção é sempre a mesma: consulta exata no banco,
ou resolução pelos ids que a página realmente tem.

Em Compras houve a variante que **trava** em vez de esconder: na edição, um
`<select>` cujo `defaultValue` não casa com nenhuma opção aparece vazio, e com
`required` o formulário não envia — sem dizer o que falta. Toda lista de escolha
precisa conter o valor que o documento **já tem**, venha ele de onde vier.

Quem está fora da janela precisa de outra porta de entrada, e ela é **exata**:
cliente, fornecedor e parceiro de título chegam pelo documento
(`?document=`, resolvido em `apps/web/src/lib/parceiro.ts`), e o item da vitrine
por igualdade de SKU — nunca por busca de trecho seguida de `find`.

A variante mais perigosa é a **falha que vira lista vazia**:
`resposta.ok ? resposta.data : []`. A tela afirma que o cadastro está vazio com a
rede fora do ar — e, pior, a lista vazia alimenta formulário. Na edição de
usuário, "nenhuma filial" fazia salvar apagar os vínculos, e sem vínculo a pessoa
alcança **todas** as filiais: uma requisição que falhou concedia acesso. Lista
que falhou é `listasQueFalharam` + `ListasIncompletas`, e formulário que depende
dela não abre sem ela.

### 4. Valor derivado escrito pela aplicação

Saldo de estoque, valor baixado de um título, situação de documento. Se a
aplicação escreve, uma rota nova que esqueceu de atualizar faz os dois números
divergirem — e ninguém sabe qual está certo, porque os dois foram escritos pela
mesma aplicação que errou.

Quem mantém é o **gatilho**, e ele recalcula do zero em vez de somar o delta:
incrementar é mais rápido e erra em silêncio quando uma linha entra por um
caminho que ele não viu.

Vale também para o **status** derivado: em Compras, `partially_received` e
`received` saem do gatilho, e não de uma rota — a API recusa marcá-los à mão. Um
estado de recebimento que a aplicação escrevesse permitiria dizer "recebido" com
o galpão vazio.

Em Compras, `partially_received` e `received` saem do gatilho. O PDV trouxe a
variante inversa, e ela vale registrar: o `esperado`, o `contado` e a
`diferenca` do fechamento **são gravados pela aplicação**, e isso está certo —
eles não são valor derivado, são o **fato daquele fechamento**. Recalcular o
esperado na leitura, meses depois, daria outro número se o fundo de troco fosse
corrigido, e a conferência que o operador assinou deixaria de existir. A
distinção é o tempo: derivado é o que precisa concordar com os fatos **agora**;
fato histórico é o que precisa continuar dizendo o que dizia **naquele dia**.

Escrito uma vez e nunca mais, e com o que o alimenta imutável — movimento e
pagamento são append-only, e sessão fechada não recebe linha nova. Sem essas
duas garantias, seria só um número solto para divergir.

### 4.1. Numeração por filial, unicidade por empresa

`allocateNumber` sequencia por **(empresa, série, filial)**: cada filial tem a
própria contagem, e todas começam em 1. Um índice único por `(company_id,
number)` — sem a filial — faz a primeira emissão da segunda filial colidir com a
primeira da matriz.

E não adianta tentar de novo: o rollback desfaz o incremento da sequência junto
com o resto, então a tentativa seguinte pede o mesmo número. A filial fica
travada **para sempre**.

Estava em cinco séries, de três módulos, escritas em três fases diferentes.
Número repetido entre filiais é o comportamento certo — cada estabelecimento tem
a própria série, como no talão de notas —, e o que identifica o documento é o par
`(filial, número)`.

### 5. O comentário promete o que o código não faz

Cinco vezes. A porta de estoque dizia "em lote e numa transação só" e baixava
item a item; a emissão de título dizia "a falha aqui NÃO desfaz a venda" e
derrubava; o parser dizia tratar milhar e lia `1.234` como 1,234. Na Fase 9,
três comentários prometiam que o `doctor` financeiro acha o recebimento sem
título — e ele filtrava `origin = 'sale'`, então o recebimento era invisível; e
a tela dizia "aplicar de novo não duplica" enquanto a idempotência era uma
leitura seguida de uma escrita em transações diferentes, que dois cliques
simultâneos atravessam.

A revisão do projeto achou mais: o log "nunca registra query string" gravava
`originalUrl`; o piso de permissão era "elevado" e o código descarta; a rota da
vitrine dizia buscar o SKU no banco e filtrava uma janela; e o `SECURITY.md`
prometia CSP sem `unsafe-inline` e lint contra `dangerouslySetInnerHTML` e SQL
cru — nenhum dos três existia. Documento de segurança é contrato do mesmo jeito.

Quando um comentário afirma um contrato, **leia o código abaixo dele com essa
afirmação na mão**. Comentário que mente é pior que comentário ausente, porque
a próxima pessoa confia nele.

### 6. Teste de propriedade que testa o gerador

O critério da Fase 8 pedia dados aleatórios provando que o balancete fecha.
Removida a constraint do banco, o teste **continuou passando**: o gerador só
produz lançamentos que fecham.

Todo teste de invariante precisa da metade adversária — a que **tenta** gravar
o estado proibido, por todos os caminhos que existem, inclusive os que a
aplicação não usa. E vale conferir por sabotagem: desfaça a correção e veja o
teste reprovar. Um teste que passa nos dois lados não testa nada.

### 7. Ler e depois escrever, em instruções separadas

"Já existe? Então não faço" — uma leitura e, depois, a escrita. Dois cliques
simultâneos passam os dois pela leitura. Apareceu seis vezes numa revisão só: a
venda concluída duas vezes baixava o estoque em dobro; o título da venda saía
duplicado; o pedido da loja aceito duas vezes gerava duas vendas; a NF-e ia duas
vezes à SEFAZ; o anúncio salvo duas vezes dava 500; e a reconciliação de estoque
gravava a soma lida antes por cima de um movimento confirmado no meio.

Quem decide é o banco, numa instrução só: a **reivindicação**
(`UPDATE ... SET x = now() WHERE x IS NULL RETURNING`, e o número de linhas diz
quem age — devolvida se a porta falhar), o **índice único** com o conflito
traduzido, o **upsert** (`ON CONFLICT DO UPDATE`), ou a **trava antes da soma**.

E o teste precisa ser determinístico. Chamadas em paralelo raramente se cruzam —
as transações são curtas demais, e o teste passa com o código errado. O que
funciona: uma conexão abre a transação e **segura**, a operação sob teste roda e
fica esperando a trava (`pg_stat_activity`, `wait_event_type = 'Lock'`), e só
então a primeira confirma. Veja `ateAlguemEsperarPorTrava` em
`modules/inventory/src/__tests__/saldo.test.ts`.

### 8. A data de hoje em UTC

`new Date().toISOString().slice(0, 10)` é a data de Greenwich. No Brasil, das 21h
à meia-noite, já é amanhã: o título que vence hoje aparecia vencido, a baixa da
noite saía datada do dia seguinte, e a venda das 22h do último dia do mês lançava
receita no mês **seguinte**. Estava em doze lugares.

A data de hoje é `dataLocal()` (`@nexora/contracts`), no fuso do processo — o
`TZ` que o compose passa à API e à interface. Uma regra de lint impede a volta.
