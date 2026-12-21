# Módulo Vendas (`sales`)

Orçamento, pedido e venda. Depende de **Cadastros** (cliente e produto) e de
**Estoque** (a mercadoria que sai).

## Um documento, com status — e não três tabelas

Orçamento, pedido e venda são o mesmo papel em momentos diferentes da conversa
com o cliente. Separá-los obrigaria a **copiar itens** de uma tabela para outra a
cada avanço, e é na cópia que os dados divergem: o preço muda sozinho, e alguém
descobre meses depois que o pedido não bate com o orçamento aprovado.

O que muda com o status é o **efeito**:

| Status      | O que significa            | Efeito no estoque   |
| ----------- | -------------------------- | ------------------- |
| `quote`     | proposta; não promete nada | nenhum              |
| `confirmed` | o cliente aceitou          | **reserva**         |
| `fulfilled` | saiu                       | **baixa**           |
| `cancelled` | desistiu antes de sair     | libera a reserva    |
| `returned`  | voltou depois de sair      | **estorna a baixa** |

`cancelled` e `returned` são estados diferentes de propósito: os dois terminam o
documento, mas só um deles mexeu no estoque — e confundi-los faria o estorno
acontecer duas vezes ou nenhuma.

As transições vivem numa **tabela explícita** no domínio, não numa sequência de
`if`. Uma transição que ninguém previu — "devolver um orçamento", "confirmar uma
venda cancelada" — precisa ser recusada, e não cair no caso mais próximo.

## Duas numerações, e não uma

O orçamento recebe número ao nascer; o número de **pedido** só é emitido quando
ele vira pedido. Uma numeração só faria todo orçamento abandonado queimar um
número da série de pedidos — e numeração com lacuna, num documento que amanhã
vira nota, é assunto com o fisco. Os dois números saem de `allocateNumber`, do
kernel, que é sem lacuna por construção.

## O preço é congelado no documento

O item guarda preço e descrição do momento. Ler o preço do cadastro na hora de
imprimir faria o documento mudar sozinho num reajuste — e o cliente que aprovou
R$ 100 receberia uma nota de R$ 120 sem que ninguém tivesse alterado o pedido.

## A reserva é derivada, não materializada

"Quanto está reservado" é a soma dos itens dos pedidos confirmados. Uma tabela de
reservas seria mais um número para divergir do documento que a originou — e a
pergunta "por que há 3 reservados se não existe pedido" não teria resposta.

## Cadastros e Estoque entram por portas

Um módulo nunca importa outro. Vendas declara em `src/application/ports.ts` o que
precisa — o produto e seu preço de tabela, o cliente, a baixa de mercadoria — e a
aplicação (`apps/api/src/vendas/pontes.adapter.ts`) liga as pontas. O módulo
compila, testa e roda com dublês; o dia em que a mercadoria vier de um WMS
externo, troca-se o adaptador, e mais nada.

**A baixa acontece fora da transação do documento**, de propósito: ela é um
lançamento no livro de outro módulo, com a transação dele. Aninhar as duas faria
uma recusa de saldo desfazer a mudança de status — o que parece bom até a
primeira falha de rede. Do jeito que está, o pior caso é documento concluído sem
movimento, e a reconciliação do Estoque acha. O inverso — estoque baixado e
documento em aberto — some.

## Encomenda com sinal

A peça que a loja não tem e manda vir — a imagem de 60 cm, o terço com o nome
gravado — é um **pedido confirmado** com data prometida (`expected_date`) e
sinal. Não há um quarto tipo de documento: a encomenda é a venda, e o que a
distingue é ter data e sinal. `GET /sales/orders?encomendas=true` lista os
confirmados pela data prometida, a mais próxima primeiro.

O sinal é **livro**, e não campo: `sales_order_deposits` é append-only (sinal e
devolução são linhas, e corrigir é lançar a devolução), e `deposit_total` no
pedido é mantido pelo gatilho, recalculado do zero a cada linha. A API recusa
escrevê-lo, e o banco também (`sales:0005`).

As regras moram no gatilho, que trava o pedido com `FOR UPDATE` antes de
conferir — sem a trava, dois sinais simultâneos leem o mesmo total e passam os
dois do valor do pedido (o teste com dez sinais concorrentes reprova se a trava
sair):

- sinal só em pedido **confirmado** — orçamento não é compromisso;
- o sinal nunca passa do total, e o total nunca desce abaixo do sinal;
- devolução só em confirmado ou **cancelado**, e nunca maior que o recebido;
- devolver exige `sales.order.cancel` (piso gerente): é dinheiro saindo do caixa.

**Na entrega**, o título a receber nasce do **total** e já com o sinal baixado
(`emitirComBaixas`, numa transação só no Financeiro), com uma baixa por dia em
que o sinal entrou — a data do recebimento é a do dinheiro, e não a da entrega.
Sem conta de caixa configurada a venda **não** emite título: emitir o total
cheio cobraria do cliente o que ele já pagou, e "título faltando" o `doctor`
encontra; "cliente cobrado duas vezes" ninguém encontra até ele reclamar.

Limites conhecidos: o sinal em dinheiro não entra na sessão de caixa do PDV, e o
sinal retido de pedido cancelado não vira lançamento no Financeiro — a ficha
avisa, e a decisão (devolver ou reter) é registrada pela loja.

## Critério de saída da fase

> O fluxo login → cadastrar cliente → cadastrar produto → criar venda → baixar
> estoque → registrar pagamento roda ponta a ponta em CI.

`apps/api/src/__tests__/vendas.e2e.test.ts`. É o único teste que prova que os três
módulos conversam — um fio solto entre eles não aparece em teste de módulo
nenhum. (O pagamento é da Fase 8; hoje o fluxo termina na baixa e no valor
calculado.)

## Testes

```bash
export TEST_ADMIN_DATABASE_URL=postgresql://nexora:nexora@127.0.0.1:5432/nexora_test
export TEST_APP_DATABASE_URL=postgresql://nexora_app:nexora@127.0.0.1:5432/nexora_test
pnpm --filter @nexora/module-sales test
```

Banco próprio (`nexora_sales_test`), com kernel + Cadastros + Estoque + Vendas: a
venda referencia cliente, produto e depósito, e um banco sem eles seria uma
versão onde as chaves que amarram tudo por empresa não existem.
