# CELERP_ANALYSIS.md

Análise técnica e jurídica do Celerp como referência para o NEXORA ERP.

- **Objeto analisado:** árvore Celerp presente em `caiquetf/NEXORA-ERP`, commit `2590c97`
- **Data da análise:** 2026-08-18
- **Autor da análise:** agente de arquitetura do projeto Nexora
- **Status:** concluída — decisões tomadas em 2026-08-18 (ver `ARCHITECTURE.md` §11.1)

> **Aviso.** Este documento contém análise técnica de termos de licença. Não é
> parecer jurídico. Antes do lançamento comercial do Nexora, as conclusões da
> Seção 2 devem ser revisadas por advogado especializado em propriedade
> intelectual e software.

---

## 1. Sumário executivo

O Celerp é um ERP self-hosted de qualidade de engenharia acima da média: event
sourcing implementado corretamente nos pontos difíceis, aritmética monetária
exemplar, sistema de módulos com fronteira de licença aplicada em código, e uma
suíte de ~3.800 testes com CI em 6 shards + browser + matriz de SO.

**Ele é, tecnicamente, uma excelente referência.**

**E é, juridicamente, uma base inutilizável para o Nexora.**

As duas conclusões convivem, e a segunda é a que comanda o projeto:

| Camada                                                   | Linhas (produto) | Licença                             | Aproveitável no Nexora?                                   |
| -------------------------------------------------------- | ---------------: | ----------------------------------- | --------------------------------------------------------- |
| `ui/` — toda a interface                                 |           52.359 | Proprietária, _all rights reserved_ | **Não. Zero.**                                            |
| `celerp/` — kernel                                       |           29.033 | BUSL-1.1                            | **Não.** Grant proíbe OEM/white-label/produto concorrente |
| `celerp/ai`, `gateway`, `output`, `connectors`, `backup` |           ~7.300 | Proprietária                        | **Não. Zero.**                                            |
| `default_modules/celerp-admin`                           |              944 | BUSL-1.1                            | **Não**                                                   |
| 10 módulos de negócio                                    |           25.715 | MIT                                 | **Sim, tecnicamente** — mas não recomendado (§2.4)        |
| `tests/`                                                 |           96.364 | Proprietária                        | **Não. Zero.**                                            |

**Recomendação central: aproveitar 100% do conhecimento arquitetural, 0% do
código.** A justificativa completa está na Seção 2.4.

---

## 2. Análise jurídica

### 2.1 O mapa de licenças do Celerp

O Celerp é multi-licenciado. `LICENSING.md` é o mapa autoritativo, e cada arquivo
`.py` carrega um header `SPDX-License-Identifier` que governa aquele arquivo.
Medição feita arquivo a arquivo sobre a árvore inteira:

```
LICENÇA                    ARQUIVOS    LINHAS
LicenseRef-Proprietary          422   162.906   (60k produto + 96k testes + scripts)
MIT                             132    40.742   (25,7k produto + 15k testes)
BUSL-1.1                        183    33.084
sem header                       10     2.594
```

### 2.2 O bloqueio decisivo: a Additional Use Grant da BUSL-1.1

O arquivo `LICENSE` traz a BUSL-1.1 com esta concessão adicional (transcrição
literal, grifo nosso):

> _"You may use the Licensed Work in production to operate Celerp for your own
> internal business purposes, including self-hosted use by your company and its
> affiliates. This Additional Use Grant **does not include offering the Licensed
> Work, modified versions of the Licensed Work, or a substantially similar
> competing product** as a hosted service, SaaS service, managed service, **OEM
> product, or white-label product to third parties** without a commercial
> agreement with Licensor."_

O Nexora, como descrito no briefing, é exatamente o que essa frase exclui:

| O que o Nexora é                                  | Como a grant classifica                              |
| ------------------------------------------------- | ---------------------------------------------------- |
| ERP vendido e instalado no servidor de terceiros  | _OEM product / white-label product to third parties_ |
| Mesma base de código atendendo múltiplos clientes | _offering ... to third parties_                      |
| ERP modular concorrendo no mesmo mercado          | _substantially similar competing product_            |

