# Módulo PDV (`pos`)

A frente de caixa: terminal, turno, gaveta e a venda de balcão. Não guarda venda
própria — a venda é um documento do módulo de **Vendas**, criado por porta; o
PDV guarda de qual turno ela saiu e como foi paga.

## As teclas do caixa

Como no sistema que a loja já usava: a mão que segura o leitor não larga ele
para procurar botão com o mouse.

| Tecla | Ação              | Quem vê               |
| ----- | ----------------- | --------------------- |
| F2    | Receber           | quem vende            |
| F3    | Cancelar a venda  | quem vende            |
| F4    | Colocar em espera | quem vende            |
| F6    | Vendas em espera  | quem vende            |
| F7    | Troca             | quem registra troca   |
| F8    | Monitor de vendas | quem vê o turno       |
| F9    | Movimentações     | suprimento ou sangria |
| F10   | Fechar o caixa    | quem fecha o turno    |

F5 ficou de fora de propósito: é o "recarregar" do navegador, e um F5 que
escapasse do caixa (com uma janela aberta, por exemplo) apagaria a venda da
tela. Os botões "Receber crediário" e "Orçamentos" não têm tecla: são raros,
e F11/F12 são do navegador.

## Venda em espera não é venda

O cliente passa metade das compras e lembra que esqueceu a vela, com cinco na
fila. A venda vai para a espera (`pos_held_sales`) e o caixa atende o próximo.

- **Não baixa estoque, não reserva, não numera e não entra na conferência.** É
  rascunho de tela.
- **Guarda só código e quantidade, sem preço.** Ao retomar, cada código é
  resolvido de novo no catálogo, como numa bipada. Um preço guardado seria um
  preço que ninguém aprovou se o cadastro mudasse no meio do dia. O que não
  volta (produto removido, sem preço) a tela diz pelo código, e o resto entra.
- **Fica por terminal, e não por turno.** Quem revesa o caixa fecha um turno e
  abre outro; a venda do cliente que foi buscar a vela não pode sumir com isso.
- **Retomar apaga a linha, com `DELETE ... RETURNING`.** Ler e depois apagar em
  dois passos deixaria dois caixas (ou dois cliques) levarem a mesma venda para
  a tela, e o cliente pagaria em dobro.

## O monitor do turno

Abertura, troco inicial, o que entrou por forma de pagamento, suprimentos,
sangrias, o esperado na gaveta e cada venda do turno.

- O dinheiro entra **líquido do troco**: somar o valor entregue faria o monitor
  discordar da gaveta exatamente no troco do dia.
- Uma venda paga em duas formas é **uma** linha.
- Número, total e cliente vêm de Vendas por uma porta em lote (`resumos`), pelos
  ids exatos do turno, e chamada **fora** da transação do PDV. Uma busca
  paginada faria a venda 26 sumir do monitor; uma chamada por venda seriam cem
  idas ao banco num sábado.
- O esperado na gaveta é o da conferência que a API apura; a soma por forma é só
  exibição.

## A troca (F7)

Como no sistema que a loja já usava: cliente em cima, três abas — **produtos
devolvidos**, **produtos levados**, **observação** — e, embaixo, crédito contra
débito.

- **O que o cliente leva é a própria venda da tela.** A aba "levados" bipa no
  cupom. Ao receber, a troca é uma venda comum com o crédito do que voltou
  abatido: o servidor grava uma linha de pagamento `exchange` com esse valor, e
  é por ela que o monitor e a conferência distinguem o que foi pago com a peça
  devolvida do que foi pago com dinheiro novo.
- **O valor devolvido nunca passa do preço de agora.** Abaixo, sim (o cliente
  pode ter pago com desconto). Acima seria o jeito mais simples de tirar
  dinheiro do caixa sem sangria.
- **Sobrou crédito, vira crédito na loja — e crédito precisa de dono.** Sem
  cliente identificado (ou com o consumidor padrão, que é de todo cliente
  anônimo), a troca é recusada **antes** de a venda existir.
- **Sem nada levado**, a troca vai direto para o crédito do cliente
  (`POST /pos/sessions/:id/exchanges`).
- **O que voltou volta ao estoque, menos o que veio com defeito.** A entrada é
  feita pela porta do Estoque (origem `exchange`) **depois** da transação, e a
  falha dela só vai para o log: o cliente já devolveu a peça e o crédito já foi
  dado. A entrada não muda o custo médio.

