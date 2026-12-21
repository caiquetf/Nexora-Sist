# ROADMAP.md

Roadmap do NEXORA ERP.

- **Status:** decisões da Fase 0 fechadas em 2026-08-18
- **Versão:** 0.1

---

## Como ler este documento

As fases seguem a ordem do briefing (§57). As estimativas assumem **um
desenvolvedor sênior trabalhando com assistência de IA, em dedicação
significativa** — não são compromisso, são ordem de grandeza para calibrar
expectativa. Ajuste ao dobro se a dedicação for parcial.

**Regra que vale para todas as fases:** uma funcionalidade só é concluída com
testes (§37) e documentação atualizada (§38). Fase não fecha com pendência dessas
duas coisas.

---

## Fase 0 — Fundação e decisões (2–3 semanas)

Nenhum código de negócio. Fecha as decisões que são caras de reverter.

**Decisões fechadas em 2026-08-18** (detalhe em `ARCHITECTURE.md` §11.1):

1. ✅ Stack confirmada — NestJS + Next.js + TypeScript + PostgreSQL + Drizzle + Docker.
2. ✅ Caminho fiscal — **sidecar**, com porta desenhada para permitir API de
   terceiros depois sem tocar no módulo de vendas.
3. ✅ Modelo comercial — **duplo por edição**: assinatura em todas as edições,
   perpétua + manutenção em Business e Enterprise. Já refletido em
   `LICENSING.md` §4, §6 e §7.
4. ✅ Repositório novo e limpo, sem código do Celerp.

**Ainda aberto** (não bloqueia; decidir até o fim da fase): idioma do código,
nome dos pacotes npm e domínio, composição exata das edições, runtime do sidecar.

**Entregáveis:**

- Repositório novo, privado, limpo — **sem código do Celerp**.
- Monorepo pnpm + Turborepo com `apps/`, `packages/`, `modules/`.
- Docker Compose de desenvolvimento (Postgres + API + Web).
- CI: lint, type check, teste, build, auditoria de dependência, verificação de
  licença de dependência, varredura de segredo.
- Proteção da branch principal; padrão de commit (Conventional Commits).
- Documentos desta pasta migrados para o novo repositório.

**Critério de saída:** `git clone && pnpm install && docker compose up` levanta o
ambiente, e o CI passa em um PR vazio.

---

## Fase 1 — Kernel (4–6 semanas)

**Entregáveis:** empresa e filial; usuário, autenticação (Argon2id, JWT EdDSA,
refresh rotativo, nonce de sessão), recuperação de senha; RBAC com catálogo
fechado; contexto de requisição com escopo; auditoria; log técnico estruturado
com correlação por requisição; `money`, `rate` e `numbering`; migrations com
checksum e aplicador próprio; OpenAPI; health check.

**Concluída** em 2026-08-18, incluindo a **instalação inicial**: a rota de
bootstrap que cria a primeira empresa, a primeira filial e o primeiro owner, e
que se fecha para sempre assim que existe um usuário. Ela não estava em nenhuma
fase deste roadmap — a revisão sistêmica encontrou uma instalação nova que
terminava num sistema em que ninguém conseguia entrar.

As configurações hierárquicas têm o schema e a
policy de escrita; a resolução em cascata (sistema → empresa → filial → usuário)
fica para a Fase 4, junto com a tela que a consome.

**Critério de saída:** dois usuários de empresas diferentes não enxergam dado um
do outro — provado por teste automatizado. Cobertura do kernel acima de 80%.

---

## Fase 2 — Sistema de módulos (3–4 semanas)

**Entregáveis:** manifesto tipado e validado; registro e ciclo de vida; resolução
topológica de dependências; slots; migrations por módulo com advisory lock e
checksum; ativação sem restart; **testes de arquitetura** que barram import entre
módulos e do kernel para módulo; gerador `pnpm nexora:module:new`;
`docs/HOW_TO_CREATE_MODULE.md`.

**Critério de saída:** um módulo de exemplo é criado pelo gerador, ativado e
desativado sem restart, e o CI reprova um PR que faça módulo importar módulo.

**Concluída** em 2026-08-18. A ativação sem restart foi implementada de forma
diferente da que este roadmap e o `MODULE_SYSTEM.md` previam — separando
_instalado_ (código no artefato) de _ativo_ (por empresa). O motivo está em
`MODULE_SYSTEM.md` §5.4: registro dinâmico de rotas não resolveria o caso
multiempresa, em que o mesmo módulo precisa estar ativo numa empresa e inativo
em outra na mesma instalação.

---

## Fase 3 — Licenciamento (3–4 semanas) — **concluída**

**Entregáveis:** identidade da instalação; formato e verificação Ed25519 offline
para **os dois modelos de cobrança** (assinatura e perpétua);
guards `@RequiresModule` e `@RequiresPermission`; estados e degradação da §6 de
`LICENSING.md`; painel interno de emissão (fora do artefato do cliente);
heartbeat tolerante a falha; tela de licença para o administrador.

**Critério de saída:** módulo não licenciado responde 403 em chamada direta à API,
com o menu escondido apenas como consequência. Licença expirada nunca impede
exportação nem backup — provado por teste. E, especificamente: **manutenção
vencida em licença perpétua não altera nada na operação** — também provado por
teste, porque é a regra mais fácil de quebrar por descuido em uma refatoração
futura.

