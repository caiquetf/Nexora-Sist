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

## Limites de desconto

Desconto tem **tamanho** (`sales:0006`, `registry:0008`). Antes era tudo ou
nada: quem tinha `sales.discount.grant` dava qualquer desconto, quem não tinha
não dava nenhum — e o preço digitado no item não passava por conferência, então
"sem permissão" se contornava escrevendo um preço menor.

Conta como desconto tudo que tira valor do **preço sugerido** (que já é o da
tabela do cliente): o campo de desconto da linha, o desconto no total e o preço
digitado abaixo do sugerido. Preço acima do sugerido não vira crédito para
desconto em outra linha. A regra pura é `src/domain/desconto.ts`, em inteiros e
sem dividir: o arredondamento de uma divisão decidiria se o desconto no limite
exato passa.

Dois limites, e os dois valem:

- **da pessoa**, sobre o documento inteiro: o limite próprio, se o administrador
  deu um (inclusive "sem limite"); senão o dono é sem limite; senão o padrão da
  loja (zero, sem política gravada). O papel é lido do banco, não do token;
- **do produto**, por linha, em percentual **ou** em reais por unidade. Vale
  para todos, dono inclusive. O desconto no total entra **rateado** pelo valor
  de cada linha — sem o rateio, o teto seria contornado pondo o desconto no
  total.

A conferência mora no **serviço** (`conferirDesconto`), e não no controller: só
ele conhece o preço sugerido. O balcão passa por ela pela porta de Vendas; não
há segunda regra no PDV para divergir da primeira. Editar um orçamento cujo
desconto **gravado** passa do limite de quem edita é recusado — manter seria
conceder, e tirar mudaria o que a gerência combinou com o cliente.

Configurar é `sales.discount.manage` (piso gerente), em Administração →
Descontos. O limite por pessoa referencia o **vínculo** `(user_id, company_id)`
em `user_company_access`, e não só o usuário: um limite para quem não é desta
empresa seria uma porta para o dia em que a pessoa entrasse nela. O dono não
recebe limite — um gerente que pode configurar não trava o dono fora do caixa.

### Desconto de pagamento

"No dinheiro ou no Pix, 10%" é regra da **loja** (`sales:0007`), configurada
na mesma tela: percentual e as formas em que vale. O balcão oferece, o cliente
escolhe, e Vendas calcula — o PDV só diz "o cliente quis" e em que formas paga.

- **Por linha**, e não no total: rateado no total, uma vela com teto de 0%
  tiraria o desconto do cupom inteiro. Por linha, ela fica sem, e o resto tem os
  10%. O valor entra no desconto de cada item (como a nota quer) e fica também
  em `sales_orders.payment_discount`, para o cartão fidelidade saber, meses
  depois, que aquela compra teve desconto de pagamento.
- **Para baixo, no centavo**: o cliente paga no Pix o que a tela mostra, e meio
  centavo de desconto daria um total que nenhuma forma paga exato.
- **Conta no limite da pessoa**, mas passa inteiro mesmo para quem tem limite
  menor: o que a pessoa ainda pode negociar é o que sobrar do limite.
- Forma fora da regra (cartão, ou Pix com cartão) é recusada; a loja sem regra
  configurada também.

O pedido da **loja virtual** não passa pela conferência de limite
(`descontoJaCombinado`): o preço e o desconto vieram do canal, já pagos, e quem
aceita o pedido não está concedendo nada.

## Cartão fidelidade

O cartão de papel da loja, dentro do sistema (`sales:0008`): um selo a cada
R$ 100 **na mesma compra**, e 10 selos valem R$ 150 em produtos. A regra fica
em Vendas → Cartão fidelidade, e nasce **desligada**.

- **Selo inteiro, por compra**: `floor(total / passo)`. Compra de R$ 150 dá um
  selo, e os R$ 50 não acumulam para a próxima — é a regra da loja, e é o
  gatilho quem calcula, e não a aplicação: um lançamento que chegasse com o
  número de selos já escrito seria só um número para divergir.
- **Ou desconto de pagamento, ou selo**: compra com `payment_discount > 0` não
  ganha selo, e o gatilho recusa. O cliente escolhe no balcão.
- **Prêmio numa compra só**: o resgate tira os 10 selos de uma vez e abate até
  R$ 150 daquela compra; o que sobrar se perde, como no cartão de papel. Saldo
  fracionado deixaria o cliente retirar o prêmio em velas, uma por dia.
- **Selo nasce na venda concluída**, não no pedido: orçamento cancelado não dá
  selo. A devolução estorna o que a venda deu e devolve o prêmio que ela usou.
- **O saldo é derivado**: `sales_loyalty_cards.stamps` é recalculado do zero a
  cada lançamento, e o lançamento é append-only. Ninguém escreve no cartão, nem
  o dono da tabela fora do gatilho.
- **A venda fica congelada**: depois que um lançamento aponta para ela, total,
  cliente, desconto de pagamento e prêmio não mudam — senão o selo diria uma
  coisa e a venda outra.
- O lançamento aponta para a venda por `(company_id, order_id, customer_id)`:
  selo de uma venda não entra no cartão de outro cliente.

O que **não** faz: pedido da loja virtual não ganha selo, e venda sem cliente
identificado também não — no balcão, quem quer o selo diz o nome.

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
