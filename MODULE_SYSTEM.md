# MODULE_SYSTEM.md

Sistema de módulos do NEXORA ERP.

- **Status:** aprovado — base para a Fase 2
- **Versão:** 0.1

---

## 1. Objetivo

Um módulo é a unidade de:

- **domínio** — um conjunto coeso de regras de negócio;
- **empacotamento** — código, schema, migrations, testes e telas juntos;
- **licenciamento** — a menor coisa que se vende separadamente;
- **evolução** — versionado e atualizado com o produto.

Requisitos que o sistema precisa satisfazer (§6 do briefing): um módulo deve
poder ser instalado, ativado, desativado, atualizado, licenciado, versionado e
identificado pelo sistema — e novos módulos devem entrar **sem alteração profunda
no kernel**.

---

## 2. Anatomia

```
modules/sales/
├── module.manifest.ts        identidade, dependências, permissões, slots
├── package.json              @nexora/module-sales
├── src/
│   ├── sales.module.ts       @Module do NestJS — ponto de entrada
│   ├── domain/               entidades, regras, invariantes (sem framework)
│   ├── application/          casos de uso, portas requeridas
│   ├── infrastructure/       repositórios, adaptadores
│   ├── api/                  controllers, DTOs
│   ├── events/               eventos publicados e assinados
│   ├── schema/               tabelas Drizzle deste módulo
│   ├── migrations/           migrations deste módulo
│   └── permissions.ts        permissões declaradas
├── web/                      telas Next.js deste módulo
└── tests/
```

Regra: **tudo que é do módulo mora no módulo.** Nenhuma tabela de vendas em
`database/migrations/`; nenhuma permissão de vendas no kernel.

### 2.1 O que o módulo importa — e o que o primeiro cobrou

O módulo traz os próprios controllers, e todo controller precisa dos mesmos
decoradores: permissão, módulo exigido, isenção de licença, contexto da
requisição, validação de entrada, token do banco. Eles moravam dentro de
`apps/api/src`, **onde nenhum módulo alcança** — a regra 1 da §6 proíbe.

A saída fácil seria escrever os controllers do módulo dentro da aplicação. E,
cedendo uma vez, cederiam todos: o monólito modular para de ser modular
exatamente assim. A saída certa foi extrair **`@nexora/api-kit`**.

| Pacote              | O que é                                                       | Quem depende |
| ------------------- | ------------------------------------------------------------- | ------------ |
| `@nexora/core`      | domínio, persistência, licenciamento — **sem framework HTTP** | todos        |
| `@nexora/contracts` | formato do que cruza a fronteira HTTP do kernel               | API, web     |
| `@nexora/api-kit`   | os decoradores NestJS que toda rota usa                       | API, módulos |

`@nexora/core` não podia hospedar isso: o kernel de domínio não depende de
framework HTTP, e há teste de arquitetura que reprova se depender. E o
`api-kit` guarda apenas **declarações** — `AuthGuard`, `LicenseGuard` e o
`DatabaseModule` continuam na aplicação, porque quem os configura é a
instalação.

A fronteira virou teste: `nenhum modulo de negocio importa de dentro da
aplicacao`, em `architecture.test.ts`.

### 2.1.1 A regra que a Fase 7 cobrou: porta não se chama de dentro de transação

Uma porta abre a **própria** transação — é o adaptador que decide como buscar o
dado, e ele precisa do escopo da empresa publicado na sessão do PostgreSQL.
Chamá-la de dentro de uma transação já aberta pega uma **segunda** conexão do
pool enquanto a primeira ainda está na mão.

Com `max` conexões e requisições simultâneas suficientes, todas seguram uma e
esperam a próxima que nunca vem. Não é lentidão: é a API inteira parada, sem
erro, sem log, sem voltar — porque `pool.connect()` espera para sempre.

Duas consequências, e as duas valem para qualquer módulo:

1. **Toda chamada de porta acontece fora da transação** — antes, para validar; ou
   depois, para completar a resposta. Se o dado da porta precisa entrar na
   escrita, busca-se antes e passa-se o valor para dentro.
2. **`createPool` fixa `connectionTimeoutMillis`.** Ele não conserta o erro; faz
   o erro aparecer. Sem ele o defeito é mudo, e mudo é o que impede de achar.

### 2.1.2 A regra que a Fase 10 cobrou: a ordem dos efeitos que não voltam atrás

Até a Fase 9, uma porta buscava dado ou registrava um efeito reversível. O PDV
trouxe o caso em que ela **cria o documento de outro módulo**: a venda de balcão
é uma venda, e quem a cria é o módulo de Vendas — o PDV não guarda venda
própria, porque ter documento próprio criaria dois lugares para responder
"quanto vendi hoje".

