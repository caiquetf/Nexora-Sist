# NEXORA ERP

Plataforma ERP modular, on-premise, para pequenas e médias empresas.

> **Repositório privado e proprietário.** Ver `LICENSE` e `LICENSING.md`.

---

## O que é

Um ERP que roda no servidor do cliente. Os dados operacionais ficam no ambiente
do cliente e pertencem a ele — em qualquer circunstância, inclusive licença
vencida. O produto é vendido como um núcleo mais os módulos que cada cliente
contrata.

- **Monólito modular** — um processo, um banco, domínios separados por fronteira
  verificada em CI. Não é microserviço, e isso é uma decisão, não uma etapa.
- **Licenciamento assinado** — verificação offline por Ed25519, aplicada no
  backend. Módulo não contratado responde 403, não fica apenas escondido no menu.
- **API REST versionada** — a mesma API atende a interface web, e depois PDV,
  e-commerce, marketplace e integrações.

## Estado atual

**Fases 0 a 10 concluídas.** Seis módulos de negócio de pé, sobre a fundação
abaixo:

- **Cadastros (`registry`)** — clientes e fornecedores (PF/PJ/estrangeiro, com
  validação de CPF e do CNPJ alfanumérico), produtos com código de barras,
  categorias hierárquicas, unidades e conversão, e importação de catálogo por
  CSV com mapeamento de colunas, ensaio, idempotência por código e relatório de
  erro por linha. Listagem filtrada em poucos milissegundos com 200 mil
  produtos, com a Row Level Security de pé.

- **Estoque (`inventory`)** — depósitos por filial; livro de movimentos
  append-only garantido pelo banco; saldo derivado e materializado por gatilho,
  com custo médio ponderado; transferência entre depósitos em duas pernas e uma
  transação; política de saldo negativo por depósito; inventário com contagem,
  divergência e ajuste pelo livro; mínimo e máximo com alerta de reposição; e a
  rotina de reconciliação que compara saldo e livro.

- **Vendas (`sales`)** — orçamento, pedido e venda no mesmo documento, com
  máquina de estados explícita e transições auditadas; duas numerações sem
  lacuna; preço congelado no documento; desconto, acréscimo, frete e comissão;
  reserva derivada dos pedidos confirmados; baixa e devolução de estoque pela
  porta do módulo de Estoque. As telas — lista com filtro por situação, ficha
  com itens e trilha de transições, e o orçamento com itens — operáveis em
  360px, com o caminho inteiro coberto no navegador. Orçamento rápido para o
  WhatsApp (nome e telefone bastam), folha para imprimir ou salvar em PDF com
  as formas de pagamento, e o orçamento puxado no caixa.

- **Financeiro (`finance`)** — plano de contas hierárquico com natureza e lado
  normal, centros de custo, e o razão de **partidas dobradas garantido pelo
  banco**: débito igual a crédito por constraint diferida conferida no commit,
  razão append-only (corrigir é estornar), e balancete que fecha em zero em
  qualquer recorte — período, filial, centro de custo, subárvore do plano.
  Contas a pagar e a receber com baixa total e parcial, contas bancárias, e a
  regra que amarra tudo: **título e baixa só existem com o lançamento no
  razão**, na mesma transação — o contas a receber e o balancete não podem
  divergir porque são o mesmo fato. Fluxo de caixa realizado e previsto,
  conciliação bancária por OFX e CSV, e um `doctor` que procura o que não
  deveria existir.

- **Compras (`purchases`)** — cotação e pedido no mesmo documento; recebimento
  em tabela própria, porque a venda sai de uma vez e a compra chega em remessas;
  rateio de frete, seguro e despesa pelo método do maior resto, com a soma
  fechando exatamente; **custo de aquisição** por linha, que é o que entra no
  estoque e forma o custo médio — o preço do fornecedor sozinho faria o frete
  desaparecer do custo e a margem de cada venda parecer melhor do que é;
  condição de pagamento `"30/60/90"` gerando uma parcela por prazo; e título a
  pagar por recebimento, porque promessa não é dívida.