Três agravantes técnicos:

1. **Renomear não resolve.** A grant fala em _"modified versions of the Licensed
   Work"_ e em _"substantially similar competing product"_. Um Celerp rebatizado
   como Nexora é o caso central, não uma zona cinzenta.
2. **A licença é viral por versão e por cópia.** _"All copies of the original and
   modified Licensed Work, and derivative works of the Licensed Work, are subject
   to this License."_ Um derivado do kernel carrega a BUSL junto.
3. **A violação termina o direito retroativamente.** _"Any use of the Licensed
   Work in violation of this License will automatically terminate your rights
   under this License for the current and all other versions."_

**Change Date: 2029-01-01** — nessa data (ou no 4º aniversário da primeira
distribuição pública de cada versão, o que vier antes) as partes BUSL _daquelas
versões_ passam a Apache-2.0 e ficariam utilizáveis. Isso é daqui a ~2,5 anos,
aplica-se versão a versão, e é uma base ruim para planejamento de produto.

### 2.3 O bloqueio absoluto: os componentes proprietários

`legal/OFFICIAL-COMPONENTS.md` é _"All rights reserved"_. Não é source-available
com ressalvas — é fechado, com o código à vista.

A Seção 3 proíbe expressamente: `(a)` copiar, modificar, traduzir ou criar obras
derivadas; `(b)` distribuir, sublicenciar, vender, alugar ou disponibilizar a
terceiros, isolado ou como parte de outro produto; `(c)` remover ou contornar
qualquer verificação de licença, medição de uso ou _feature gating_; `(d)` usar
para prestar serviço gerenciado a terceiros; `(e)` remover avisos de propriedade.

A Seção 2(b) permite copiar _"solely as reasonably necessary to install, run,
back up, test, containerize, mirror internally, and deploy them as part of a
permitted Celerp Instance"_ — copiar para operar o Celerp, não para derivar um
produto dele.

A Seção 3a impõe atribuição **não removível**: a marca _"Powered by Celerp"_ em
toda saída visível ao usuário (faturas, pedidos, orçamentos, recibos, notas de
crédito, relatórios, PDFs, exportações) não pode ser removida, ocultada ou
substituída sem acordo escrito assinado.

**O que isso alcança:** `ui/` inteira (52.359 linhas — toda a interface, todo o
`api_client`, todos os componentes), `celerp/output/` (toda a geração de PDF e
documentos), `celerp/ai/`, `celerp/gateway/`, `celerp/session_gate.py`, os módulos
`celerp-ai`, `celerp-backup`, `celerp-connectors`, e `tests/` (96.364 linhas).

**Consequência prática:** a camada que mais custa tempo em um ERP — interface,
tabelas, formulários, impressão de documentos — é justamente a que tem zero
aproveitamento. E a suíte de testes também.

### 2.4 Os módulos MIT: permitido, mas desaconselhado

Dez módulos são MIT (25.715 linhas de produto). MIT permite uso comercial,
modificação, sublicenciamento e venda em produto proprietário, com uma única
obrigação: manter o aviso de copyright e o texto da licença.

Tecnicamente, portanto, o Nexora **poderia** incorporar `celerp-inventory`,
`celerp-docs`, `celerp-accounting` etc. **Recomendo não fazer isso**, por quatro
razões concretas:

1. **Não funcionam sozinhos.** Todos importam `celerp.*` intensivamente — o kernel
   BUSL. `celerp-accounting` faz 6 imports de `ui/` (proprietário),
   `celerp-docs` faz 2, `celerp-labels` faz 1. Portar um módulo significa
   reescrever suas dependências — que são exatamente as partes bloqueadas.
2. **Carregam o modelo de dados que queremos abandonar.** São construídos sobre
   projeções JSON sem FK e sem índice (§3.3). O Nexora precisa de esquema
   relacional normalizado (§4 do briefing exige FK, constraints, integridade
   referencial). Portar o módulo é portar a decisão errada.
