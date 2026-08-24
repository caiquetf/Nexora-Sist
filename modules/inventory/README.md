# Módulo Estoque (`inventory`)

Depósitos, livro de movimentos e saldo. Depende de **Cadastros** (`registry`):
sem produto não há o que movimentar.

## A decisão que atravessa o módulo

**O movimento é o fato; o saldo é uma conta sobre os fatos — e quem faz a conta
é o banco.**

Um ERP que grava os dois pela aplicação acaba, sempre, com os dois discordando:
basta uma rota nova que esqueceu de atualizar o saldo, uma transação que caiu no
meio, ou dois lançamentos ao mesmo tempo. E quando discordam, ninguém sabe qual
está certo — os dois foram escritos pela mesma aplicação que errou.

Aqui não existe caminho que escreva saldo. Existe um gatilho no movimento, e o
saldo é consequência:

```sql
INSERT INTO inventory_balances AS b (...) VALUES (...)
ON CONFLICT (company_id, warehouse_id, product_id) DO UPDATE
SET quantity = b.quantity + delta, ...
```

Uma instrução só, e é isso que a torna atômica: dois lançamentos simultâneos
serializam no bloqueio da linha de saldo, e o segundo enxerga o resultado do
primeiro. O caminho óbvio — ler o saldo, somar na aplicação, gravar de volta —
passa em qualquer teste sequencial e perde lançamento assim que dois chegam
juntos, em produção, no dia de movimento alto.

## O livro é append-only, e o banco faz valer

Não há `UPDATE` nem `DELETE` em `inventory_moves`: um gatilho recusa os dois,
inclusive para o dono do banco. Movimento errado se **estorna** com outro
movimento, que aponta para o original — o mesmo princípio da contabilidade, pela
mesma razão: "por que o saldo mudou" precisa ter resposta meses depois, e uma
linha corrigida em silêncio não deixa resposta nenhuma.

## Chave estrangeira composta, com o `company_id` dentro

`inventory_moves` referencia o **par** `(company_id, warehouse_id)` e
`(company_id, product_id)`, e não apenas o id.

A chave comum garantiria que o depósito e o produto existem; não que são da
**mesma empresa**. Um movimento da Acme podia apontar para o depósito da Globex
com o `company_id` da Acme na própria linha — a Row Level Security não pega,
porque a linha está no escopo certo, e a revisão de código também não, porque
nada no SQL parece errado. Foi o teste de isolamento deste módulo que encontrou
o caso; a migration `registry:0004` publica as chaves que tornam a amarração
possível.

## O catálogo entra por uma porta, não por um import

Um módulo nunca importa outro. O que o Estoque precisa saber do Cadastros — o
produto existe nesta empresa, e quantas casas decimais a unidade dele aceita —
está declarado em `src/application/ports.ts`, e a aplicação liga as pontas.
Assim o módulo compila, testa e roda com um dublê no lugar do Cadastros.

## Critério de saída da fase

> O saldo materializado é sempre igual à soma dos movimentos — provado por teste
> de propriedade com movimentação concorrente.

`src/__tests__/saldo.test.ts`: sorteia sequências de movimentos, aplica cem
lançamentos simultâneos por **conexões diferentes** — que é o que exercita o
bloqueio de linha do PostgreSQL — e compara o saldo com a soma do livro.
Verificado por sabotagem: trocando o `ON CONFLICT` por ler-somar-gravar, o teste
reprova.

## Testes

```bash
export TEST_ADMIN_DATABASE_URL=postgresql://nexora:nexora@127.0.0.1:5432/nexora_test
export TEST_APP_DATABASE_URL=postgresql://nexora_app:nexora@127.0.0.1:5432/nexora_test
pnpm --filter @nexora/module-inventory test
```

Banco próprio (`nexora_inventory_test`), com kernel + Cadastros + Estoque: o
movimento tem chave estrangeira para `registry_products`, e um banco de teste
sem ela não seria uma versão simplificada da produção — seria uma versão onde a
regra que mais importa não existe.