- **PDV (`pos`)** — terminal como cadastro (duas gavetas no mesmo balcão são
  dois caixas); sessão de caixa com fundo de troco contado na abertura e gaveta
  contada no fechamento, **uma aberta por terminal garantido por índice único
  parcial**; sangria e suprimento com motivo obrigatório; venda rápida pelo
  código bipado, com múltiplas formas de pagamento, troco e impressão do cupom.
  O PDV **não guarda venda própria**: a venda de balcão é uma venda, criada no
  módulo de Vendas por porta — e o troco sai da gaveta sem ser sangria, que é a
  linha que faz o turno fechar. Venda em espera (o cliente foi buscar o que
  esqueceu e o caixa atende o próximo), monitor do turno com o que entrou por
  forma de pagamento, troca no caixa (o que voltou abate a venda ou vira
  crédito na loja) e conta do cliente com crédito e crediário de limite
  liberado — `modules/pos/README.md` tem as teclas e as regras.

- **Central de Licenças (`central`)** — para quem **vende** o NEXORA, e
  licenciada só ao fabricante: clientes, planos (módulos, limites, prazo e
  preço), computadores pelo código de instalação, emissão de licença e
  cobranças com baixa. A licença é montada pelo servidor e **assinada no
  navegador**, com a chave escolhida no disco e nunca enviada; o servidor só
  grava o que confere com a chave pública embutida, num livro append-only.
  Ver `LICENSING.md` §8.1.

- **Fiscal (`fiscal`)** — NF-e a partir de uma venda: CFOP conferido contra o que
  a operação **é**, CST ou CSOSN conforme o regime, e o cálculo de ICMS, FCP, ST,
  IPI, PIS, COFINS e DIFAL a partir de uma regra tributária cuja precedência é
  decidida **no banco**, não em JavaScript. A regra que desenha o resto: **o
  número não volta** — rejeitada, denegada ou cancelada, a nota fica com o número
  que recebeu, e a lacuna só existe com inutilização registrada. A emissão em si
  não é escrita em Node: vive num **sidecar** com o certificado A1 num volume só
  dele (`ARCHITECTURE.md` §2.3), e ausência de resposta da SEFAZ **nunca** vira
  falha — vira `indeterminado`, porque ler o silêncio como falha é o que duplica
  nota. O sidecar ainda não existe; sem ele, transmitir responde
  `indeterminado`.

- **Loja (`ecommerce`)** — catálogo publicável por canal, vitrine pública e o
  pedido que chega de fora. O que se anuncia **nunca é o saldo**: é o saldo menos
  o que já está prometido, incluindo o pedido recebido que ainda não virou venda
  — o termo que falta nas implementações ingênuas, e a janela em que a loja vende
  a mesma peça duas vezes. O pedido não vira venda sozinho: `recebido` é onde ele
  pode ser examinado antes de baixar estoque e gerar título, e o aceite o cria no
  módulo de Vendas, por porta. A idempotência do webhook é um **índice único**, e
  não uma leitura seguida de escrita, que duas entregas simultâneas atravessam
  juntas.

A fundação:

- **Kernel** — empresas e filiais, usuários, autenticação (Argon2id, tokens
  EdDSA, refresh rotativo com detecção de reuso, nonce de sessão), RBAC com
  catálogo fechado, auditoria, numeração sem lacuna, aritmética monetária
  decimal.
- **Isolamento multiempresa em duas barreiras** — escopo no tipo (`ScopedDb`) e
  Row Level Security no PostgreSQL, com a aplicação rodando por um papel que não
  contorna policy.
- **Sistema de módulos** — manifesto validado, resolução topológica de
  dependências, slots, ativação por empresa sem restart, migrations por módulo.
- **Instalação** — rota de bootstrap que cria a primeira empresa e o primeiro
  owner, e se fecha assim que existe um usuário.