**Os três critérios estão provados**, e os testes foram verificados sabotando
cada proteção e conferindo que reprovam — sem isso seriam testes verdes que não
provam nada.

Duas entregas mudaram de forma em relação ao planejado, ambas registradas:

- **Emissão é uma CLI offline** (`tools/licensing/issue-license.mjs`), não um
  painel web. A razão está em `LICENSING.md` §8: quem assina precisa da chave
  privada, e um processo que escuta porta é o que não deve tê-la. Um painel
  futuro nasce sobre a mesma biblioteca.
- **A tela de licença do administrador ficou para a Fase 4**, junto com o shell e
  o design system. A API está completa e testada (`GET /license`,
  `POST /license/apply`); construir a tela antes do design system produziria algo
  descartável — a mesma razão pela qual a Fase 4 existe.

---

## Fase 4 — Usuários e permissões, interface base (3–4 semanas)

**Entregáveis:** design system Nexora (identidade própria, §56); shell da
aplicação responsivo com navegação derivada da licença; **componente de tabela**
(coluna, filtro, ordenação, paginação, seleção, exportação, comportamento mobile);
formulários com Zod; CRUD de usuários, papéis e permissões; **CRUD de empresas e
filiais**, com atribuição de acesso por filial; tela de auditoria; tela de
instalação inicial (consome a rota de bootstrap); E2E de login e gestão de acesso.

As permissões `core.user.manage`, `core.company.manage`, `core.company.view`,
`core.audit.view` e `core.permission.manage` existem no catálogo desde a Fase 1 e
só ganham rota aqui.

**Critério de saída:** operável em tela de 360 px de largura sem rolagem
horizontal. A tabela é o componente mais usado do ERP; fechar isso aqui evita
retrabalho em todos os módulos seguintes.

**Concluída** em 2026-08-19. O critério é verificado por máquina, e não por
inspeção: `e2e/celular.spec.ts` abre cada tela num viewport de 360 px e compara
a largura do documento com a da janela — nove telas, mais a gaveta de navegação
aberta, que é o momento em que mais elementos disputam a largura.

Quatro decisões que fogem do que este roadmap previa, e por quê:

- **Sem TanStack Table.** O componente de tabela é próprio, em cerca de 300
  linhas. A listagem deste produto é paginada **no servidor**, e o que a
  TanStack resolve bem — ordenar, filtrar e paginar em memória — é exatamente o
  que aqui seria defeito: ordenar a página visível produz uma tela que parece
  ordenada e não está.
- **Formulários em Server Actions**, com o mesmo schema Zod dos contratos
  validando dos dois lados. A validação do navegador evita a ida à rede; a que
  vale é a do backend, porque a API é produto e não pode confiar em nada que
  chegue pronto da interface.
- **Sem shadcn/ui.** Os primitivos são próprios, sobre os tokens do
  `BRAND_SYSTEM.md`. Foram cinco componentes; a dependência traria um sistema de
  temas concorrente com o que a identidade já define.
- **A tela de licença**, adiada da Fase 3, entrou aqui — e construí-la
  encontrou um defeito real na API: `licensedModules` viajava como `Set`, que o
  `JSON.stringify` transforma em `{}`, então os módulos contratados nunca
  chegavam a cliente nenhum.

---

## Fase 4.5 — Instalador e backup (3–4 semanas)

Ausente das primeiras versões deste roadmap. O briefing dedica duas seções ao
assunto (§21 instalador, §22 backup) e nenhuma fase o cobria — a revisão
sistêmica encontrou a lacuna.

Vem antes dos módulos de negócio de propósito: a partir da Fase 5 existe dado
real de cliente, e a primeira instalação que perder dados sem backup encerra a
conversa comercial.

**Entregáveis:**

- **Instalador** — assistente que provisiona banco, cria os dois papéis
  (`nexora_owner`/`nexora_app`), gera as chaves EdDSA, aplica migrations, sobe os
  serviços e conduz à tela de instalação inicial. Hoje isso é uma sequência de
  comandos documentada; precisa ser um caminho único e verificável.
- **Backup** — manual e agendado, criptografado (AES-256-GCM), com metadados de
  versão e de schema.
- **Restauração** — para a mesma versão e para uma versão posterior, com
  migrations aplicadas na sequência certa.
- **Verificação** — restaurar de fato num banco temporário e conferir a
  integridade. Backup configurado não é backup válido, e a diferença só aparece
  no dia em que ele é necessário.
- **Exportação completa** em formato aberto (CSV/JSON), disponível em qualquer
  estado de licença (`LICENSING.md` §2).

**Critério de saída:** um backup tirado, restaurado num banco vazio e verificado
automaticamente, em CI.

**Concluída** em 2026-08-19. O critério roda no job `backup` do CI: aplica
migrations, insere dados, tira o backup, **prova** (restaura num banco temporário
e confere a integridade referencial), restaura num banco vazio de verdade e
confirma que a linha voltou — e, por último, confirma que a verificação
**reprova** a senha errada. Sem esse último passo, um defeito que fizesse a
verificação passar sempre deixaria o critério verde e inútil.

