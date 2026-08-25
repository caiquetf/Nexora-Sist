# Módulo Compras (`purchases`)

Cotação, pedido de compra e recebimento. Depende de **Cadastros** (fornecedor e
produto) e de **Estoque** (a mercadoria que entra); conhece o **Financeiro** de
forma fraca — quem só quer controlar o que pediu e o que chegou continua
comprando sem ele.

## A compra chega em remessas — e é essa a diferença

Cotação e pedido são **um documento com status**, como em Vendas: são o mesmo
papel em momentos diferentes da conversa com o fornecedor, e separá-los
obrigaria a copiar itens a cada avanço.

O **recebimento**, porém, é tabela própria, e essa é a diferença estrutural em
relação a Vendas: a venda sai de uma vez, a compra chega em partes. Um pedido de
cem caixas pode chegar em quarenta, trinta e trinta, em datas diferentes e com
notas diferentes do fornecedor. Guardar isso como colunas no pedido —
"quantidade recebida", "data do recebimento" — responderia _quanto já chegou_ e
não responderia _quando, em qual nota, e a que custo_, que são as perguntas do
dia em que o fornecedor cobra o que não entregou.

| Status               | O que significa              | De onde vem   |
| -------------------- | ---------------------------- | ------------- |
| `quote`              | cotação; não compromete nada | uma pessoa    |
| `ordered`            | pedido emitido ao fornecedor | uma pessoa    |
| `partially_received` | parte da mercadoria chegou   | **o gatilho** |
| `received`           | chegou tudo                  | **o gatilho** |
| `cancelled`          | cancelado; o que entrou fica | uma pessoa    |

## Recebimento não se marca, se registra

`partially_received` e `received` não são transições que alguém pede. São
consequência aritmética de quanto já entrou contra quanto foi pedido, e quem as
aplica é o gatilho do banco (`migration 0001`), recalculando **do zero** a cada
linha de recebimento.

A API recusa marcá-los à mão, com uma mensagem que diz o que fazer no lugar; a
tela não oferece o botão. Sem isso, seria possível dizer "recebido" com o galpão
vazio — e o estoque discordaria do pedido para sempre, sem que nada acusasse.

Pelo mesmo motivo, `received_quantity` é do gatilho e a aplicação nunca a
escreve. Há teste que grava um número à mão na coluna e prova que o próximo
recebimento o apaga: se o gatilho somasse o delta em vez de recalcular, o número
inventado sobreviveria.

## O custo de aquisição, e onde as despesas moram

O que uma mercadoria custou **não é** o preço que o fornecedor cobrou por ela. É
esse preço mais o frete, mais o seguro, mais a despesa acessória, menos o
desconto do documento. É esse custo, e não o preço, que entra no estoque e forma
o custo médio — e portanto a margem de cada venda.

Frete, seguro e despesa aparecem em **duas** tabelas, e significam coisas
diferentes:

- No **pedido** são o que foi negociado: previsão, que compõe o total previsto e
  nada mais.
- No **recebimento** são o que a nota do fornecedor de fato cobrou, e são esses
  que entram no custo e no título a pagar.

Ratear o frete do pedido obrigaria a decidir quanto dele cabe a uma remessa que
ainda não chegou, e esse número só existe depois que ela chega.

O rateio usa o **método do maior resto** (`domain/custo.ts`): cada linha leva a
parte inteira do que lhe cabe, e as unidades que sobram vão para quem tem o maior
resto. A soma das partes é **sempre exatamente** o montante — não
aproximadamente. A alternativa comum, jogar toda a diferença na última linha,
cria um efeito visível: a última linha de um pedido com muitos itens baratos
acumula uma diferença que ninguém consegue explicar para quem lê o documento.

O desconto do item entra na **proporção** do que veio numa remessa parcial.
Aplicá-lo inteiro na primeira faria a primeira entrar barata demais no estoque e
a última, cara demais — as duas erradas e a média certa, o tipo de defeito que só
aparece quando alguém compara o custo de duas entradas do mesmo produto.

## A condição de pagamento