3. **Arrastam `Copyright (c) 2026 Noah Severs` para dentro do produto comercial**
   — permanentemente, em `THIRD_PARTY_LICENSES.md` e nos headers.
4. **Contaminam a defesa de criação independente.** Ter código Celerp na árvore
   enquanto se escreve o Nexora torna difícil sustentar que o resultado foi
   desenvolvido de forma independente, caso isso seja questionado.

O custo de reescrever 25,7k linhas em stack própria é menor do que o custo de
portá-las para fora de um kernel que não podemos usar. **Reescrever é mais barato
e mais seguro.**

### 2.5 Marcas

`legal/TRADEMARK.md` é independente das licenças de código. Proíbe usar o nome
"Celerp" ou logo como nome/branding de produto, serviço, fork ou derivado, e
proíbe registrar marca ou domínio confundível. Isso é compatível com o Nexora ter
identidade própria — desde que não haja qualquer referência a Celerp no produto,
no marketing ou no domínio.

### 2.6 O estado atual do repositório é um problema

`caiquetf/NEXORA-ERP` é hoje uma cópia integral do Celerp — incluindo ~60.000
linhas de código _all rights reserved_ e 96.000 linhas de testes proprietários —
em um repositório cujo nome declara a intenção de ser um produto concorrente.

Isso não se enquadra no uso operacional permitido pela Seção 2(b) da licença
proprietária. A busca pública do GitHub não indexa o repositório, o que é
consistente com ele ser privado — **confirme que é privado**; se for público, o
problema é significativamente maior.

**Decidido em 2026-08-18: repositório novo e limpo.** Ações, nesta ordem:

1. Confirmar que `caiquetf/NEXORA-ERP` é privado.
2. **Não desenvolver o Nexora nesta árvore.** Criar repositório novo e limpo.
3. Manter esta cópia, se necessário, apenas enquanto durar a fase de estudo — em
   repositório privado separado, com nome que não sugira produto (ex.:
   `estudo-referencias-erp`), e removê-la ao final.
4. Adotar disciplina de sala limpa: a especificação escrita (estes documentos) é
   a ponte. Implementar o Nexora a partir da especificação, **sem a fonte do
   Celerp aberta ao lado**.
5. Registrar em `THIRD_PARTY_LICENSES.md` que o Celerp foi referência
   arquitetural e que nenhum código foi incorporado.

Isso não é excesso de zelo: é a diferença entre "estudamos um concorrente e
implementamos nossa solução" (legítimo — direito autoral protege expressão, não
ideias) e "derivamos nosso produto do código dele" (o que a BUSL e a licença
proprietária proíbem expressamente).

---

## 3. Análise técnica

### 3.1 Estrutura e escala

1.111 arquivos, ~239k linhas de Python. Dois processos: API FastAPI (porta 8000)
e UI FastHTML (porta 8080) que consome a API por HTTP via `ui/api_client.py`.

```
celerp/            kernel BUSL — eventos, projeções, auth, módulos, migrations   32k
default_modules/   14 módulos de negócio                                         50k
ui/                interface FastHTML + cliente HTTP da API (proprietário)       54k
tests/             ~3.800 testes (proprietário)                                 100k
electron/          empacotamento desktop + PostgreSQL embarcado                 2,5k
```

### 3.2 Event sourcing — o núcleo

`ledger` é append-only; `projections` materializa o estado como JSON com PK
`(company_id, entity_id)`. Três detalhes que valem estudo:

- **Idempotência por empresa** (`celerp/models/ledger.py:26`): constraint
  `(company_id, idempotency_key)`, não global — empresas distintas reutilizam
  números de documento legitimamente.
- **SAVEPOINT no dedup** (`celerp/events/engine.py:130`): a colisão de
  idempotência faz rollback só do próprio insert, não da transação do chamador.
  Sem isso, um `doc.finalized` seguido de lançamento contábil automático perderia
  o primeiro.
- **`SELECT ... FOR UPDATE` + `populate_existing`** (`celerp/projections/engine.py:95`):
  serializa eventos concorrentes na mesma entidade e força releitura por cima do
  _identity map_ do SQLAlchemy.