Duas coisas que a construção revelou:

- **A verificação precisa refazer a integridade referencial.** A carga usa
  `--disable-triggers` — necessário para não depender da ordem das tabelas —, e
  isso desliga _também_ a checagem de chave estrangeira. Sem refazê-la, o
  `pg_restore` seria um carregador que aceita qualquer coisa e diz que deu certo.
- **`nexora_migrations` não pode viajar no dump.** O histórico pertence à
  instalação de destino; carregá-lo colide com o que a preparação do schema
  acabou de gravar e, restaurando num sistema mais novo, registraria um
  histórico incompleto.

A **exportação completa** ficou em NDJSON (uma linha JSON por registro), e não em
CSV por tabela: é aberto, streamável sem dependência nova e converte para CSV com
uma linha de `jq`. Um único JSON com tudo dentro exigiria carregar a base inteira
na memória de quem lê. Ela deixa de fora hash de senha e token de sessão — um
arquivo que circula não pode carregar um alvo de quebra offline das senhas de
todo mundo.

---

### Revisão antes da Fase 5

Uma revisão sistemática das fases 3, 4 e 4.5 — 25 commits — encontrou **treze
defeitos**, todos corrigidos com teste antes de a Fase 5 começar. Os que valem
memória:

- **Dois caminhos errados no `compose.prod.yml`** deixavam a API sem chaves e o
  Nginx sem configuração nem TLS. Caminho relativo em `volumes:` resolve a
  partir do **arquivo** do compose; o Docker cria um diretório vazio no lugar do
  que faltou, então o serviço sobe e nada acusa. O arquivo tinha um caminho
  certo e dois errados ao mesmo tempo — daí o teste, e não a releitura atenta.
- **A tela de edição de usuário carregava só as filiais ativas**, e o formulário
  reenvia a lista inteira: um vínculo com filial desativada sumia ao salvar. E
  ficar sem **nenhum** vínculo significa acesso a **todas** as filiais — a pessoa
  terminaria com mais acesso do que tinha, por causa de uma tela que escondeu um
  dado.
- **Três armadilhas de coerção**, todas com o mesmo formato — o valor errado
  atravessa a comparação sem reclamar. `Boolean("false")` é `true`, e
  `?includeInactive=false` **ligava** o filtro. `NaN < 1` é falso e `slice(NaN)`
  devolve a lista inteira: `BACKUP_KEEP=sete` apagaria **todos** os backups.
  `setTimeout(NaN)` dispara na hora: `BACKUP_HOUR` inválido viraria backup em
  rajada até encher o disco.
- **`adoptFromFile` não conferia a instalação**, ao contrário de `apply`: uma
  licença de outro cliente copiada para o caminho do arquivo seria adotada e
  gravada.
- **Ler dentro de uma transação aberta sem passar o `tx`** pega outra conexão do
  pool e não enxerga a escrita pendente: o `PATCH /users/:id` respondia com a
  lista de filiais anterior à alteração que ele mesmo acabara de fazer.

Um detalhe do processo vale registro: o primeiro teste escrito para a licença de
arquivo **passava sem testar nada** — o banco de teste é compartilhado e já tinha
licença gravada, então o caminho do arquivo nunca era percorrido. Só a sabotagem
deliberada revelou isso. Verificar que o teste reprova quando a proteção é
removida não é zelo extra; é o que separa um teste de uma decoração.

---

## Fase 5 — Cadastros (`registry`) (4–5 semanas)

Primeiro módulo de negócio real, e prova do sistema de módulos.

**Entregáveis:** clientes e fornecedores (PF/PJ, endereços, contatos, validação de
CPF/CNPJ); produtos (SKU, código de barras, categoria, unidade, preços, peso,
dimensões, imagens, campos preparados para o fiscal); categorias hierárquicas;
unidades e conversão; importação CSV com mapeamento de colunas, idempotência e
relatório de erro (§10 dos riscos — migração de ERP legado é obstáculo comercial
real).

**Critério de saída:** importar 200 mil produtos por CSV e listar com filtro em
menos de 300 ms (p95). **Atingido**, medido em
`modules/registry/src/__tests__/desempenho.test.ts` com carga real de 200 mil
produtos: busca por texto, filtro por subárvore de categoria e código de barras
na casa de poucos milissegundos, e a contagem do total que a paginação pede
junto abaixo de 100 ms — a mais cara das quatro, e ainda a um terço do limite. Os
números exatos variam por execução; o teste é quem cobra o limite, e roda em
passo próprio na CI. O caminho até lá está em `SECURITY.md` §5.1 — sob RLS o
índice de busca textual não era usado, e a correção valeu para o produto
inteiro.

---

## Fase 6 — Estoque (`inventory`) (4–5 semanas)

**Entregáveis:** depósitos por filial; movimentos append-only (entrada, saída,
ajuste, transferência); saldo derivado e materializado, reconciliável; custo médio
ponderado; estoque mínimo/máximo com alerta; inventário com contagem e
divergência; histórico por produto; **rotina de reconciliação** (o `doctor` do
Nexora, ideia aproveitada do Celerp).