Aí o problema deixa de ser onde a transação abre e passa a ser **em que ordem os
efeitos acontecem**. Nenhuma transação cobre os três lados, e alguns deles não
voltam atrás: a mercadoria já saiu com o cliente.

A regra que saiu daí:

1. **Toda conferência acontece antes de o primeiro efeito existir.** Sessão
   aberta, terminal com depósito, produto com preço, quantidade que cabe na
   unidade — tudo antes de a venda ser criada. O Estoque também recusaria uma
   fração inválida, mas aí o documento já existiria e o balcão ficaria com uma
   venda sem baixa.
2. **O efeito que pode ser recusado vem primeiro; o irreversível, depois.** A
   venda antes dos pagamentos: dinheiro na gaveta sem venda registrada é uma
   sobra que ninguém explica, e venda sem pagamento é uma pendência **visível**,
   que a conferência do turno aponta. Entre as duas, só a segunda é aceitável.
   E, desde o desconto de pagamento, nem essa pendência nasce por pagamento
   curto: o total depende do teto de cada produto, que só Vendas conhece, e o
   PDV pede a Vendas uma **simulação** (`simularBalcao`, sem gravar) e confere
   o pagamento contra ela antes de criar a venda. A conferência depois da venda
   continua, como defesa.
3. **O elo opcional falha sem derrubar o resto, e falha VISÍVEL.** A baixa do
   título é a última coisa, num `catch` que registra e segue: o `doctor`
   financeiro acha o título em aberto de uma venda paga. Recusar a venda porque
   a contabilidade não está configurada seria o módulo errado dando a palavra
   final.

### 2.2 Telas: ainda na aplicação

As rotas do App Router precisam existir sob `apps/web/src/app`, e as telas do
módulo usam o `ui/` e o `lib/` da aplicação web. Extrair um pacote de interface
para um único consumidor seria generalidade especulativa; o momento certo é
quando o **segundo** módulo precisar dele, e aí o custo se paga.

O que já está separado é o que importa para não repetir regra: os schemas Zod de
validação vêm do módulo, por um ponto de entrada **sem framework**
(`@nexora/module-registry/contracts`). O barril principal exporta o `@Module` do
NestJS — importá-lo do lado do navegador arrastaria megabytes de framework de
servidor para o bundle de uma tela que só precisa de um schema.

**E um `/contracts` só é seguro para o navegador se alguém garantir que ele é.**
A Fase 10 tentou usá-lo e o build do Next quebrou: `pos/domain/caixa.ts` importa
`@nexora/core` para a aritmética decimal, e o **barril do kernel** reexporta
`identity/password.js`, que carrega o binário nativo do argon2. O erro que o Next
dá não fala de argon2 nenhum. Vale para qualquer módulo cujo domínio faça contas
com dinheiro — Compras quebraria igual, e só não quebrou porque nenhuma tela
tentou.

A Fase 11 resolveu o caso concreto sem esperar o conserto do kernel:
`modules/fiscal/src/contracts.ts` reexporta **apenas** os arquivos de domínio que
não tocam o kernel — `tributos.ts`, o único que importa a aritmética decimal,
fica de fora de propósito, porque a tela não calcula imposto, ela mostra o que
foi calculado.

O que faz essa fronteira valer é o teste, e não a intenção: `contracts.test.ts`
**percorre o grafo de imports** a partir de `contracts.ts` e afirma que o único
pacote externo alcançado é `@nexora/contracts`. Conferir só o arquivo de entrada
não bastaria — a Fase 10 quebrou por um import a dois saltos de distância, dentro
de um arquivo de domínio que já estava exportado.

Um módulo cujo domínio inteiro precise do kernel ainda não tem essa saída, e para
ele a regra antiga continua: a tela **repete a lista e cobre a repetição com um
teste** que compara as duas — o teste roda em Node, onde importar o módulo é
inofensivo, e reprova no dia em que divergirem
(`apps/web/src/app/(app)/pdv/pdv.test.tsx`). Repetir sem essa rede é o defeito que
o comentário do domínio existe para evitar.

O conserto de raiz continua sendo no kernel, e não nos módulos: uma entrada sem
`identity/`, ou o domínio importando um caminho estreito.

### 2.3 A rota pública de um módulo, e o gate que um decorador não faz

A Fase 12 trouxe o primeiro módulo com uma borda **anônima**: a vitrine da Loja,
que responde a quem não entrou. Ela cobrou duas coisas do sistema de módulos.