Os três são padrões corretos e devem ser replicados — no _ledger de movimentos_
do Nexora, não no modelo inteiro (§3.3).

### 3.3 O erro estrutural: projeções JSON como modelo primário

Todo o estado de negócio vive em uma coluna JSON, sem foreign key, sem constraint,
sem índice por campo. As consequências aparecem no código:

**`GET /items`** (`default_modules/celerp-inventory/celerp_inventory/routes.py:587`)
carrega **todos** os itens da empresa em memória, roda `flatten_item()` em cada
um, aplica ~15 filtros como list comprehensions em Python, e só então pagina, na
linha 779: `result[offset: offset + limit]`.

O próprio repositório reconhece o problema. `tests/test_performance.py` captura o
SQL emitido e exige `WHERE` + `LIMIT` — mas cobre apenas documentos.
`list_docs` (`celerp-docs/routes.py:437`) faz certo, empurrando filtros para
`WHERE state->>'...'`. Itens não. A assimetria está no código, testada de um lado
só.

Existe um único índice relevante em `projections`: `(company_id, entity_type)`.
Nenhum índice de expressão sobre os campos do JSON.

**Para o Nexora isso é decisivo.** O briefing (§54) exige suportar centenas de
milhares de produtos, e (§20) exige FK, constraints e integridade referencial —
que projeção JSON não entrega por construção. **Não replicar este modelo.**

### 3.4 Sistema de módulos — o ponto mais forte

É a parte que mais vale estudar, e o briefing (§40) pede exatamente isso.

**Manifesto declarativo.** Cada módulo expõe `PLUGIN_MANIFEST` em seu
`__init__.py`: nome, versão, display name, licença, `api_routes`, `ui_routes`,
`depends_on`, `soft_depends`, `slots`, `migrations`, `default_enabled`.

**Slots — pontos de extensão nomeados** (`celerp/modules/slots.py`). O core declara
os pontos, os módulos preenchem, e o core nunca conhece o módulo:
`nav`, `settings_tab`, `bulk_action`, `item_action`, `doc_action`,
`dashboard_widget`, `import_adapter`, `category_schema`, `projection_handler`,
`on_company_created`. Cada contribuição é um dict; o loader injeta `_module`.
Há duas variantes de disparo: `fire_lifecycle` (engole exceção, hook não derruba
boot) e `fire_lifecycle_strict` (propaga `HTTPException`, hook pode bloquear a ação).

**Fronteira de licença aplicada em código** (`celerp/modules/loader.py`). O loader
faz varredura AST dos imports e **rejeita** módulos de terceiros que importem
internals BSL: `celerp.session_gate`, `celerp.ai.service`, `celerp.ai.quota`,
`celerp.gateway`, `celerp.connectors`. O erro nomeia a violação e aponta a
alternativa sancionada (`celerp.modules.api`). Isso é engenharia de modelo de
negócio, não só de software — e o Nexora precisa do equivalente.

**Confiança first-party por hash.** `default_modules/first_party.lock.json` guarda
SHA-256 de cada módulo oficial. O CI regenera e falha se divergir (job
`lockfile`). Módulo oficial adulterado deixa de ser tratado como confiável.

**Migrations por módulo.** `celerp/modules/migrations_runner.py` aplica migrations
do módulo antes de importá-lo, sob advisory lock compartilhado, com `lock_timeout`
e `statement_timeout`. Falha em módulo de terceiros derruba só aquele módulo do
boot; falha em first-party propaga.

**Limitação:** ativar/desativar módulo exige restart do processo. A UI mostra
banner de "restart necessário". Aceitável para desktop, ruim para servidor.

### 3.5 Banco e migrations

PostgreSQL, SQLAlchemy 2.0 async, Alembic. **35 migrations, head único**
(`b3c4d5e6f7a8`) — sem branches órfãs, o que é sinal de disciplina.
Há auto-stamp para bases pré-existentes e reconciliação de dados pós-migração
(`celerp/migrations/_data_reconcile.py`).

Tabelas relacionais de verdade existem só onde o schema é estável: `accounts`,
`bank_accounts`, `reconciliation_sessions`, `bank_statement_lines` — com `Numeric(20,4)`.
Todo o resto é projeção JSON.