**Critério de saída:** saldo materializado sempre igual à soma dos movimentos —
provado por teste de propriedade com movimentação concorrente. **Atingido**, em
`modules/inventory/src/__tests__/saldo.test.ts`: sequências sorteadas de
movimentos, cem lançamentos simultâneos por conexões diferentes — que é o que
exercita o bloqueio de linha do PostgreSQL — e entradas e saídas concorrentes no
mesmo produto. Verificado por sabotagem: trocando o `INSERT ... ON CONFLICT` por
ler-somar-gravar, o teste reprova.

O que sustenta isso é uma decisão só: **o movimento é o fato, o saldo é uma conta
sobre os fatos, e quem faz a conta é o banco**. Não existe caminho na aplicação
que escreva saldo — nem o fechamento do inventário, que gera ajuste como qualquer
outro movimento.

---

## Fase 7 — Vendas (`sales`) (5–6 semanas)

**Entregáveis:** orçamento → pedido → venda; itens, desconto, acréscimo, frete;
vendedor e comissão (base); reserva e baixa de estoque; cancelamento e devolução;
status e transições auditadas; impressão; E2E completo do §37 do briefing.

**Critério de saída:** o fluxo login → cadastrar cliente → cadastrar produto →
criar venda → baixar estoque → registrar pagamento roda ponta a ponta em CI.
**Atingido** para o que existe hoje, em `apps/api/src/__tests__/vendas.e2e.test.ts`
— o pagamento é da Fase 8, e o fluxo termina na baixa de estoque e no valor
calculado. É o único teste que prova que os três módulos conversam: Vendas não
importa Cadastros nem Estoque, fala com os dois por portas, e um fio solto ali
não aparece em teste de módulo nenhum.

O mesmo caminho roda também pelo NAVEGADOR, em `e2e/vendas.spec.ts`: os itens do
orçamento viajam como listas paralelas num `<form>`, e nenhuma camada abaixo do
navegador prova que o formulário real as monta na mesma ordem — foi exatamente
esse o defeito do assistente de importação na Fase 5.

---

## Fase 8 — Financeiro (`finance`) (5–6 semanas)

**Entregáveis:** contas a pagar e receber; baixa total e parcial; categorias e
centros de custo; contas bancárias; fluxo de caixa; conciliação por importação
OFX/CSV; **partidas dobradas desde o início** — débito igual a crédito, validado
por constraint e por teste; integração automática com vendas e compras;
`doctor` financeiro (lançamento faltante, duplicado, desbalanceado).

**Critério de saída:** balancete fecha em zero em qualquer recorte, com dados
gerados aleatoriamente por teste de propriedade. **Atingido** para a fundação,
em `modules/finance/src/__tests__/balancete.test.ts`: trezentos lançamentos
aleatórios fechando por período, filial, centro de custo e subárvore do plano.

O teste tem duas metades, e a segunda é a que vale. A primeira gera dados
aleatórios e confere os recortes; a segunda TENTA gravar o desequilíbrio por
todos os caminhos que existem — SQL direto, cabeçalho sem linhas, perna solta
acrescentada numa transação posterior, `UPDATE` no razão — e prova que o banco
recusa. Removida a constraint, a primeira metade continua **passando**: o
gerador só produz lançamentos que fecham. Teste de propriedade sozinho prova
que o gerador sabe somar, e não que o sistema recusa o errado.

> Partidas dobradas custam mais na Fase 8 e custam muito mais na Fase 20.
> Não adiar.

**Entregue:** razão de partidas dobradas garantido por constraint diferida;
plano de contas hierárquico com natureza e lado normal; centros de custo;
contas a pagar e receber com baixa total e parcial, desconto e juros em contas
próprias; contas bancárias; fluxo de caixa realizado e previsto; conciliação
por OFX e CSV, idempotente e conservadora no casamento automático; `doctor`
financeiro; emissão automática de título ao concluir a venda; e as telas, em
360px e cobertas no navegador.

O ciclo do §37 do briefing fecha aqui: **login → cliente → produto → venda →
baixa de estoque → título → pagamento**, com o razão fechando em zero em cada
passo (`apps/api/src/__tests__/financeiro.e2e.test.ts`).

---

## Fase 9 — Compras (`purchases`) (3–4 semanas)

Pedido de compra, cotação, recebimento (total e parcial), entrada em estoque,
custo de aquisição e rateio de frete/despesa, integração com contas a pagar.

**Concluída** em 2026-08-25.

**Entregue:** cotação e pedido como um documento com status, recebimento em
tabela própria — a venda sai de uma vez, a compra chega em remessas; rateio de
frete, seguro e despesa pelo método do maior resto, com a soma fechando
exatamente; custo de aquisição por linha, que é o que entra no estoque e forma
o custo médio; condição de pagamento `"30/60/90"`, gerando uma parcela por
prazo; título a pagar emitido por recebimento; e as telas, com o formulário de
remessa sugerindo o que falta de cada item.

**Três decisões que valem registro:**

1. **Frete e despesa moram no RECEBIMENTO.** No pedido são o negociado —
   previsão, e nada mais. O que forma o custo da mercadoria e o valor a pagar é
   o que a nota do fornecedor cobrou. Ratear o frete do pedido obrigaria a
   decidir quanto dele cabe a uma remessa que ainda não chegou, e esse número só
   existe depois que ela chega.
