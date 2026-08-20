# @nexora/module-registry — Cadastros

O primeiro módulo de negócio, e por isso também a **prova do sistema de
módulos**: se alguma coisa do kernel só funcionava para o próprio kernel,
aparece aqui.

Ele é a base sobre a qual estoque, vendas, compras e financeiro se apoiam — e
não depende de nenhum outro módulo.

## Estrutura

    src/module.manifest.ts   identidade, dependencias, permissoes, slots
    src/domain/              regra de negocio pura, sem framework
    src/schema/              tabelas em Drizzle, para o ScopedDb
    src/migrations/          o SQL que cria essas tabelas
    src/__tests__/           casos que exigem um PostgreSQL de verdade
    src/index.ts             o que o modulo exporta

## O que já existe

**Documento (`src/domain/documento.ts`).** CPF e CNPJ, validação por módulo 11.
O CNPJ **alfanumérico** (IN RFB 2.229/2024, valendo desde julho de 2026) passa
pelo mesmo caminho do numérico: cada caractere vale `ASCII - 48`, e para `0`–`9`
isso devolve o próprio dígito. Não há "modo novo" e "modo velho" de propósito —
uma base de cliente vai ter os dois formatos convivendo por anos, e um sistema
que precise saber de antemão qual é qual erra justamente na virada. O caso do
exemplo oficial da Receita (`12.ABC.345/01DE-35`) está no teste.

**Parceiros (`registry_partners`).** Uma tabela para cliente e fornecedor, não
duas: a mesma empresa é as duas coisas com frequência — a gráfica que imprime o
talão e compra papel —, e duas tabelas obrigariam a cadastrar a mesma pessoa
duas vezes, com dois endereços que divergem no primeiro mês. `roles` diz o que
ela é, e nada impede que seja ambas.

## Regras que valem aqui

- Este módulo **nunca** importa outro módulo. Use evento de domínio ou porta
  declarada por quem consome.
- Toda tabela nasce com `company_id` e RLS — as **duas** barreiras, porque
  nenhuma delas avisa quando falta. `src/__tests__/isolamento.test.ts` prova as
  duas separadamente, e lê a lista de tabelas do **catálogo do banco**, para que
  a tabela que um caso futuro acrescentar entre sozinha na verificação.
- Dinheiro em `NUMERIC`, nunca `float`. Use os helpers de `@nexora/core`.

## Testes

Os casos de domínio e de manifesto rodam sozinhos. Os de isolamento exigem
PostgreSQL, e criam o **próprio banco** (`nexora_registry_test`) — não o
`nexora_test` do kernel, que só tem as migrations do kernel. Uma verificação de
RLS que rodasse lá enxergaria estas tabelas apenas se este pacote tivesse rodado
antes, passando ou não conforme a ordem; verificação que depende da ordem dá a
pior das garantias, a de que parece verificar.

```bash
export TEST_ADMIN_DATABASE_URL=postgresql://nexora:nexora@127.0.0.1:5432/nexora_test
export TEST_APP_DATABASE_URL=postgresql://nexora_app:nexora@127.0.0.1:5432/nexora_test
pnpm --filter @nexora/module-registry test
```

As URLs apontam para o banco do kernel só para dizer **onde é o servidor** e
**com quais papéis conectar**; o banco de teste sai delas com outro nome.