### 3.6 API

379 endpoints. FastAPI com Pydantic. **Sem versionamento de rota** (`/items`, não
`/api/v1/items`) e **OpenAPI desligado por padrão** (`expose_openapi_schema: bool = False`)
— produção não publica o formato da API. Para o Nexora, cujo briefing (§17) trata a
API REST como camada fundamental para PDV, e-commerce, marketplace e WhatsApp,
ambas as decisões devem ser invertidas.

### 3.7 Autenticação

JWT HS256 com claims `sub`, `email`, `company_id`, `role`, `jti`, `snonce`,
`modules`. Refresh token separado. Senhas com `pbkdf2_sha256` via passlib.

Dois pontos que valem copiar como conceito:

- **`snonce` (session nonce)**: nonce por usuário no banco; logout ou login
  forçado incrementa e invalida todos os tokens anteriores. Resolve revogação de
  JWT sem lista negra.
- **Refresh deslizante**: `SlidingTokenRefreshMiddleware` reemite o token na
  metade da vida e devolve em `X-Refreshed-Token`, reusando o mesmo `jti`.

**Ponto fraco:** os `modules` vão embutidos no JWT para a UI filtrar o menu. É
cache de autorização com TTL de até 24h — revogar um módulo não tem efeito
imediato. O Nexora não deve embutir direito de licença em token.

### 3.8 Permissões — modelo a copiar conceitualmente

`celerp/services/permissions.py` é a melhor peça de design do repositório depois
do módulo monetário:

- Registro **fechado** de 33 permissões (`is_permission_key()` valida qualquer
  chave vinda de manifesto de módulo antes de chegar às superfícies de gate).
- Cada papel é concedido **independentemente** — pertencer a `admin` não implica
  as permissões de `manager`. Elimina a classe de bug "hierarquia implícita".
- `floor_role`: piso por permissão, aplicado **na leitura**, não só ao salvar —
  override legado ou editado à mão nunca desce abaixo do piso.
- Permissões fixas (`manage_permissions`, `manage_company_lifecycle`,
  `manage_billing`) nunca consultam overrides — nenhum `role_grants` forjado
  amplia permissão de owner.
- Falha fechada: papel desconhecido não está em conjunto nenhum.

### 3.9 Dinheiro — modelo a copiar conceitualmente

`celerp/services/money.py`: `Decimal` + `ROUND_HALF_UP`, casas decimais por
ISO 4217 (JPY 0, KWD 3, CLF 4), separação explícita entre **rate** (preço
unitário, +4 casas de folga) e **amount** (total, arredondado à moeda), taxa de
câmbio com 12 casas, e `unit_price_from_total()` que deriva o preço unitário com o
**menor** número de casas que ainda reconcilia com o total digitado.

**O defeito:** o valor final é persistido como `float` dentro do JSON da projeção
(`to_stored_float()`). A disciplina toda existe em memória e se perde no banco.
O Nexora deve manter a disciplina **e** persistir em `NUMERIC`.

### 3.10 Segurança

**Bom:** zero `eval`/`exec`/`pickle.loads`/`shell=True`; zero segredos em código;
apenas 5 usos de `text(f"...")`, todos com constantes internas (sem injeção SQL);
CSP + `X-Frame-Options: DENY` + nosniff; isolamento multiempresa consistente
(nenhuma query de `Projection`/`LedgerEntry` fora de teste sem escopo de
`company_id`); teste de higiene XSS com _guard_ de grep proibindo
`hx_vals=f"..."`.

**Ruim — três achados concretos:**

1. **API interna exposta na LAN.** `celerp/cli.py:1100`:
   `_api_host = "127.0.0.1" if cfg.get("server", {}).get("headless") else "0.0.0.0"`.
   `headless` só é setado por `init --no-start`. No caminho padrão
   (`pip install celerp && celerp init`) a API sobe em `0.0.0.0:8000`, apesar de
   `celerp/main.py:51` comentar _"this port is internal"_. No Electron ambos os
   processos ficam em `127.0.0.1`, então a exposição é específica do caminho
   servidor — exatamente o cenário "teammates connect over the LAN" do README.