## Crédito na loja e crediário: uma conta só

O cliente tem **uma** conta por empresa (`pos_customer_accounts`): saldo
positivo é crédito na loja, negativo é dívida no crediário. Na loja, os dois
nascem do mesmo lugar — quem troca por algo mais barato fica com crédito, e os
poucos clientes de confiança compram na caderneta.

- **O saldo é do gatilho**, recalculado do zero a cada lançamento
  (`pos_account_entries`, append-only). A aplicação nunca o escreve: um
  `UPDATE` direto no saldo é descartado pelo gatilho.
- **O banco recusa o estado proibido**, com a conta travada: crédito usado além
  do saldo, crediário além do limite, sinal trocado no lançamento. A conferência
  da aplicação existe para a recusa ser uma frase — e acontecer antes de a venda
  existir; a do banco, para a corrida entre dois caixas.
- **Crediário só com limite liberado** por quem administra (Contas de clientes).
  Limite zero desliga; a dívida que já existe continua devida.
- **Receber o crediário em dinheiro grava também um suprimento** na gaveta, com
  o nome do cliente no motivo. Sem ele, a conferência acusaria sobra exatamente
  do valor recebido. Pix e cartão não passam pela gaveta. Receber acima da
  dívida é recusado: crédito na loja só nasce de troca ou de acerto.
- **Acerto manual** (para passar a caderneta de papel, ou corrigir engano) exige
  motivo, e não apaga nada: um erro se corrige com um acerto ao contrário, e os
  dois ficam no extrato.
- **Limitação conhecida:** a venda no crediário baixa o título no Financeiro
  como paga. A dívida vive na conta do cliente no PDV, e não como título a
  receber. Levar o crediário para o Financeiro é uma etapa própria.

## Orçamento: montado no celular, puxado no caixa

O orçamento é o documento de Vendas no estado `quote` — mesma numeração, mesma
ficha. O PDV não guarda orçamento próprio; ele **lê** os abertos pela porta
(`VendasDoBalcao.orcamentosAbertos` e `orcamento`) e **encerra** o que virou
venda (`encerrarOrcamento`).

- **Orçamento rápido** (`/vendas/orcamento-rapido`): para o cliente do
  WhatsApp. Cliente novo entra só com nome e telefone, como pessoa física sem
  documento; o cadastro completo fica para quando comprar. Gerado, vai direto
  para a folha.
- **A folha** (`/vendas/:id/imprimir`): dados da loja, itens, validade de sete
  dias e as formas de pagamento — o valor no Pix ou no dinheiro calculado pela
  regra da loja, arredondado contra a promessa, e marcado como estimativa,
  porque o caixa respeita o teto de desconto de cada produto. Orçamento com
  desconto combinado **não** mostra o desconto de pagamento: no caixa os dois
  não somam, e a folha não promete o que o caixa nega. O PDF é o "Salvar como
  PDF" da impressão do navegador; o botão do WhatsApp só aparece com um
  telefone em que se confia (10 a 13 dígitos).
- **Puxar no caixa** (botão "Orçamentos"): como retomar uma venda em espera —
  cada código resolvido de novo no catálogo, com o preço de agora, e o que não
  voltar é dito pelo nome. Os descontos combinados (da linha e o geral) vêm
  junto; com eles na tela, prêmio do cartão e desconto de pagamento não são
  oferecidos. A lista mostra os 50 mais recentes e **diz** quando há mais.
- **A venda encerra o orçamento** (cancelado com o motivo "Convertido na venda
  X"), **depois** da venda, fora da transação dela: a falha aqui não desfaz a
  venda já cobrada — fica registrada no log, e o orçamento segue aberto para
  ser encerrado à mão. Puxar um orçamento que outro caixa já converteu é
  recusado antes de cobrar. A conferência é leitura antes da venda, e não
  trava: dois caixas cobrando o mesmo orçamento no mesmo instante passam os
  dois — o segundo encerramento é recusado pela máquina de estados e fica no
  log. O orçamento não reserva estoque nem dinheiro, então o que sobra é uma
  venda a mais, legítima, e não um saldo errado.
- **A busca de cliente acha pelo telefone**, só por dígito dos dois lados e a
  partir de quatro dígitos: o cadastro guarda "(11) 98765-4321" e o balcão
  procura "987654321".
