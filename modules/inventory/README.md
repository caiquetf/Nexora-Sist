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

## Transferência: duas pernas, uma transação

Transferir é tirar de um depósito e pôr no outro — **duas linhas no livro**, e
não uma. Uma linha só ("mudou de depósito") deixaria o histórico de cada
depósito incompleto, e o saldo de cada um deixaria de ser a soma dos movimentos
_dele_.

A saída vai primeiro: se a origem não tiver a mercadoria, a transação inteira cai
antes de a entrada existir. Na ordem inversa, um banco que caísse no meio criaria
mercadoria do nada. E estornar uma perna estorna **as duas** — meia transferência
estornada poria a mesma unidade nos dois depósitos ao mesmo tempo.

## Saldo negativo é política, e é por depósito

As duas escolhas são legítimas, e o produto não decide pelo cliente:

- **Bloquear** (padrão) mantém o estoque confiável. Saldo negativo é quase sempre
  lançamento faltando — a compra que ninguém deu entrada.
- **Permitir** mantém o balcão andando: numa loja movimentada a nota de entrada
  chega depois da venda, e recusar a saída faria a fila parar por um problema
  administrativo.

Feita valer no **gatilho**, junto com a soma. Na aplicação seria uma conferência
_antes_ do lançamento, e entre a conferência e a gravação cabe outro lançamento:
dois pedidos simultâneos de 6 unidades sobre um saldo de 10 passariam os dois, e
o estoque terminaria em −2 com a regra ligada.

## Inventário: contar não escreve saldo

A contagem guarda o **esperado e o contado**, lado a lado — não apenas a
diferença. Meses depois, "por que este produto foi ajustado em 12 unidades" só
tem resposta se os dois números estiverem lá.

O esperado é capturado na **anotação**, e não no fechamento: recalcular depois
faria a divergência mudar sozinha entre uma coisa e outra, e quem contou seria
contestado por um número que nunca viu.

Fechar gera **um movimento de ajuste por divergência**, com a contagem como
documento de origem. O critério de saída da fase não abre exceção para o
inventário.

## Quebra e avaria: saída com motivo e custo que ninguém escolhe

Imagem que caiu, terço que arrebentou, peça que chegou lascada. É uma saída sem
venda, e o tipo próprio (`loss`) existe para que o relatório de perda do mês
seja uma consulta, e não uma garimpagem nas observações dos ajustes.

- **O motivo é obrigatório no banco** (`CHECK`, três caracteres no mínimo):
  quebra sem explicação é perda sem dono.
- **O custo é fixado pelo gatilho** `custo_da_quebra`, pelo custo médio do saldo
  no momento — e o que a chamada mandar é ignorado. Se quem lança escolhesse o
  custo, o relatório de perda diria o que ele quisesse. É fato daquele dia: o
  custo médio de amanhã não reescreve a quebra de hoje.
- **Permissão de ajuste** (`inventory.move.adjust`, piso gerência): é um
  movimento que tira mercadoria sem documento por trás.
- `POST /inventory/moves` aceita só `in` e `out`. Antes aceitava qualquer tipo,
  e um operador sem permissão de ajuste lançava `adjust_out` por ali.
- O estorno de uma quebra é `adjust_in`. O relatório (`GET /inventory/losses`)
  mostra a estornada marcada, sem somá-la, e volta a somar se o estorno for
  estornado. As datas do período são de Brasília, e não do servidor.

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