**`@Public()` mudou de `apps/api/src/auth` para o `@nexora/api-kit`.** Pela razão
que o cabeçalho daquele pacote já declarava: é uma **declaração** que o guard lê,
e não política — a política (quem autentica, com que chave, com que nonce)
continua na aplicação. Sem essa mudança havia só dois caminhos, e os dois ruins:
o módulo alcançaria `apps/api/src`, o que a regra 1 da §6 proíbe; ou a vitrine
seria escrita dentro da aplicação — e o monolito modular deixa de ser modular
exatamente assim, uma exceção de cada vez.

**O gate de módulo não pode ser `@RequiresModule` numa rota pública.** O
decorador lê a empresa do contexto **autenticado**, e numa borda anônima a
empresa só passa a existir depois que a requisição a resolve por conta própria —
no caso da Loja, a partir da chave pública do canal. O gate tem de acontecer
dentro dessa resolução.

Não é detalhe de implementação. Sem ele, desligar o módulo fecharia todas as
telas internas e deixaria a **borda pública no ar**, funcionando — o pior
desfecho possível, porque é justamente a parte que ninguém está olhando. A regra
para o próximo módulo com borda anônima:

> Rota pública de módulo confere o módulo **ela mesma**, contra a empresa que ela
> própria resolveu, e responde **404 sem mensagem** quando o módulo não está
> ativo. Nunca 403 com código: o código diz a um desconhecido que a empresa usa
> este sistema e não pagou por este módulo.

E a resposta de uma borda pública é montada **campo a campo**, nunca espalhando o
objeto do serviço: um `...item` faz toda coluna nova do domínio vazar para a
internet no dia em que alguém a acrescentar, sem revisão e sem aviso.

---

## 3. Manifesto

```ts
export default defineModule({
  id: "sales",
  name: "Vendas",
  version: "1.0.0",

  // Compatibilidade com o núcleo — impede módulo novo em kernel antigo
  engine: "^1.0.0",

  // Dependências obrigatórias: sem elas o módulo não ativa
  dependsOn: ["registry", "inventory"],

  // Opcionais: se presentes, integra; se não, funciona sem
  softDependsOn: ["finance", "fiscal"],

  // Licenciamento
  licensable: true,
  editions: ["professional", "business", "enterprise"],

  // Permissões declaradas por este módulo
  permissions: [
    {
      key: "sales.order.view",
      label: "Visualizar pedidos",
      default: ["viewer", "seller", "manager", "admin"],
    },
    { key: "sales.order.create", label: "Criar pedidos", default: ["seller", "manager", "admin"] },
    {
      key: "sales.order.cancel",
      label: "Cancelar pedidos",
      default: ["manager", "admin"],
      floor: "manager",
    },
    {
      key: "sales.price.discount",
      label: "Conceder desconto",
      default: ["manager", "admin"],
      floor: "seller",
    },
  ],

  // Contribuições para pontos de extensão do núcleo
  slots: {
    nav: [
      {
        group: "Vendas",
        key: "orders",
        href: "/sales/orders",
        label: "Pedidos",
        order: 20,
        permission: "sales.order.view",
      },
    ],
    dashboardWidget: [
      { key: "sales.today", component: "SalesTodayWidget", permission: "sales.order.view" },
    ],
    settingsTab: [{ key: "sales", href: "/settings/sales", permission: "sales.settings.manage" }],
  },

  // Eventos: contrato público do módulo
  publishes: ["sale.confirmed", "sale.cancelled", "sale.returned"],
  subscribes: ["stock.unavailable", "payment.received"],

  // Portas que este módulo exige de outros
  requiresPorts: ["StockAvailabilityPort", "CustomerLookupPort"],

  // Portas que este módulo fornece
  providesPorts: ["SalesOrderLookupPort"],
});
```

O manifesto é **tipado e validado no boot**. Manifesto inválido impede o start —
não é aviso em log.

---

## 4. Slots

O kernel declara os pontos; o módulo preenche; o kernel nunca importa o módulo.

| Slot               | Onde aparece                             | Contribuição                         |
| ------------------ | ---------------------------------------- | ------------------------------------ |
| `nav`              | Barra de menus do topo (ver nota)        | Item, grupo, ordem, ícone, permissão |
| `dashboardWidget`  | Dashboard                                | Componente, tamanho, permissão       |
| `settingsTab`      | Configurações                            | Aba e rota                           |
| `entityAction`     | Ações de um registro                     | Botão, entidade alvo, permissão      |
| `listColumn`       | Coluna extra em listagem de outro módulo | Chave, render, entidade              |
| `importAdapter`    | Importação CSV                           | Nome da fonte, mapeamento            |
| `reportProvider`   | Central de relatórios                    | Relatórios oferecidos                |
| `documentTemplate` | Impressão                                | Modelo de documento                  |
| `onCompanyCreated` | Ciclo de vida                            | Semente inicial do módulo            |
| `onBranchCreated`  | Ciclo de vida                            | Semente por filial                   |