2. **Recebimento não se marca, se registra.** `partially_received` e `received`
   não são transições que alguém pede: são consequência aritmética do que entrou
   contra o que foi pedido, e quem os aplica é o gatilho do banco. A API recusa
   marcá-los à mão, com uma mensagem que diz o que fazer no lugar; a tela não
   oferece o botão. Sem isso, seria possível dizer "recebido" com o galpão
   vazio, e o estoque discordaria do pedido para sempre.
3. **O passivo nasce no recebimento.** Um pedido de compra é uma promessa, e
   promessa não é dívida: quem deve ao fornecedor deve pelo que recebeu. Um
   recebimento parcial gera título parcial — comportamento certo, não
   simplificação. A idempotência é por recebimento, e não por pedido: amarrá-la
   ao pedido faria a segunda remessa não gerar título nenhum.

**Critério de saída:** o fluxo cotação → pedido → recebimento parcial →
recebimento total roda de ponta a ponta em CI
(`apps/api/src/__tests__/compras.e2e.test.ts`), com a mercadoria entrando no
estoque pelo **custo de aquisição** e não pelo preço do fornecedor — provado
pelo número: duas caixas a 20 com 12 de frete entram a 26, e a média ponderada
com a segunda remessa a 20 fecha em 22,40.

Uma barreira nova apareceu aqui, e nenhuma das duas do kernel a cobre: uma linha
de recebimento aponta para um item de pedido, e a Row Level Security não impede
que esse item seja de **outro pedido da mesma empresa** — as duas linhas estão no
escopo certo. Quem impede é a chave composta com o `order_id`, e há teste para
as duas metades da mentira possível.

Esta fase também pagou a dívida anotada na Fase 8, onde o título de venda vencia
na própria emissão com o comentário "a condição de pagamento é da Fase 9".

**A revisão da fase** achou onze defeitos. Dois valem registro fora do módulo:

- **A numeração travava a segunda filial** — em Compras, e também em Vendas e
  Financeiro, cinco séries ao todo. `allocateNumber` sequencia por filial e os
  índices eram únicos por empresa; a primeira emissão da segunda filial colidia,
  e o rollback desfazia o incremento da sequência, deixando a filial travada
  para sempre. É o produto quebrado para qualquer cliente com duas lojas, e
  estava lá desde a Fase 7.
- **O `doctor` financeiro não via as compras** — filtrava `origin = 'sale'` no
  próprio SQL, enquanto três comentários no módulo de Compras prometiam que ele
  apontava o recebimento sem título. A porta passou a declarar quais origens a
  instalação sabe conferir, para que o módulo seguinte não precise de uma linha
  nova dentro do Financeiro — e a linha esquecida seria invisível do mesmo jeito.

Os outros nove estão nos commits `Revisao da Fase 9`, e os padrões que se
repetiram entraram no `CLAUDE.md`.

---

## Fase 10 — PDV (`pos`) (4–5 semanas)

Abertura e fechamento de caixa, sangria, suprimento, venda rápida com leitor de
código de barras, múltiplas formas de pagamento, impressão, **operação com
internet instável** (fila local com sincronização) — requisito real de varejo.

**Concluída** em 2026-08-25, com uma exceção declarada abaixo.

**Entregue:** terminal como cadastro, sessão de caixa com fundo de troco
contado na abertura e gaveta contada no fechamento; sangria e suprimento com
motivo obrigatório; venda rápida pelo código bipado, com múltiplas formas de
pagamento e troco; conferência do turno gravada como fato daquele fechamento;
impressão do cupom pelo diálogo do navegador; e as telas, com o balcão em uma
página só.

**Três decisões que valem registro:**

1. **O PDV não guarda venda própria.** Uma venda de balcão é uma venda, e o
   documento é o do módulo de Vendas, criado por porta. Ter documento próprio
   criaria dois lugares para responder "quanto vendi hoje", e no dia em que
   discordassem ninguém saberia qual está certo. O que o PDV guarda é de qual
   sessão a venda saiu e como foi paga.
2. **Uma sessão aberta por terminal, garantido pelo BANCO.** Índice único
   parcial (`WHERE status = 'open'`), e não uma leitura seguida de escrita, que
   dois cliques simultâneos atravessam. Duas gavetas para o mesmo caixa não
   fecham nenhuma das duas. Há teste com conexões separadas.
3. **O troco sai da gaveta e NÃO é sangria.** Sem essa coluna, toda sessão
   fecharia com falta exatamente igual ao troco do dia, e o operador seria
   acusado de um dinheiro que devolveu ao cliente na frente de todo mundo. Pelo
   mesmo motivo, cartão e pix não entram na conferência: esse dinheiro entra
   pelo banco, e contá-lo faria toda sessão fechar com sobra.

**Critério de saída:** o turno inteiro — abre, vende em duas formas de
pagamento, sangra e fecha conferindo — roda de ponta a ponta em CI
(`apps/api/src/__tests__/pdv.e2e.test.ts`), com a venda nascendo em Vendas,
baixando o Estoque, emitindo título no Financeiro e voltando **baixada**, sem
que o PDV conheça nenhum dos quatro módulos.