2. **Endpoints sem autenticação nessa porta:** `POST /restart`
   (`celerp/routers/system.py:45`) derruba o processo com SIGTERM — DoS trivial;
   `POST /settings/cloud-apply-token` (`routers/health.py:344`) grava
   `gateway_token` e `public_url` persistidos em `config.toml`; mais
   `cloud-accept-tos`, `cloud-send-otp`, `cloud-claim`, `account-signup`,
   `cloud-instance-id`.
3. **Rate limiting em 3 endpoints apenas** (`routers/auth.py:196,226,365`).
   O restante da API não tem limite.

Menor, mas relevante: `factory_reset` (`routers/system.py:70`) faz `TRUNCATE` em
18 tabelas e `DELETE FROM users` **sem filtro de empresa**, em um produto que
anuncia multiempresa.

### 3.11 Testes

~3.800 testes. CI com 6 shards unitários (pytest-split) + 3 shards de browser
(Playwright) + matriz de PostgreSQL embarcado em 6 combinações de SO/versão +
testes Electron + gate de lockfile, agregados em um único check obrigatório.
Padrão alto.

**Lacunas:** nenhum linter, formatter ou type checker — sem `ruff`, `flake8`,
`black`, `isort` ou `mypy` no `pyproject.toml`, no CI ou no CONTRIBUTING, apesar
do pacote publicar `py.typed`. E `tests/test_ui.py` tem 19.481 linhas.

### 3.12 Instalação, atualização e backup

**Instalação:** `celerp init` provisiona banco, roda migrations e sobe os
servidores; PostgreSQL 17 embarcado via wheel `celerp-postgres` quando não há
servidor externo. Desktop via Electron com PostgreSQL embutido.
**Não há Docker nem docker-compose no repositório** — decisão coerente com o alvo
desktop, incoerente com o alvo servidor do Nexora.

**Atualização:** `celerp upgrade` = `pip install --upgrade` + migrate. Releases
por tag `v*`, build de binários em 3 plataformas com SHA256 fixado das
dependências nativas. Sem assinatura de artefato verificada pelo instalador.

**Backup:** `.celerp-backup` (pg_dump + anexos), criptografia AES-256 opcional,
agendador diário, e um detalhe correto — `emit_event` recusa escrita com HTTP 503
enquanto o backup roda (`celerp/events/engine.py:115`), garantindo ponto
consistente.

**Doctor:** `celerp/routers/doctor.py` — 7 verificações de integridade (lançamentos
faltantes/duplicados, projeções órfãs/divergentes, partidas desbalanceadas) com
dry-run e reparo. Raro e valioso; o Nexora deve ter o equivalente.

### 3.13 Documentação

`README.md` + `CONTRIBUTING.md` apenas; `docs/` contém só press kit. A documentação
de desenvolvimento e de criação de módulos vive fora do repositório, no site.

Três afirmações estão desatualizadas e quebram na primeira tentativa de quem
chega: `README.md:129` e `CONTRIBUTING.md:160` dizem que os testes usam SQLite
in-memory sem necessidade de Postgres, e `.env.production.example:19` oferece
SQLite como opção de banco. Nenhuma é verdade — `conftest.py:33` provisiona
PostgreSQL via testcontainers, o CI roda `postgres:16-alpine`, `aiosqlite` não
está nas dependências, e o código usa `pg_notify`, advisory locks e
`TRUNCATE ... RESTART IDENTITY CASCADE`.

### 3.14 Qualidade de código

Comentários explicam **por que**, não **o quê**, e vários citam o bug concreto que
motivou a linha (`pyproject.toml:24`, `:96`; `money.py:104`). **Apenas 3 marcadores
TODO/FIXME em todo o repositório.** Este é o hábito cultural mais valioso do
Celerp e deve ser adotado no Nexora.