- **Licenciamento** — identidade da instalação, licença assinada em Ed25519
  verificada offline, dois modelos de cobrança (assinatura degrada em três
  estágios; perpétua nunca degrada), gate de estado que jamais bloqueia leitura,
  exportação ou backup, heartbeat opcional e tolerante a falha, e emissor offline.
- **Operação** — migrations com checksum aplicadas por um processo próprio,
  OpenAPI, log estruturado com correlação, CI completo.

- **Instalação Windows** — para a loja com um computador no balcão: instalador
  `.exe`, ícone na área de trabalho e janela própria, com banco, API e telas
  como serviços do Windows que sobem com a máquina. Sem Docker e sem terminal
  para quem usa. Ver [`desktop/windows/README.md`](desktop/windows/README.md).

Roadmap das 17 fases em [`ROADMAP.md`](ROADMAP.md).

## Documentação

| Documento                                            | O que responde                                                                          |
| ---------------------------------------------------- | --------------------------------------------------------------------------------------- |
| [`ARCHITECTURE.md`](ARCHITECTURE.md)                 | Stack, topologia, kernel, modelo de dados, API, riscos                                  |
| [`MODULE_SYSTEM.md`](MODULE_SYSTEM.md)               | Como um módulo é declarado, ativado, licenciado e isolado                               |
| [`LICENSING.md`](LICENSING.md)                       | Licença assinada, edições, expiração, limites honestos da proteção                      |
| [`SECURITY.md`](SECURITY.md)                         | Modelo de ameaça, controles, o que proteção de código realmente entrega                 |
| [`ROADMAP.md`](ROADMAP.md)                           | As 17 fases, com marcos e prazos aproximados                                            |
| [`THIRD_PARTY_LICENSES.md`](THIRD_PARTY_LICENSES.md) | Política de licenças de dependência                                                     |
| [`BRAND_SYSTEM.md`](BRAND_SYSTEM.md)                 | Identidade visual, tokens de design, contraste verificado                               |
| [`INSTALL.md`](INSTALL.md)                           | Instalação no servidor do cliente, e o que o instalador verifica                        |
| [`BACKUP.md`](BACKUP.md)                             | Backup cifrado, verificação, restauração e exportação dos dados                         |
| [`CELERP_ANALYSIS.md`](CELERP_ANALYSIS.md)           | Análise do Celerp como referência arquitetural, e por que nenhum código dele entra aqui |

## Desenvolvimento

Requisitos: Node 22+, pnpm 10+, Docker.

```bash
pnpm install
cp .env.example .env
docker compose up          # postgres + api + web
```

Interface em http://localhost:3000, API em http://localhost:3001/api/v1/health.

### O banco de desenvolvimento usa os MESMOS dois papeis de producao

`nexora_owner` aplica as migrations, `nexora_app` e por onde a aplicacao
conecta, e **nenhum dos dois e superusuario**. (O terceiro, `nexora_backup`, so
le e e o unico com `BYPASSRLS`: ver `BACKUP.md` §7.) Nao e zelo excessivo: superusuario
ignora toda policy de Row Level Security **em silencio**, entao desenvolver como
superusuario e desenvolver com a segunda barreira do isolamento multiempresa
desligada — e um defeito que devolveria zero linhas em producao funcionaria
perfeitamente na sua maquina.

Ate a Fase 12 este compose conectava como superusuario. Se o seu volume do
Postgres foi criado antes disso, os papeis nao existem nele — o script que os
cria so roda na primeira subida do volume:

```bash
docker compose down -v     # apaga o banco de desenvolvimento
docker compose up
```

### No Windows

Rode tudo dentro do **WSL2**, e nao no PowerShell: o instalador e os scripts de
apoio sao shell POSIX. O caminho:

1. **WSL2 + Ubuntu** — `wsl --install -d Ubuntu` num PowerShell de administrador,
   e reinicie.
2. **Docker Desktop** com a integracao WSL2 ligada (Settings > Resources > WSL
   integration > marque a Ubuntu).
3. **Clone o repositorio dentro do WSL**, em `~/`, e **nao** em `/mnt/c/...`. O
   sistema de arquivos montado do Windows e ordens de grandeza mais lento para
   `node_modules`, e o `watch` do Next perde eventos nele.