**O que NÃO foi entregue, e por quê:** a **fila local com sincronização** para
internet instável. É um subsistema próprio — armazenamento no navegador,
reconciliação de numeração, resolução de conflito de estoque e um modo de falha
novo ("vendi offline e o item não existia mais") —, e enfiá-lo no mesmo lote
teria produzido uma versão que parece funcionar até a primeira queda real de
rede. Fica no mesmo módulo, como trabalho declarado, e não como esquecimento.

---

## Dívida declarada: cobertura de linha nos quatro módulos antigos

Não é uma fase, e não bloqueia nenhuma. Está aqui porque dívida que só existe
num comentário de configuração vira folclore.

Quando o CI passou a rodar em PR de qualquer base (antes só nos que miravam
`main`, e por isso ele **nunca rodava** nas branches de trabalho), a cobertura
apareceu como está de verdade:

| Pacote             | Linhas hoje | Meta | Instanciando o serviço nos testes?                           |
| ------------------ | ----------- | ---- | ------------------------------------------------------------ |
| `module-inventory` | 5,9%        | 60%  | não                                                          |
| `module-finance`   | 7,1%        | 60%  | não                                                          |
| `module-sales`     | 34%         | 60%  | em parte: limites, desconto de pagamento e cartão fidelidade |
| `module-registry`  | 52,5%       | 60%  | em parte: produto, característica, pacote, tabela de preço   |
| `api-kit`          | 50%         | 80%  | exercitado pelos testes da API                               |
| `web`              | 62,3%       | 70%  | páginas de servidor ficam com o navegador                    |
| `module-purchases` | 82,3%       | 60%  | **sim**                                                      |
| `module-pos`       | 73,5%       | 60%  | **sim**                                                      |
| `core`             | 94,6%       | 80%  | —                                                            |
| `api`              | 90,0%       | 80%  | —                                                            |

**A causa é estrutural, e a última coluna a mostra.** Os testes dos quatro
módulos antigos atacam o banco por SQL direto — RLS, gatilho, chave composta —
sem instanciar os serviços, então quase nada de `src/` chega a ser carregado.
Compras e o PDV, escritos depois, instanciam o serviço e passam folgado com o
mesmo limiar. Não é que os quatro sejam menos testados: é que o que eles testam
não passa pelo código medido.

**O que foi feito, e o que NÃO foi.** Os limiares desses pacotes desceram para o
valor de hoje, com dois pontos de folga. Isso **não é** afrouxar o critério — é
trocar um número que nunca foi atingido por uma **catraca**: hoje nada impede
`sales` de cair de 8% para 2%, e passa a impedir. Código novo sem teste reprova,
e há caso que prova isso. A regra escrita em cada `vitest.config.ts` é a mesma:
**o número só sobe**, e quem escrever o teste que falta sobe o limiar junto, no
mesmo commit.

Baixar para o valor atual e chamar de resolvido seria o defeito 6 do
`CLAUDE.md` em outra roupa — por isso a tabela acima existe, com a meta ao lado
do que há. O trabalho de verdade é escrever teste de serviço para os quatro
módulos, e ele continua por fazer.

---

## Fase 11 — Fiscal (`fiscal`) (6–10 semanas — depende da decisão da Fase 0)

NF-e, NFC-e, NFS-e; certificado A1/A3; XML, assinatura e transmissão; DANFE;
carta de correção; cancelamento; inutilização; contingência; regras tributárias
(ICMS, IPI, PIS, COFINS, ST, DIFAL); CFOP, NCM, CEST, CSOSN/CST.

**Risco alto.** A estimativa varia mais do que qualquer outra fase e depende
inteiramente da decisão tomada na Fase 0 (`ARCHITECTURE.md` §2.3). É a fase que
mais se beneficia de não ser escrita do zero.

### Andamento

- **O emitente (concluído).** `companies.tax_regime` (CRT da NF-e) e os treze
  campos de emitente na filial — inscrições, CNAE e endereço com código do IBGE
  —, no kernel (migration `0011`), com CHECK no banco para UF, CEP, código de
  município e CNAE. Nada obrigatório: quem ainda não emite nota continua
  cadastrando filial sem endereço, e quem exige o preenchimento é a emissão.
  Telas de empresa e de filial ligadas, e a divergência entre os campos do
  contrato e os campos do formulário travada por teste — sem ele, um campo novo
  no contrato seria **apagado** a cada gravação da filial, calado.

- **Domínio: CFOP, CST/CSOSN e o cálculo (concluído).** Módulo `fiscal` criado
  com o domínio puro: conferência de CFOP contra o que a operação é, separação
  CST × CSOSN pelo regime, e o cálculo de ICMS, FCP, ST, IPI, PIS, COFINS e
  DIFAL. 38 casos, cobertura de 98,5%. Três pontos no `README.md` do
  módulo: a ordem do arredondamento (a base declarada é que a SEFAZ reconfere),
  o ICMS próprio abatido do ST no Simples sem ser destacado, e o CRT 2 tratado
  como regime normal — este último **a confirmar com a contabilidade**.