**Contraponto:** arquivos gigantes. `tests/test_ui.py` 19.481 linhas;
`ui/routes/documents.py` 8.990 (53 definições — média de 170 linhas por função);
`ui/routes/inventory.py` 7.796; `celerp-inventory/routes.py` 167 KB;
`celerp-accounting/routes.py` 160 KB. E `routers/health.py` tem 749 linhas com 21
endpoints, dos quais 17 são cloud/billing/OTP/signup — não health.

---

## 4. Quadro comparativo e decisões

| Característica              | Celerp                                                                   | Nexora                                                                     | Decisão                        | Justificativa                                                                                                                                                                        |
| --------------------------- | ------------------------------------------------------------------------ | -------------------------------------------------------------------------- | ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Frontend**                | FastHTML + HTMX, SSR, proprietário (52k linhas)                          | Next.js + React + TypeScript + Tailwind                                    | **Desenvolver do zero**        | Camada 100% proprietária, zero reuso legal. FastHTML é produtivo mas nicho; Next.js dá PWA, mobile e ecossistema de componentes (§18, §49)                                           |
| **Backend**                 | Python + FastAPI, 2 processos (API 8000 + UI 8080)                       | NestJS + TypeScript, processo único                                        | **Substituir**                 | Kernel é BUSL. NestJS tem módulos, DI e guards como conceito de primeira classe — mapeia 1:1 no monólito modular (§4)                                                                |
| **Banco**                   | PostgreSQL + projeções JSON sem FK/índice                                | PostgreSQL relacional normalizado + ledger append-only para movimentos     | **Melhorar**                   | Briefing exige FK, constraints e integridade (§20) e centenas de milhares de produtos (§54). Projeção JSON não entrega nenhum dos dois (§3.3)                                        |
| **ORM**                     | SQLAlchemy 2.0 async + Alembic                                           | Drizzle ORM (alt.: MikroORM)                                               | **Substituir**                 | Schema por módulo em arquivos separados + migrations SQL revisáveis. Prisma tem schema único — incompatível com módulos donos das próprias tabelas                                   |
| **Event sourcing**          | Modelo primário de tudo                                                  | Apenas ledger contábil e movimentação de estoque                           | **Melhorar (adoção seletiva)** | Onde imutabilidade e auditoria são requisito real, event sourcing é certo. Como modelo universal, custa performance sem entregar integridade                                         |
| **API**                     | 379 endpoints, sem versionamento, OpenAPI off                            | REST versionada `/api/v1`, OpenAPI sempre ativo                            | **Melhorar**                   | Briefing trata a API como camada fundamental para PDV, e-commerce e integrações (§17)                                                                                                |
| **Autenticação**            | JWT HS256 + refresh + `snonce` + sliding refresh                         | JWT RS256/EdDSA + refresh rotativo + nonce de sessão                       | **Melhorar**                   | Conceito de `snonce` é excelente e será replicado. Assimétrico permite verificação em serviços futuros sem compartilhar segredo. **Não** embutir módulos licenciados no token (§3.7) |
| **Permissões**              | Registro fechado, papéis independentes, `floor_role`                     | Mesmo modelo, reimplementado, com escopo por filial                        | **Melhorar (conceito)**        | Melhor design do repositório. Reimplementar em TS, acrescentando escopo empresa/filial (§26)                                                                                         |
| **Dinheiro**                | Decimal disciplinado, mas persistido como float em JSON                  | decimal.js + colunas `NUMERIC(18,6)`                                       | **Melhorar (conceito)**        | Disciplina de arredondamento excelente; persistência errada. Corrigir a persistência                                                                                                 |
| **Módulos**                 | Manifesto + slots + AST guard + lock de hash                             | Mesmo modelo, com ativação sem restart                                     | **Melhorar (conceito)**        | Melhor peça de arquitetura do Celerp. O AST guard vira validador de fronteira core/módulo                                                                                            |
| **Licenciamento**           | Relay online + JWT ES256 lifetime offline                                | Ed25519 offline + servidor próprio + carência                              | **Melhorar**                   | Chave pública embarcada e privada offline é o padrão correto. Estender: degradação para somente-leitura, nunca destruição (§2, §11)                                                  |
| **Docker**                  | Inexistente                                                              | Docker + Compose + Nginx como forma primária de entrega                    | **Desenvolver do zero**        | Alvo do Celerp é desktop; do Nexora é servidor on-premise (§21)                                                                                                                      |
| **Instalação**              | `celerp init` + PostgreSQL embarcado + Electron                          | Instalador/assistente sobre Compose                                        | **Desenvolver do zero**        | PostgreSQL embarcado é ótimo para desktop, inadequado para servidor de empresa                                                                                                       |
| **Atualização**             | `pip upgrade` + migrate, sem assinatura verificada                       | Releases assinadas, verificação no instalador, backup pré-update, rollback | **Melhorar**                   | §16 e §23 exigem verificação de origem, integridade e rollback                                                                                                                       |
| **Backup**                  | pg_dump + anexos, AES-256, agendador, escrita bloqueada durante backup   | Mesmo conceito + verificação de restauração                                | **Melhorar (conceito)**        | Bloquear escrita durante backup é correto e será replicado. Acrescentar teste real de restauração (§22)                                                                              |
| **Doctor / integridade**    | 7 checagens com dry-run e reparo                                         | Equivalente desde o início                                                 | **Manter (conceito)**          | Diferencial real de suporte em produto on-premise                                                                                                                                    |
| **Testes**                  | ~3.800, CI em shards, browser, matriz de SO                              | Mesmo rigor + lint + type check + E2E                                      | **Melhorar**                   | Estrutura de CI é referência. Falta linter e type checker (§3.11)                                                                                                                    |
| **Licença**                 | BUSL + MIT + proprietária                                                | Proprietária, repositório privado                                          | **Desenvolver do zero**        | Não há caminho legal para derivar (§2)                                                                                                                                               |
| **Extensibilidade**         | Módulos de terceiros, marketplace, licença por módulo                    | Mesmo modelo desde o início                                                | **Melhorar (conceito)**        | Alinha com o modelo comercial do Nexora (§3)                                                                                                                                         |
| **Documentação**            | README + CONTRIBUTING; `docs/` só press kit; 3 afirmações desatualizadas | `docs/` como parte do produto, verificada em CI                            | **Melhorar**                   | §38 trata documentação como parte do produto                                                                                                                                         |
| **Qualidade de comentário** | Excepcional — explica o porquê, 3 TODOs no repo todo                     | Mesmo padrão                                                               | **Manter (cultura)**           | Hábito mais valioso do Celerp                                                                                                                                                        |

