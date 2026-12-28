# ARCHITECTURE.md

Arquitetura proposta para o NEXORA ERP.

- **Status:** decisões da Fase 0 fechadas em 2026-08-18 — pronto para implementação
- **Versão:** 0.1
- **Data:** 2026-08-18

---

## 1. Princípios

Sete princípios governam toda decisão deste documento. Quando duas opções
empatarem tecnicamente, decide-se por eles, nesta ordem:

1. **Os dados são do cliente.** Nenhum mecanismo do Nexora pode impedir o cliente
   de ler, exportar ou migrar seus próprios dados — em nenhuma circunstância,
   inclusive licença expirada.
2. **Monólito modular.** Um processo, um banco, domínios separados por fronteira
   explícita. Microserviço só quando houver razão medida.
3. **A regra comercial vive no backend.** Frontend reflete estado; não o decide.
4. **Instalação e atualização são funcionalidades do produto**, não tarefas de
   consultoria.
5. **Honestidade sobre proteção.** Nenhuma medida existe para parecer segura.
   Toda camada tem justificativa e limite declarado.
6. **Integridade financeira acima de conveniência.** Dinheiro em decimal, débito
   igual a crédito, movimento imutável, auditoria completa.
7. **Preparar SaaS sem construir SaaS.** Nenhuma decisão pode inviabilizar o
   multi-tenant futuro; nenhuma complexidade de multi-tenant entra agora.

---

## 2. Stack recomendada

### 2.1 Decisão

| Camada       | Escolha                                             | Alternativa avaliada                  |
| ------------ | --------------------------------------------------- | ------------------------------------- |
| Backend      | **NestJS 11 + TypeScript** (Node 22 LTS)            | FastAPI (Python), .NET 9, Spring Boot |
| Frontend     | **Next.js 15 (App Router) + React 19 + TypeScript** | Remix, SvelteKit, FastHTML/HTMX       |
| Estilo/UI    | **Tailwind CSS + shadcn/ui + TanStack Table**       | MUI, Ant Design, Mantine              |
| ORM / schema | **Drizzle ORM**                                     | MikroORM, TypeORM, Prisma             |
| Banco        | **PostgreSQL 17**                                   | —                                     |
| Validação    | **Zod** (compartilhado entre API e web)             | class-validator                       |
| Fila / jobs  | **BullMQ + Redis** (opcional, ligado por módulo)    | pg-boss (sem Redis)                   |
| Entrega      | **Docker + Docker Compose + Nginx**                 | pacote nativo, Kubernetes             |
| Testes       | **Vitest** (unit/integração) + **Playwright** (E2E) | Jest, Cypress                         |
| Monorepo     | **pnpm workspaces + Turborepo**                     | Nx                                    |

**Stack confirmada em 2026-08-18**, com três ressalvas técnicas explícitas —
seções 2.3, 2.4 e 2.5. Não foi concordância automática com o briefing (§45): as
ressalvas mudam decisões concretas de topologia e de ORM.

### 2.2 Por que NestJS e não FastAPI

O Celerp mostra que Python entrega um ERP funcional. A escolha não é sobre
capacidade da linguagem, e sim sobre quatro fatores:

1. **Modularidade como conceito de primeira classe.** `@Module` com `imports`,
   `providers` e `exports` é literalmente a estrutura descrita no §4 e §6 do
   briefing. O FastAPI resolve com routers e wiring manual — funciona, mas a
   fronteira entre módulos vira convenção. No NestJS, ela é o container de DI:
   um módulo que não exporta um provider **não pode** ser injetado por outro.
   A fronteira é verificada pelo compilador e pelo runtime.
2. **Tipos compartilhados de ponta a ponta.** Contratos e schemas Zod vivem em
   `packages/contracts` e são consumidos pela API e pelo Next.js. Um campo
   renomeado quebra o build do frontend. Com Python + TS, esse contrato é
   gerado e vira mais uma peça para manter sincronizada.
3. **Guards, interceptors e decorators** dão exatamente o formato de que o
   licenciamento precisa: `@RequiresModule('finance')` e
   `@RequiresPermission('finance.invoice.create')` aplicados de forma
   declarativa e uniforme em todas as rotas (§8, §13).
4. **Um runtime só na operação.** Frontend e backend em Node reduz a superfície
   de instalação, atualização e suporte no servidor do cliente.

**Onde o Python era melhor e assumimos a perda:** ecossistema fiscal brasileiro
(§2.3) e bibliotecas numéricas. A primeira é tratada abaixo; a segunda não é
relevante para ERP de PME.

### 2.3 Ressalva 1 — o módulo fiscal não será escrito em Node