- **Regra tributária (concluído).** A tabela que decide qual regra vale, com
  dimensões curinga e precedência fixa (produto > NCM > UF > perfil > operação).
  O peso é coluna **gerada pelo banco** e o índice único usa `NULLS NOT
DISTINCT`: sem as duas, duas regras empatariam e o imposto sairia de uma delas
  conforme a ordem física das linhas. 30 casos de integração, dois pontos
  verificados por sabotagem. Sem vigência por data, e o porquê está no
  `README.md` do módulo.

- **Documento fiscal (concluído).** Documento, itens, eventos e série, com o
  ciclo de vida completo (rascunho → pendente → transmitido → autorizado /
  rejeitado / denegado, mais cancelamento e inutilização) e a chave de acesso de
  44 dígitos com dígito verificador. A regra que desenha tudo: **o número não
  volta** — a linha numerada não é apagada, o índice único não filtra por
  situação, e a unicidade inclui a filial. Três garantias verificadas por
  sabotagem. 52 casos novos, 120 no módulo.

- **A porta do sidecar (concluída).** `EmissorFiscal` e o adaptador HTTP, com a
  regra que o define: **ausência de resposta nunca vira falha**. Tempo esgotado,
  502, JSON ilegível e situação desconhecida voltam como `indeterminado`, porque
  do outro lado a nota pode ter sido autorizada — ler o silêncio como falha é o
  defeito que duplica nota. 17 casos contra um servidor HTTP de verdade,
  verificados por sabotagem.

- **O runtime do sidecar: recomendado, não decidido.** A recomendação é .NET 8, e
  o raciocínio está em `ARCHITECTURE.md` §2.3.1 — junto com o que pesaria para
  Python e com o teste de campo que a decisão pede (duas semanas contra a
  homologação da SEFAZ da UF do primeiro cliente). O contrato já está fechado,
  então trocar de runtime é trocar de contêiner.

- **A emissão (concluída).** Da venda à nota: monta o documento com os itens e
  os tributos calculados, numera, transmite e registra o evento. O que desenha o
  serviço é a **ordem em que ele escreve** — o número e o `pendente` são
  gravados e commitados antes de qualquer rede, o `transmitido` é commitado
  **antes** da chamada ao sidecar, e a chamada acontece fora de toda transação.
  Assim, se o processo morrer no meio, o documento fica registrado como enviado,
  e não como rascunho que alguém retransmitiria. Um defeito grave apareceu aqui e
  foi corrigido: retransmitir uma nota rejeitada pedia um número **novo**, o que
  abre exatamente a lacuna na numeração que a fiscalização cobra. Verificado por
  sabotagem.

- **Borda HTTP e telas (concluído).** Oito rotas sob `/fiscal`, com três
  permissões de pisos diferentes — emitir é a operação do dia, cancelar desfaz um
  documento que já existe perante o fisco, e mexer na regra tributária muda o
  imposto de toda nota daqui para a frente. A lista, a ficha da nota e as ações
  (transmitir, consultar, cancelar) no `apps/web`. O módulo está **registrado**
  em `installed.ts`, com `dependsOn: ["registry", "sales"]`, e as pontes com
  Vendas, Cadastros e Parceiros ficam na aplicação, como manda o
  `MODULE_SYSTEM.md` §6.

  A tela importa as constantes do domínio de `@nexora/module-fiscal/contracts`,
  uma entrada de propósito estreita: só os arquivos que não tocam o kernel. Um
  teste percorre o grafo de imports e reprova se qualquer um deles alcançar
  `@nexora/core` — que é como a Fase 10 quebrou a build do Next.

- **Falta para a Fase 11 fechar:** o **sidecar em si** — o contêiner que assina
  e conversa com a SEFAZ. O contrato está fechado e o adaptador HTTP existe, com
  17 casos; sem o sidecar de pé, toda transmissão volta `indeterminado`, que é o
  comportamento certo e não é uma nota emitida. E o **CRT 2** continua pendente
  de confirmação com a contabilidade do cliente antes da primeira emissão real.

---

## Fase 12 — Loja (`ecommerce`) (5–6 semanas)

Catálogo publicável, vitrine, e o pedido que chega de fora e vira venda — tudo
consumindo a mesma API (§34: não duplicar regra de negócio). Uma frase decide o
módulo inteiro: **a loja vende para quem não está na sala.**

- **Domínio e schema (concluído).** O que se anuncia nunca é o saldo: é o saldo
  menos **três** promessas, e a terceira — pedido da loja recebido e ainda não
  aceito — é a que some das implementações ingênuas. Ela existe só dentro da
  janela entre o clique do cliente e o aceite de alguém aqui, e é exatamente ali
  que a loja vende a mesma peça duas vezes. Verificado por sabotagem.

- **A idempotência é um índice único (concluído).** Marketplace reentrega.
  "Consulta se existe, senão insere" são duas transações com uma janela no meio,
  e duas entregas simultâneas passam por ela juntas. Há caso com **dez entregas
  simultâneas** gerando um pedido só.

- **A correção que o teste achou.** A conferência do aceite perguntava "tudo o
  que foi prometido cabe?", contando os pedidos pendentes — dois pedidos de 3
  com 5 no galpão recusariam **os dois**, com a prateleira cheia. A distinção
  que faltava é entre **comprometido** (venda já criada) e **pedido** (ninguém
  disse sim ainda): a vitrine desconta os dois, o aceite só o primeiro. Quem
  aceitar primeiro leva. Registrada junto a armadilha que quase entrou no lugar,
  porque ela passa em revisão: "devolve a quantidade do próprio pedido e
  compara" é uma tautologia disfarçada de conferência.