**Nota sobre `nav`.** O menu é uma barra no topo, com uma lista suspensa por
seção, e as seções são as do trabalho da loja (Vendas, Cadastros, Estoque,
Financeiro, Configurações), e não os módulos: o PDV contribui "Frente de caixa"
e também "Caixas e conferências", e esta segunda tela fica em Financeiro. A
tabela que decide isso é `apps/web/src/shell/secoes.ts`, só de apresentação —
o que aparece continua vindo filtrado do servidor. Tela que a tabela ainda não
conhece **aparece** mesmo assim, numa seção com o nome do `group` do manifesto
(ou dentro da seção que já tem esse nome); esconder uma tela por ela ser nova
faria o módulo recém-ligado sumir do menu. A frente de caixa (`/pdv`) fica fora
das listas, como botão próprio na barra.

Toda contribuição de slot que aparece na interface carrega uma `permission` e é
filtrada **duas vezes**: no servidor, ao montar a resposta, e no guard da rota
correspondente. O menu escondido nunca é a proteção.

---

## 5. Ciclo de vida

```
   DISPONÍVEL          código presente na instalação
        │
        │  licença concede o módulo
        ▼
   LICENCIADO          pode ser ativado
        │
        │  admin ativa  →  migrations aplicadas  →  slots registrados
        ▼
      ATIVO            operando
        │
        │  admin desativa
        ▼
     INATIVO           rotas 403, menu oculto, DADOS PRESERVADOS
```

**Regras invioláveis:**

1. **Desativar nunca apaga dado.** Módulo inativo esconde funcionalidade e
   bloqueia escrita. Os dados continuam no banco, exportáveis. Remoção de dados é
   ação separada, explícita, confirmada e auditada.
2. **Licença expirada não desativa retroativamente o passado.** Ver
   `LICENSING.md` §6.

   2.1. **A trilha registra o que aconteceu, e só.** Ativar e desativar são
   idempotentes: repetir a operação não muda nada no banco e não gera registro de
   auditoria. Auditoria que afirma um desligamento que não houve é pior que
   auditoria ausente — a trilha é consultada em disputa, e um registro inventado
   contamina os verdadeiros.

3. **Ativação é transacional.** Migrations e registro em uma transação: se
   falhar, o módulo volta a INATIVO com o erro registrado, e o sistema continua
   operando.
4. **Ativação não exige restart** — mas não pelo mecanismo que este documento
   descrevia antes, e a diferença importa.

   A versão anterior prometia registrar rotas e listeners em tempo de execução.
   Ao implementar, isso se mostrou a solução errada por uma razão que só apareceu
   com o multiempresa na frente: se o módulo de manufatura está ativo para a
   empresa A e não para a B, **as rotas precisam existir de qualquer forma** —
   elas atendem as duas. Registro dinâmico não resolveria o problema real e ainda
   traria um grafo de injeção mutável em tempo de execução, que é caro de manter
   e difícil de diagnosticar.

   O que foi implementado separa duas coisas que estavam confundidas:

   |               | O que é                         | Quando muda                     |
   | ------------- | ------------------------------- | ------------------------------- |
   | **Instalado** | O código está no artefato       | Numa atualização do produto     |
   | **Ativo**     | Esta empresa habilitou o módulo | A qualquer momento, sem restart |

   As rotas são registradas na partida, uma vez. A ativação é uma linha em
   `company_modules`, e o guard `@RequiresModule` a consulta a cada requisição.
   Ligar um módulo passa a valer na requisição seguinte, sem janela de
   indisponibilidade — que era o objetivo — e um módulo pode estar ativo numa
   empresa e inativo em outra na mesma instalação, que o mecanismo antigo não
   permitiria.

   O que se perde: um módulo de terceiro **recém-instalado** exige restart para
   o código entrar. É aceitável e honesto — instalar código novo é evento de
   implantação, não de operação diária.

### 5.1 Dependências

Resolvidas por ordenação topológica no boot. Falhas possíveis:

- **Dependência ausente ou não licenciada** → módulo não ativa; mensagem nomeia o
  que falta. Não sobe pela metade.