**Decidido em 2026-08-18: opção A, sidecar fiscal.**

Esta é a ressalva mais importante, e foi decidida antes de escrever código porque
muda a topologia de implantação.

NF-e/NFC-e/NFS-e exigem assinatura XMLDSig com certificado ICP-Brasil (A1/A3),
validação contra XSD, e SOAP com as SEFAZ estaduais. O ecossistema maduro está em
**.NET (ACBr, Zeus.Net.NFe)** e **Python (PyNFe, nfelib, erpbrasil.edoc)**.
Em Node/TypeScript, as bibliotecas equivalentes são imaturas e pouco mantidas.

Escrever emissão fiscal do zero em Node é um projeto próprio de vários meses, com
risco regulatório permanente (cada nota técnica da SEFAZ exige atualização).
**Não recomendo.**

Três caminhos, para decidir na Fase 0 e implementar na Fase 11:

| Opção                                | Como funciona                                                                                       | Prós                                                                    | Contras                                                                        |
| ------------------------------------ | --------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| **A. Sidecar fiscal** (recomendado)  | Container separado (Python ou .NET/ACBr) exposto por HTTP interno; certificado do cliente fica nele | Dados e certificado no ambiente do cliente (§2); usa ecossistema maduro | Quebra "processo único"; mais um container no Compose                          |
| **B. API fiscal de terceiros**       | PlugNotas, Focus NFe, NFe.io, Tecnospeed                                                            | Zero manutenção regulatória; rápido                                     | Dado fiscal trafega para terceiro — conflita com §2; custo recorrente por nota |
| **C. Implementação própria em Node** | Do zero                                                                                             | Controle total                                                          | Custo e risco regulatório altos; não recomendo                                 |

**Decisão: A.** O contrato de saída é desenhado desde a Fase 0 como um _port_
(`FiscalDocumentPort`) para que **B** permaneça viável como adaptador
alternativo — cliente que preferir SaaS fiscal troca o adaptador, sem tocar no
módulo de vendas. Consequências fixadas agora:

- O `docker-compose.yml` de produção já prevê o serviço `nexora-fiscal`,
  comentado até a Fase 11.
- O sidecar **nunca** publica porta no host: só a rede interna do Compose.
- O certificado A1/A3 do cliente vive em volume do sidecar, no ambiente do
  cliente, e nunca transita para o fabricante (`LICENSING.md` §2).
- Runtime do sidecar (Python ou .NET/ACBr): ver §2.3.1.

Isso é a única exceção deliberada ao monólito modular, e ela é justificada: não é
separação por moda arquitetural, é separação por incompatibilidade de ecossistema
de runtime.

#### 2.3.1 O runtime do sidecar — o contrato primeiro, a escolha depois

**Decidido em 2026-08-31: o contrato está fechado; o runtime não, e por escolha.**

A `EmissorFiscal` (`modules/fiscal/src/application/ports.ts`) já existe, com
adaptador HTTP e 17 casos cobrindo cada forma de falha. Isso é o que precisava
ser decidido: a fronteira. O runtime atrás dela é uma troca de contêiner.

**Recomendação: .NET 8 com uma biblioteca DF-e mantida, e não Python.** Três
razões, em ordem de peso:

1. **Assinatura é onde integração fiscal quebra.** XMLDSig com certificado
   ICP-Brasil A1 é implementado na biblioteca padrão do .NET (`SignedXml`,
   `X509Certificate2` lendo PKCS#12 direto). Em Python o caminho passa por
   `signxml` + `cryptography`, que funcionam mas deixam mais decisões
   criptográficas na nossa mão — e é exatamente a parte em que errar produz
   rejeição que não fala de assinatura.
2. **A cauda longa é o custo real.** Contingência, eventos, NFC-e com suas
   variações por UF, e uma nota técnica nova por semestre. O ecossistema
   Delphi/.NET carrega essa cauda há mais tempo, e é para não reescrevê-la que
   o sidecar existe.
3. **Empacotamento.** Um binário auto-contido num contêiner, sem interpretador
   nem dependências nativas de sistema para casar.

**O que pesaria para o outro lado:** se você ou quem for manter isso for muito
mais produtivo em Python, isso vale mais do que os três pontos acima juntos —
o sidecar é o componente que mais vai receber manutenção regulatória, e um
runtime que ninguém depura confortavelmente é pior do que um menos maduro.

**Esta escolha não está tomada, e não deve ser tomada por leitura de
documentação.** O que ela pede é um teste de campo, contra o ambiente de
homologação da SEFAZ da UF do primeiro cliente: emitir, cancelar, corrigir e
inutilizar uma nota real em homologação, com cada candidato, cronometrado. Duas
semanas resolvem, e é o único jeito de saber qual biblioteca ainda é mantida de
verdade — informação que envelhece rápido e que nenhuma análise de escrivaninha
entrega.

**O que já é definitivo, independentemente do runtime:**

- O sidecar **não numera**. A chave chega montada, porque o número vem da
  sequência sem lacuna do banco (`fiscal_documents`). Deixar o sidecar numerar
  tiraria a numeração de onde ela é garantida.
- O sidecar **não decide imposto**. Ele recebe os valores já calculados e
  gravados; a regra tributária é do módulo.
- Ausência de resposta **nunca** vira falha. Ver abaixo.

##### A regra que o adaptador não pode quebrar

`transmitir`, `cancelar`, `corrigir` e `inutilizar` não lançam quando a resposta
não chega. Tempo esgotado, conexão recusada, 502 do proxy, JSON ilegível,
situação desconhecida: tudo vira `{ tipo: "indeterminado" }`, porque do outro
lado a nota **pode** ter sido autorizada.

É o defeito clássico de integração fiscal: o código lê o silêncio como falha,
alguém manda de novo, e agora há duas notas para a mesma venda — e a segunda só
sai com cancelamento, justificativa e dentro do prazo. A única saída de
`indeterminado` é **consultar pela chave**, nunca reenviar.

### 2.4 Ressalva 2 — Drizzle, não Prisma

O briefing não fixa ORM, mas Prisma é o default do ecossistema NestJS e seria a
escolha por inércia. **Não serve aqui**, por uma razão estrutural: o schema Prisma
é um arquivo único (`schema.prisma`). Em um monólito modular onde cada módulo é
dono das suas tabelas e das suas migrations (§6 do briefing, §4 deste documento),
um schema central significa que todo módulo edita o mesmo arquivo — exatamente o
acoplamento que a arquitetura existe para evitar.

**Drizzle** define schema em TypeScript, por arquivo, e gera migrations SQL
revisáveis, que podem viver dentro da pasta do módulo. Além disso, SQL explícito é
uma vantagem em ERP: relatórios financeiros e consultas de estoque ficam complexos
o bastante para que a abstração do ORM vire obstáculo — o Celerp demonstra o custo
de esconder a query (§3.3 de `CELERP_ANALYSIS.md`).

**Alternativa aceitável:** MikroORM, se houver preferência por Unit of Work e
identity map. Suporta entidades por módulo. Prisma e TypeORM ficam fora.

### 2.5 Ressalva 3 — Redis é opcional, não pressuposto

O briefing diz "Redis somente se realmente necessário" (§21), e concordo. Em
instalação on-premise de PME, cada serviço adicional é mais uma peça para
instalar, monitorar e explicar no suporte.

**Decisão:** o núcleo funciona sem Redis. Jobs agendados (backup, geração de
recorrências, sincronizações) usam `pg-boss` sobre o próprio PostgreSQL na edição
Starter/Professional. Redis + BullMQ entram como opção de configuração para
instalações com volume alto ou múltiplas instâncias de aplicação. Cache é
in-process por padrão, com interface trocável.

---

## 3. Topologia

### 3.1 Implantação no cliente

```
                     Servidor do cliente
 ┌──────────────────────────────────────────────────────────────┐
 │                                                              │
 │   [nginx]  :80/:443 ── TLS, arquivos estáticos, proxy        │
 │      │                                                       │
 │      ├──► [nexora-web]   Next.js   :3000                     │
 │      │                                                       │
 │      └──► [nexora-api]   NestJS    :3001                     │
 │                 │                                            │
 │                 ├──► [postgres]  :5432   volume persistente  │
 │                 ├──► [nexora-fiscal]  (opcional, Fase 11)    │
 │                 └──► [redis]  (opcional)                     │
 │                                                              │
 │   volumes:  pgdata/  uploads/  backups/  licença             │
 └──────────────────────────────────────────────────────────────┘
                            │
                            │  saída HTTPS, opcional, tolerante a falha
                            ▼
                  api.nexora.com.br/licensing
                  (servidor de licenciamento do fabricante)
```

**Regras de rede fixadas agora**, corrigindo o erro encontrado no Celerp
(`CELERP_ANALYSIS.md` §3.10):

- `nexora-api` **nunca** publica porta no host. Só o Nginx é exposto.
- Comunicação interna pela rede do Compose.
- Cliente acessa por navegador, na LAN ou por HTTPS público — decisão do cliente.
- Perda de conexão com o servidor de licenciamento **não interrompe operação**
  (§11 do briefing; detalhes em `LICENSING.md`).

**Segunda topologia: um computador Windows** (`desktop/windows/README.md`). Para
a loja com um notebook no balcão, sem Docker: instalador `.exe`, PostgreSQL 17,
API e telas como **serviços do Windows**, e uma janela própria (Tauri) aberta
pelo ícone. Não há Nginx, e por isso a regra muda de forma sem mudar de
conteúdo: em vez de "só o Nginx publica porta", **nada escuta fora de
`127.0.0.1`** — `API_HOST` existe para isso. O código é o mesmo artefato; só o
empacotamento difere.

### 3.2 Estrutura do monorepo

```
nexora-erp/
├── apps/
│   ├── api/                    NestJS — host da aplicação
│   │   └── src/
│   │       ├── main.ts
│   │       ├── app.module.ts   composição: core + módulos habilitados
│   │       └── bootstrap/      registro de módulos, migrations, health
│   └── web/                    Next.js — interface
│       └── src/
│           ├── app/            App Router
│           ├── components/
│           └── modules/        telas por módulo, carregadas por licença
│
├── packages/
│   ├── core/                   KERNEL — ver §4
│   │   └── src/
│   │       ├── tenancy/        empresas, filiais, contexto de requisição
│   │       ├── identity/       usuários, autenticação, sessão
│   │       ├── authorization/  papéis, permissões, guards
│   │       ├── licensing/      licença, edição, módulos contratados
│   │       ├── modules/        registro, manifesto, ciclo de vida
│   │       ├── audit/          trilha de auditoria de negócio
│   │       ├── logging/        log técnico estruturado
│   │       ├── settings/       configuração por empresa/filial
│   │       ├── notifications/  entrega de notificação
│   │       ├── ledger/         livro de movimentos append-only
│   │       ├── money/          decimal, moeda, arredondamento
│   │       ├── numbering/      numeração de documentos por filial/série
│   │       └── persistence/    unidade de trabalho, transação, base do schema
│   │
│   ├── contracts/              DTOs e schemas Zod — API e web compartilham
│   ├── ui/                     design system Nexora
│   ├── sdk/                    cliente TS da API (usado pelo web e por terceiros)
│   └── testing/                fixtures, factories, helpers
│
├── modules/                    MÓDULOS DE NEGÓCIO
│   ├── registry/               cadastros: clientes, fornecedores, produtos
│   ├── inventory/
│   ├── sales/
│   ├── purchases/
│   ├── finance/
│   ├── fiscal/
│   ├── pos/
│   ├── crm/
│   ├── ecommerce/
│   └── messaging/
│
├── database/
│   ├── migrations/             migrations do core
│   ├── seeds/
│   └── scripts/
│
├── infrastructure/
│   ├── docker/                 Dockerfiles + compose (dev, prod)
│   ├── nginx/
│   └── installer/              assistente de instalação
│
├── docs/                       parte do produto — ver §38 do briefing
├── tests/e2e/                  Playwright — fluxos ponta a ponta
├── scripts/
└── .github/workflows/
```

**Nota sobre a estrutura sugerida no briefing (§61):** ela previa
`modules/` fora de `packages/`, e mantivemos. A única alteração é que
`packages/core` recebeu subdivisão por domínio de kernel, e `packages/contracts`
e `packages/sdk` foram acrescentados — o primeiro para que web e API não
divirjam, o segundo porque o SDK é entregável para integradores (§17).

---

## 4. O kernel

### 4.1 O que entra

O kernel contém o que **todo** cliente tem, independentemente de edição ou
módulos contratados:

| Domínio         | Responsabilidade                                                             |
| --------------- | ---------------------------------------------------------------------------- |
| `tenancy`       | Empresa, filial, contexto da requisição (quem, qual empresa, qual filial)    |
| `identity`      | Usuário, credencial, sessão, autenticação, recuperação de senha              |
| `authorization` | Papéis, permissões, guards, resolução de acesso                              |
| `licensing`     | Instalação, licença, edição, módulos contratados, limites                    |
| `modules`       | Registro, manifesto, dependências, ativação, ciclo de vida                   |
| `audit`         | Trilha de auditoria de negócio (quem fez o quê, quando, sobre qual registro) |
| `logging`       | Log técnico estruturado, correlação por requisição                           |
| `settings`      | Configuração hierárquica: sistema → empresa → filial → usuário               |
| `notifications` | Canal de notificação (in-app; e-mail e WhatsApp como adaptadores)            |
| `ledger`        | Livro de movimentos append-only — base de estoque e financeiro               |
| `money`         | Decimal, moeda, arredondamento, conversão                                    |
| `numbering`     | Numeração de documento por empresa/filial/série, sem lacuna e sem colisão    |
| `persistence`   | Unidade de trabalho, transação, convenções de schema, migrations             |

### 4.2 O que não entra

Nenhuma regra de vendas, estoque, financeiro, fiscal, PDV, compras, CRM ou
e-commerce. O kernel não sabe o que é uma nota fiscal.

`ledger`, `money` e `numbering` merecem justificativa, porque são a fronteira
onde a tentação de vazar regra é maior:

- **`ledger`** oferece _"registrar um movimento imutável com origem, valor e
  contrapartida"_. Não sabe o que é uma venda. `sales` e `inventory` escrevem
  nele; o kernel apenas garante imutabilidade, ordenação, idempotência e
  integridade.
- **`money`** oferece aritmética decimal correta. Não sabe o que é imposto.
- **`numbering`** oferece sequência transacional sem lacuna. Não sabe o que é
  uma série de NF-e; o módulo fiscal declara suas séries.

Este é o teste de fronteira, e será aplicado em code review: **se a definição de
um serviço do kernel precisa citar um conceito de negócio para ser explicada, ele
não pertence ao kernel.**

### 4.3 Comunicação entre módulos

Três mecanismos, em ordem de preferência:

1. **Eventos de domínio** (padrão). `sales` publica `sale.confirmed`;
   `inventory` e `finance` reagem. Emissor não conhece consumidores. Publicação
   transacional (outbox) para que evento e dado nunca divirjam.
2. **Ports declarados pelo consumidor.** Quando `sales` precisa de resposta
   síncrona do estoque, ele declara a interface `StockAvailabilityPort` **no seu
   próprio pacote**; `inventory` fornece a implementação. A dependência aponta
   para dentro do consumidor — `sales` não importa `inventory`.
3. **Import direto entre módulos: proibido.** Validado por lint e por teste de
   arquitetura no CI (`MODULE_SYSTEM.md` §6).

---

## 5. Modelo de dados

### 5.1 Decisão central: relacional normalizado + ledger append-only

O Celerp guarda todo o estado em coluna JSON, sem FK e sem índice por campo.
O resultado documentado em `CELERP_ANALYSIS.md` §3.3 é listagem que carrega a
tabela inteira em memória. O briefing exige o oposto: FK, constraints e
integridade referencial (§20), com centenas de milhares de produtos (§54).

**Decisão:**

- **Cadastros e documentos → tabelas normalizadas.** `products`, `customers`,
  `sales_orders`, `sales_order_items`, com FK, `CHECK`, índices e unicidade.
- **Movimento → ledger append-only.** `stock_movements` e `financial_entries`
  são imutáveis: nunca `UPDATE`, nunca `DELETE`. Correção é lançamento de
  estorno. Saldo é derivado, materializado e reconciliável.
- **Extensibilidade → coluna `custom_fields JSONB`** em entidades que precisem
  de campos por cliente, com índice GIN. JSON complementa o schema; não o
  substitui.

Isso entrega, ao mesmo tempo, o que o Celerp acertou (imutabilidade e auditoria
onde importa) e o que ele perdeu (integridade referencial e consulta indexada).

### 5.2 Convenções fixas

| Assunto        | Regra                                                                                    |
| -------------- | ---------------------------------------------------------------------------------------- |
| Chave primária | `uuid v7` (ordenável no tempo, sem revelar volume)                                       |
| Escopo         | Toda tabela de negócio tem `company_id`; tabelas operacionais também `branch_id`         |
| Dinheiro       | `NUMERIC(18,6)` para valor; `NUMERIC(18,10)` para taxa/preço unitário. **Nunca `float`** |
| Quantidade     | `NUMERIC(18,6)`                                                                          |
| Data/hora      | `TIMESTAMPTZ`, sempre UTC no banco; conversão na borda                                   |
| Exclusão       | Soft delete (`deleted_at`) em cadastros; movimento nunca é excluído                      |
| Auditoria      | `created_at`, `updated_at`, `created_by`, `updated_by` em toda tabela de negócio         |
| Nomes          | `snake_case`, tabela no plural, FK `<entidade>_id`                                       |
| Prefixo        | Tabela de módulo prefixada pelo módulo: `sales_orders`, `inv_movements`                  |
| Índice         | Toda FK indexada; todo filtro de listagem coberto por índice — verificado em teste       |
| Migration      | Sempre versionada, sempre reversível, nunca alteração manual                             |

### 5.3 Multiempresa e filial

```
company (empresa)
  └── branch (filial)          ── operações acontecem na filial
        └── warehouse (depósito)

user ──< user_company_access >── company
     ──< user_branch_access  >── branch
```

Toda consulta é filtrada por `company_id` na camada de repositório, não em cada
caso de uso — o esquecimento não pode ser possível por descuido. Complementado
por Row Level Security no PostgreSQL como segunda barreira, e por teste
automatizado que falha se qualquer query de negócio sair sem escopo.

**O emitente fiscal mora aqui, e não no módulo fiscal.** O regime tributário
(CRT da NF-e) é da **empresa**; o endereço, a inscrição estadual, a inscrição
municipal e o CNAE são da **filial** — quem emite a nota é o estabelecimento, e
o município dele determina o ISS, a alíquota interna do ICMS e o DIFAL da
operação interestadual. Guardar o endereço na empresa faria a segunda filial
emitir com o endereço da primeira, e o erro só apareceria na fiscalização.

Estão no kernel (migration `0011`) porque `companies` e `branches` são do kernel
e um módulo não altera tabela de outro (MODULE_SYSTEM.md §6). Nenhum campo é
`NOT NULL`, e isso é deliberado: uma instalação que ainda não emite nota não
pode ser impedida de cadastrar filial. Quem exige o preenchimento é a **emissão**,
que recusa dizendo qual campo falta. O que o banco garante é que o valor
_presente_ tem a forma que o XML aceita — UF entre as 27, CEP com oito dígitos,
código de município com sete —, porque a alternativa é a SEFAZ recusar depois da
venda concluída, por código numérico, longe da causa.

O vocabulário (códigos do CRT, lista de UFs, rótulos) vive em
`@nexora/contracts`, e não em `@nexora/core`: a tela precisa dele para montar os
`<select>`, e `@nexora/core` arrasta binário nativo que quebra a build do
navegador.

**Preparação para SaaS (§48):** o modelo já é multiempresa dentro de uma
instalação. A migração futura para multi-tenant é uma decisão de infraestrutura
(banco por tenant ou schema por tenant), não de modelo de domínio. Nada nesta
arquitetura a impede.

---

## 6. API

### 6.1 Formato

- Base versionada: `/api/v1`. Versão nova só para quebra de contrato.
- REST com substantivos no plural; verbos apenas em ações que não são CRUD
  (`POST /api/v1/sales-orders/{id}/confirm`).
- OpenAPI **sempre ativo** e gerado do código, servido em `/api/docs`.
  (O Celerp desliga por padrão; para o Nexora a API é produto — §17.)
- Paginação por cursor em listagens grandes; offset apenas onde há total.
- Envelope de erro único: `{ code, message, details[], traceId }`.
  `message` legível ao usuário final; `code` estável para integradores.
- Idempotência: header `Idempotency-Key` obrigatório em toda operação
  financeira ou de estoque.
- **PATCH: campo ausente é "não mexa"; campo vazio é "apague".** As duas coisas
  são diferentes e nenhuma pode ser confundida com a outra. Um schema de
  atualização, portanto, **não pode ter valor padrão**: padrão em PATCH grava o
  padrão de fábrica em cima do que o cliente tem, sem ninguém ter pedido.
  `packages/contracts/src/patch.ts` (`parcialParaPatch`) é o que garante isso —
  o `.partial()` do Zod **não** remove os `.default()`, e usá-lo direto já
  apagou endereços e contatos de parceiro num PATCH que só mandava o nome.

### 6.2 Autenticação

Dois modos, mesma autorização:

1. **Sessão de usuário** (navegador): access token curto (15 min) em cookie
   `httpOnly`+`Secure`+`SameSite=Lax`, refresh token rotativo com detecção de
   reuso, e **nonce de sessão** por usuário — logout ou troca de senha invalida
   todos os tokens emitidos antes, sem lista negra. (Conceito aproveitado do
   Celerp; reimplementado.)

   **Quem renova o acesso vencido** depende de onde o pedido chega. Navegação
   (GET) é desviada pelo portão (`apps/web/src/middleware.ts`) para
   `/session/refresh`, que grava o par novo e volta. **Server Action não é
   desviada**: um POST redirecionado para uma rota de GET derrubava a tela em
   "Application error" com o formulário preenchido — bastava passar quinze
   minutos numa tela antes de salvar. A ação passa, e `chamarApi`
   (`apps/web/src/lib/acoes.ts`) renova ali mesmo, onde se pode gravar cookie,
   uma vez só por token de renovação mesmo com chamadas em paralelo — o mesmo
   token usado duas vezes é reuso e derruba a família. Na renderização ele não
   renova: gastaria o token sem poder guardar o novo.

   **A troca é compartilhada** (`apps/web/src/lib/renovar.ts`): quando o acesso
   vence, nunca chega um pedido só — a tela aberta segue pedindo em segundo
   plano, o menu pré-carrega páginas, duas abas renovam juntas. Cada um trocando
   por conta própria gastava o token no primeiro e fazia a API tomar os outros
   por roubo: a família caía e a pessoa era deslogada a cada quinze minutos de
   uso. Quem chega com um token já em troca, ou trocado há menos de 30 s, recebe
   o mesmo par novo, sem ir à API de novo. Fora dessa janela o reuso volta a ser
   o alarme de roubo que sempre foi.

2. **Chave de API** (integração: PDV, e-commerce, marketplace): chave com escopo
   e prazo, armazenada como hash, com permissões próprias — nunca herda as de um
   usuário humano.

Assinatura assimétrica (EdDSA/RS256): permite que um serviço futuro valide token
sem compartilhar segredo.

**Sessão de navegador passa pelo Next, não pela API diretamente** (implementado
na Fase 4). O cookie `httpOnly` acima só existe se quem o grava for um servidor
com que o navegador fale — e nenhum JavaScript pode criá-lo. Então:

```
 navegador ──► Nginx ──► Next (guarda o token em cookie httpOnly) ──► API
 integrador ─► Nginx ──────────────────────────────────────────────► API
```

As duas portas atendem públicos diferentes e ambas continuam existindo. O
integrador de PDV, e-commerce ou marketplace segue falando com a API por Bearer
pelo caminho `/api/` (§17 do briefing — a API é produto). O navegador nunca
recebe token: um XSS na interface não encontra credencial para roubar, porque não
há nenhuma no JavaScript.

**A licença nunca é embutida no token.** O Celerp coloca os módulos habilitados
como claim no JWT, o que cria cache de autorização com TTL de até 24 horas.
No Nexora, licença é resolvida no servidor a cada requisição, com cache
in-process de segundos, invalidado na troca de licença.

### 6.3 Autorização em três camadas

Toda rota de módulo passa por três verificações, nesta ordem:

```
requisição
   │
   ├─ 1. autenticado?          não → 401
   ├─ 2. módulo licenciado?    não → 403 { code: "MODULE_NOT_LICENSED" }
   ├─ 3. permissão do papel?   não → 403 { code: "PERMISSION_DENIED" }
   └─ 4. escopo empresa/filial não → 403
        │
        └─ executa
```

Declarativo:

```ts
@Post('invoices')
@RequiresModule('finance')
@RequiresPermission('finance.invoice.create')
create(@Body() dto: CreateInvoiceDto, @Ctx() ctx: RequestContext) { ... }
```

O guard é registrado globalmente e **falha fechado**: rota de módulo sem
`@RequiresModule` não sobe — é erro de bootstrap, não aviso. É a versão Nexora do
`AST guard` do Celerp: a regra é verificada por máquina, não por revisão humana.

---

## 7. Frontend

- **Next.js App Router** com Server Components para leitura e Server Actions ou
  chamadas ao SDK para escrita.
- **Mobile-first** de verdade (§18, §49): a tabela é o componente crítico de um
  ERP e precisa de comportamento próprio em tela pequena — colunas prioritárias,
  linha expansível, ações em folha inferior. Isso é decidido no design system,
  não improvisado por tela.
- **Navegação e telas montadas a partir da licença**: o servidor devolve os
  módulos ativos; o menu é derivado disso. Se o cliente forçar a URL de um módulo
  não contratado, a API responde 403 — o frontend apenas não mostra o caminho
  (§8, §13, §14).
- **Nada de segredo no bundle.** Nenhuma chave, nenhuma regra de licenciamento,
  nenhuma verificação que precise ser confiável.
- **PWA na Fase 15**, sobre a mesma API. Nenhum app nativo antes disso.

---

## 8. Observabilidade

Separação exigida pelo §51/§52 do briefing, e implementada como dois destinos
distintos desde o início:

|                    | Log técnico                             | Auditoria de negócio                                         |
| ------------------ | --------------------------------------- | ------------------------------------------------------------ |
| Destino            | arquivo/stdout, rotacionado             | tabela `audit_log` no banco                                  |
| Formato            | JSON estruturado, com `traceId`         | registro relacional consultável                              |
| Conteúdo           | erro, exceção, latência, infraestrutura | usuário, ação, entidade, id, antes/depois, origem, resultado |
| Retenção           | dias/semanas, configurável              | conforme política do cliente; nunca apagado automaticamente  |
| Visível ao cliente | suporte                                 | tela de auditoria no produto                                 |
| Dado pessoal       | proibido                                | apenas o necessário, com base legal                          |

Auditoria é escrita na **mesma transação** da operação auditada. Se a operação
efetiva, a auditoria existe.

---

## 9. Desempenho

Sem otimização prematura (§53), com três regras não negociáveis desde o começo,
porque são caras de corrigir depois:

1. **Nenhuma listagem carrega a tabela inteira.** Filtro, ordenação e paginação em
   SQL. Teste de arquitetura verifica que endpoints de listagem emitem `LIMIT`.
   (É o erro nº 1 do Celerp; não vamos repetir.)
2. **Nenhum N+1.** Consultas por lote ou join. Testes de integração contam
   queries por endpoint e falham acima do limite declarado.
3. **Todo filtro de listagem tem índice.** Migration que adiciona filtro sem
   índice não passa em review.

Metas iniciais para calibrar (revisadas com medição real): listagem paginada
p95 < 300 ms com 200 mil produtos; confirmação de venda com 50 itens p95 < 800 ms.

---

## 10. Riscos conhecidos

| #   | Risco                                                            | Impacto                | Mitigação                                                                                          |
| --- | ---------------------------------------------------------------- | ---------------------- | -------------------------------------------------------------------------------------------------- |
| R1  | Repositório atual é cópia do Celerp com 60k linhas proprietárias | **Crítico — jurídico** | Repositório novo e limpo; sala limpa; ver `CELERP_ANALYSIS.md` §2.6                                |
| R2  | Ecossistema fiscal fraco em Node                                 | Alto                   | Sidecar fiscal decidido na Fase 0, implementado na Fase 11 (§2.3)                                  |
| R3  | Escopo enorme para equipe pequena                                | Alto                   | Fases curtas com entregável utilizável; nenhum módulo avançado antes do CORE fechado               |
| R4  | Proteção contra cópia é limitada por natureza                    | Médio — comercial      | Camadas + contrato; expectativa declarada honestamente em `SECURITY.md`                            |
| R5  | Atualização quebrar instalação de cliente                        | Alto                   | Backup obrigatório pré-update, migration reversível, rollback testado, canário                     |
| R6  | Licença bloquear cliente legítimo indevidamente                  | Alto — reputação       | Carência generosa, degradação para somente-leitura, nunca destruição, exportação sempre disponível |
| R7  | Monólito modular degenerar em monólito comum                     | Médio                  | Teste de arquitetura no CI desde o commit 1                                                        |
| R8  | Dependência de terceiro com licença incompatível                 | Médio — jurídico       | Verificação de licença no CI; `THIRD_PARTY_LICENSES.md` mantido automaticamente                    |
| R9  | Complexidade contábil subestimada                                | Alto                   | Partidas dobradas desde o início; `doctor` de integridade na Fase 8                                |
| R10 | Migração de dados de ERP legado do cliente                       | Médio — comercial      | Importador CSV com mapeamento de colunas e idempotência, desde a Fase 5                            |

---

## 11. Decisões e pendências

### 11.1 Decidido em 2026-08-18

| #   | Decisão                                                                                            | Onde impacta                                 |
| --- | -------------------------------------------------------------------------------------------------- | -------------------------------------------- |
| D1  | **Repositório novo e limpo** para o Nexora, sem código do Celerp                                   | `CELERP_ANALYSIS.md` §2.6; Fase 0 do roadmap |
| D2  | **Sidecar fiscal** (opção A), com porta desenhada para permitir API de terceiros depois            | §2.3; §3.1; Fase 11                          |
| D3  | **Stack confirmada**: NestJS + Next.js + TypeScript + PostgreSQL + Drizzle + Docker                | §2 inteira                                   |
| D4  | **Cobrança dupla por edição**: assinatura em todas; perpétua + manutenção em Business e Enterprise | `LICENSING.md` §4, §6, §7                    |

D4 é a que mais mudou o desenho: assinatura e perpétua expiram de formas
completamente diferentes, e confundi-las significaria bloquear uma licença
perpétua — quebra de contrato. Ver `LICENSING.md` §6.1 e §6.2.

### 11.2 Ainda em aberto

Não bloqueiam o início da Fase 0; decidir até o fim dela:

1. **Idioma do código.** Recomendo código e schema em inglês, interface em pt-BR
   com i18n desde o início (custa pouco agora, muito depois).
2. **Nome dos pacotes npm** (`@nexora/core`) e domínio definitivo.
3. **Composição exata das edições** — a tabela em `LICENSING.md` §7 é sugestão;
   mudá-la não muda código.
4. **Runtime do sidecar fiscal** (Python ou .NET/ACBr) — decidir na Fase 11; a
   fronteira HTTP isola a escolha.