---

## 5. O que levamos do Celerp

Conhecimento, não código. Em ordem de valor:

1. **Manifesto + slots** como forma de o core não conhecer os módulos.
2. **Validação da fronteira core/módulo em código**, não em documento.
3. **Lock de hash dos módulos oficiais**, verificado no CI.
4. **Registro fechado de permissões**, papéis independentes, piso por permissão
   aplicado na leitura.
5. **Nonce de sessão** para revogação de JWT sem lista negra.
6. **Disciplina monetária**: Decimal em toda operação, casas por moeda, taxa
   separada de valor.
7. **Idempotência por empresa** e savepoint no dedup.
8. **Bloqueio de escrita durante backup** para garantir ponto consistente.
9. **Doctor** como ferramenta de integridade de primeira classe.
10. **Comentário que explica o porquê**, e disciplina de não deixar TODO no código.

## 6. O que fazemos diferente

1. **Esquema relacional normalizado** com FK, constraint e índice — não projeção JSON.
2. **Event sourcing seletivo**: ledger contábil e movimentação de estoque; o resto relacional.
3. **Dinheiro em `NUMERIC`**, não float.
4. **API versionada com OpenAPI sempre ativo.**
5. **Licença nunca no token** — verificação no backend a cada requisição, com cache curto e invalidável.
6. **Docker/Compose como entrega primária.**
7. **Releases assinadas e verificadas no instalador.**
8. **Linter + type check + E2E no CI desde o commit 1.**
9. **Ativação de módulo sem restart.**
10. **Limite de tamanho de arquivo e de função revisado em code review.**