`"30/60/90"` — a notação que o comprador já usa ao telefone. Não existe cadastro
de condições: uma tabela seria mais uma tela para manter, e o formato cabe num
campo de texto que qualquer comprador lê. Vazio significa à vista.

Cada prazo vira uma parcela, e a divisão usa o **mesmo** rateio do custo, com
pesos iguais — o que põe a sobra na primeira parcela, como é a prática
brasileira. A soma das parcelas é exatamente o total.

Isso paga a dívida deixada na Fase 8, onde o título de venda vencia na própria
data de emissão com o comentário "a condição de pagamento é da Fase 9".

## O passivo nasce no recebimento

Um pedido de compra é uma promessa, e promessa não é dívida: quem deve ao
fornecedor deve pelo que **recebeu**. Um recebimento parcial gera título parcial
— comportamento certo, e não uma simplificação.

O lançamento é o espelho do de Vendas: debita **estoque** — o que a empresa passa
a ter — e credita **fornecedores** — o que ela passa a dever. A idempotência é por
recebimento, e não por pedido: amarrá-la ao pedido faria a segunda remessa não
gerar título nenhum, e a empresa deixaria de pagar o que recebeu.

Sem contas padrão configuradas, o recebimento acontece e **não** gera título. A
mercadoria já está no galpão; recusá-la porque o financeiro não está configurado
seria o módulo errado dando a palavra final. O `doctor` financeiro aponta a
pendência.

## A ordem dos efeitos, e por quê

1. Conferências e **portas** antes de abrir transação — uma porta abre a própria
   transação, e chamá-la de dentro de outra trava a API sob carga.
2. O recebimento é gravado; o gatilho atualiza o recebido e o status.
3. A entrada no **estoque**, fora da transação.
4. O **título** a pagar, fora da transação e sem derrubar o resto.

Se 3 ou 4 falharem, o recebimento fica registrado sem estoque ou sem título — e o
dado para achar isso existe (`stock_applied_at`, e a rota
`/purchases/receipts/pending`, com tela própria). O inverso — estoque lançado sem
recebimento registrado — seria mercadoria que apareceu do nada, e essa some.

A retomada (`POST /purchases/receipts/:id/apply`) é **idempotente**: dois cliques
não duplicam a mercadoria.

## A terceira barreira de isolamento

O kernel tem duas: `ScopedDb` e Row Level Security. Compras precisou de uma
terceira, e nenhuma das outras duas a cobre.

Uma linha de recebimento aponta para um item de pedido. Nada na RLS impede que
esse item seja de **outro pedido da mesma empresa** — as duas linhas estão no
escopo certo, e a policy aprova as duas. Sem a chave composta que carrega o
`order_id`, o recebimento do pedido A abateria a quantidade pedida no pedido B, e
o B apareceria como recebido sem nada ter chegado.

A regra geral: **sempre que o vínculo que importa for mais estreito do que
"mesma empresa", ele entra na chave.**

## O recebimento é imutável

Uma linha de recebimento moveu estoque e virou passivo. Editá-la depois mudaria
o custo de uma mercadoria que talvez já tenha sido vendida, e o histórico do
produto passaria a mentir sobre o que aconteceu. O gatilho barra `UPDATE` e
`DELETE`. O caminho de volta é uma devolução ao fornecedor — um fato **novo**,
com data própria. É a mesma decisão do livro de estoque.

## Permissões

| Chave                      | O que libera                  | Piso      |
| -------------------------- | ----------------------------- | --------- |
| `purchases.order.view`     | ver compras e recebimentos    | —         |
| `purchases.order.create`   | criar e editar cotações       | —         |
| `purchases.order.approve`  | emitir o pedido ao fornecedor | `manager` |
| `purchases.order.cancel`   | cancelar a compra             | `manager` |
| `purchases.receipt.create` | registrar recebimento         | —         |

Emitir o pedido compromete dinheiro da empresa; quem cota nem sempre é quem
aprova. E quem confere a mercadoria na doca raramente é quem aprovou o pedido —
de propósito: é o controle mais antigo que existe em compras.