- **Ciclo** → erro de bootstrap. Ciclo entre módulos é defeito de arquitetura.
- **`engine` incompatível** → módulo não ativa; mensagem indica a versão exigida.

---

## 6. Fronteiras — verificadas por máquina

O Celerp valida a fronteira de licença com varredura AST dos imports e rejeita
módulo que importa internals protegidos. O Nexora usa a mesma ideia para a
fronteira arquitetural. **Quatro regras, todas testadas no CI:**

| #   | Regra                               | Verificação                                                                         |
| --- | ----------------------------------- | ----------------------------------------------------------------------------------- |
| 1   | Módulo **não importa** outro módulo | `import` de `modules/<outro>` proibido no lint; teste de dependências falha o build |
| 2   | Kernel **não importa** módulo       | `packages/core` não pode referenciar `modules/*`                                    |
| 3   | Módulo só usa API pública do kernel | Import de caminho interno (`@nexora/core/src/...`) proibido; só o índice do pacote  |
| 4   | `domain/` não importa framework     | Camada de domínio sem NestJS, sem Drizzle, sem HTTP                                 |

Módulo precisa de outro módulo? Evento ou porta (`ARCHITECTURE.md` §4.3).
Não há terceira opção, e a ausência de terceira opção é o que mantém o monólito
modular sendo modular ao longo dos anos.

---

## 7. Migrations por módulo

Cada módulo tem suas migrations, com prefixo do id:

```
modules/sales/src/migrations/
├── 0001_sales_initial.sql
├── 0002_sales_add_discount_policy.sql
```

- Ordem: kernel primeiro; depois módulos em ordem topológica.
- Sob advisory lock do PostgreSQL, com `lock_timeout` e `statement_timeout`
  (padrão observado no Celerp, correto e replicado). O advisory lock é de
  **sessão**, e sessão é conexão: travar, migrar e destravar acontecem numa
  conexão **reservada** do pool. Pedir a trava "pelo pool" não escolhe a conexão —
  o destravamento pode cair numa sessão que não segura a trava, o que devolve
  `false` com um WARNING em vez de erro, e a trava fica pendurada até aquela
  conexão morrer: a próxima atualização espera para sempre, sem mensagem.
- Registro em `nexora_migrations` com id, módulo, checksum e data.
- **Checksum divergente falha o start.** Migration já aplicada não pode ser
  editada — é um fato histórico daquela instalação.
- Toda migration tem `down` testado no CI.
- Nenhuma tabela de módulo em `database/migrations/`.

---

## 8. Permissões declaradas por módulo

O módulo declara suas permissões; o kernel as valida contra formato
`<módulo>.<recurso>.<ação>` e as registra em um catálogo fechado. Modelo herdado
conceitualmente do Celerp, com três propriedades que valem manter:

1. **Papéis independentes.** Estar em `admin` não implica ter as permissões de
   `manager`. Cada concessão é explícita.
2. **Piso por permissão** (`floor`), aplicado **na leitura** — override antigo ou
   editado à mão nunca desce abaixo do piso.
3. **Falha fechada.** Papel desconhecido não pertence a conjunto nenhum.

Ao desativar um módulo, suas permissões saem da matriz mas as concessões
**permanecem armazenadas**: reativar restaura a configuração do cliente.

---

## 9. Módulos de terceiros

Fora do escopo das Fases 1–8, mas a arquitetura os prevê desde já, porque
retrofit disso é caro:

- Módulo de terceiro é pacote npm com o mesmo manifesto.
- Roda com o mesmo contrato — sem acesso privilegiado ao kernel.
- **Assinado**: o Nexora verifica assinatura antes de carregar.
- **Não pode redefinir permissão de outro módulo nem do kernel.**
- Painel de módulos mostra origem (oficial ou terceiro) e estado da assinatura.

Como no Celerp, os módulos oficiais têm hash registrado em um lockfile verificado
no CI: módulo oficial adulterado deixa de ser tratado como oficial.

---

## 10. Como criar um módulo

Detalhado em `docs/HOW_TO_CREATE_MODULE.md` (a escrever na Fase 2). Resumo:

```bash
pnpm nexora:module:new finance
```

O gerador cria estrutura, manifesto, um caso de uso de exemplo, uma migration,
um teste e uma tela. Em seguida:

1. Declare permissões em `permissions.ts`.
2. Declare dependências e slots no manifesto.
3. Escreva o domínio em `domain/` (sem framework).
4. Exponha casos de uso em `application/`.
5. Escreva as tabelas em `schema/` e a migration.
6. Escreva os testes — o módulo só é considerado pronto com eles (§37).
7. `pnpm test` roda também os testes de arquitetura da §6.