4. Node 22 e pnpm dentro da Ubuntu:
   ```bash
   curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash - && sudo apt install -y nodejs
   corepack enable && corepack prepare pnpm@latest --activate
   ```

A interface continua em http://localhost:3000 pelo navegador do Windows: o WSL2
publica as portas no host.

### Loop rapido: so o banco em contêiner

`docker compose up` reconstroi a imagem a cada mudanca de codigo, o que e lento
para iterar. Para desenvolver de verdade, deixe apenas o Postgres no contêiner e
rode a aplicacao direto:

```bash
docker compose up -d postgres
pnpm build                                    # so na primeira vez
node apps/api/dist/migrate.js                 # aplica as migrations
pnpm dev                                      # API e interface, com recarga
```

Mudou o codigo, a pagina recarrega. `pnpm nexora:demo` popula os dados de
demonstracao e `pnpm nexora:conferir` confere se os numeros batem entre os
modulos.

Na primeira subida a interface abre em **`/instalacao`**: ali se cria a empresa,
a filial matriz e o primeiro usuário (owner). A rota se fecha sozinha assim que
existe um usuário — não há como criar um segundo dono por ela.

A instalação já nasce com os **módulos que a licença cobre ligados**. Fora de
produção e sem arquivo de licença, isso é tudo: o sistema abre com Cadastros,
Estoque, Vendas, Compras, PDV e Financeiro no menu. Em `Módulos` se desliga o
que a empresa não usa.

Sem `JWT_PRIVATE_KEY_PATH` configurado, um par de chaves efêmero é gerado em
memória e todo mundo é deslogado a cada restart — conveniente para desenvolver.
Para sessões que sobrevivem ao restart, `node scripts/generate-keys.mjs ./secrets`
e descomente as duas variáveis no `.env`.

### Dado de demonstração

Para ter o que olhar no primeiro minuto, com a API já de pé:

```bash
pnpm nexora:demo
```

Cria a empresa, o usuário owner, unidades, categorias, cinco produtos com NCM,
dois clientes, um fornecedor, um depósito com **saldo inicial lançado** e um
terminal de PDV. Depois disso dá para vender no PDV e em Vendas imediatamente,
sem cadastrar nada à mão.

Fala com a **API por HTTP**, e não com o banco direto — de propósito: o dado
semeado passa pelas mesmas validações, guards e regras de licença que o dado
digitado na tela. Um seed que escreve direto no banco produz um sistema que só
funciona com o dado que ele mesmo criou.

**Recusa rodar com `NODE_ENV=production`.** Dado falso misturado ao dado real de
um cliente não tem como ser separado depois.

```bash
pnpm lint          # ESLint, incluindo as regras de fronteira entre módulos
pnpm typecheck     # TypeScript strict
pnpm test          # Vitest
pnpm build         # Turborepo
```

Os quatro rodam no CI e precisam passar para um PR ser mesclado.

## Estrutura

```
apps/
  api/              NestJS — host da aplicação
  web/              Next.js — interface
packages/
  core/             kernel: tenancy, identity, authorization, licensing,
                    modules, audit, ledger, money, numbering
  contracts/        DTOs e schemas Zod compartilhados entre API e web
modules/            módulos de negócio (a partir da Fase 5)
database/           migrations e seeds do kernel
infrastructure/     Docker, Nginx, instalador
scripts/            utilitários de build e verificação
```

## Convenções

- **Dinheiro nunca passa por `number`.** Decimal em memória, `NUMERIC` no banco.
  Ver `packages/core/src/money`.
- **Um módulo nunca importa outro módulo.** Evento de domínio ou porta declarada
  pelo consumidor. Verificado por lint.
- **Toda listagem filtra, ordena e pagina em SQL.** Nunca carregar a tabela para
  filtrar em memória.
- **Comentário explica o porquê**, não o quê.
- Commits em [Conventional Commits](https://www.conventionalcommits.org/).