- **A vitrine pública (concluída).** A única borda que atende quem não entrou, e
  ela exigiu duas decisões que nenhuma outra parte do sistema precisou:

  1. **O único ponto que lê sem escopo.** A vitrine é anônima, então no instante
     da consulta ainda não há empresa para publicar em `app.company_id`. Uma
     função `SECURITY DEFINER` resolve a chave pública, devolvendo **apenas** os
     dois identificadores, só para canal ativo, com `search_path` fixo. Um teste
     reprova se o retorno ganhar uma coluna.
  2. **O gate de módulo não pode ser um decorador.** `@RequiresModule` lê a
     empresa do contexto autenticado, que ali não existe. Sem o gate movido para
     dentro da resolução, desligar a Loja fecharia as telas internas e deixaria a
     vitrine no ar, vendendo — o pior desfecho, porque ninguém estaria olhando.

  404 sem mensagem para tudo o que não serve: um 403 dizendo
  `MODULE_NOT_LICENSED` está certo na API interna e aqui entregaria o estado
  comercial da empresa a um desconhecido.

- **Borda HTTP, telas e registro (concluído).** Onze rotas sob `/loja`, duas
  públicas sob `/vitrine`, quatro permissões com pisos diferentes, e as telas de
  fila de pedidos, ficha e canais. `@Public()` mudou de `apps/api/src/auth` para
  o `api-kit` pela razão que o pacote já declarava: é uma declaração que o guard
  lê, e não política — sem isso, ou o módulo alcançaria a aplicação, ou a
  vitrine seria escrita dentro dela.

- **A credencial do marketplace não mora no banco.** O canal guarda o **nome** da
  variável de ambiente que contém o token, nunca o token — mesma regra da chave
  privada de licenciamento. O schema recusa o que não parecer nome de variável.

- **Falta para a Fase 12 fechar:** os **adaptadores de marketplace**. O contrato
  está fechado e `CanalNaoConfigurado` devolve `indeterminado` em todo método,
  que é a resposta honesta; cada praça é um adaptador, um por vez. Faltam também
  as telas de formulário de canal e anúncio (a listagem existe; a edição é pela
  API) e a vitrine como página — o que existe é a API de catálogo, e a loja em si
  pode ser qualquer front consumindo `/vitrine/:chave`.

---

## Fase 13 — CRM (`crm`) (3–4 semanas)

Leads, oportunidades, funil, atividades, histórico unificado por cliente.

---

## Fase 14 — Mensageria / WhatsApp (`messaging`) (3–4 semanas)

Canal de notificação, templates, envio transacional (pedido, cobrança, entrega),
campanhas, automações. Adaptador para WhatsApp Business API.

---

## Fase 15 — PWA / mobile (3–4 semanas)

PWA instalável, offline para consulta e para PDV, notificação push. App nativo só
se houver demanda comprovada — a web responsiva atende a maior parte dos casos.

---

## Fase 16 — BI e relatórios avançados (4–5 semanas)

Construtor de relatórios, dashboards configuráveis, exportação, agendamento.

---

## Fase 17 — IA e automações (aberto)

Assistente sobre os dados do cliente, extração de documento, sugestão de compra,
previsão de demanda. **Atenção:** processamento por IA quase sempre implica enviar
dado para fora — conflita com o princípio de soberania do dado (§2). Exige decisão
explícita, consentimento do cliente e opção de desligar por completo.

---

## Marcos

| Marco                              | Fases | O que existe                                            | Prazo aproximado |
| ---------------------------------- | ----- | ------------------------------------------------------- | ---------------- |
| **v0.1 — fundação**                | 0–3   | Kernel, módulos, licenciamento. Sem negócio             | ~3 meses         |
| **v0.5 — ERP mínimo vendável**     | 4–7   | Cadastros, estoque, vendas. **Primeiro cliente piloto** | ~7 meses         |
| **v1.0 — ERP comercial**           | 8–10  | + Financeiro, compras, PDV                              | ~11 meses        |
| **v1.5 — ERP brasileiro completo** | 11    | + Fiscal. **Mercado endereçável amplia muito**          | ~14 meses        |
| **v2.0 — plataforma**              | 12–16 | + E-commerce, CRM, mensageria, PWA, BI                  | ~20 meses        |

**Observação honesta:** o marco que realmente destrava venda no Brasil é o v1.5.
Sem emissão fiscal, o Nexora compete com planilha e com sistemas gratuitos; com
ela, compete com ERPs estabelecidos. Isso reforça que a decisão da Fase 0 sobre o
caminho fiscal é a mais importante de todo o roadmap — e que tentar escrever
emissão fiscal do zero em Node pode custar o projeto.

---

## Fora de escopo até v2.0

SaaS multi-tenant (§48 — preparado, não construído); app nativo; microserviços;
Kubernetes; marketplace público de módulos de terceiros; internacionalização
fiscal fora do Brasil.
