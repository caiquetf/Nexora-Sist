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
| F8    | Monitor de vendas | quem vê o turno       |
| F9    | Movimentações     | suprimento ou sangria |
| F10   | Fechar o caixa    | quem fecha o turno    |

F5 ficou de fora de propósito: é o "recarregar" do navegador, e um F5 que
escapasse do caixa (com uma janela aberta, por exemplo) apagaria a venda da
tela. F7 está reservada para a troca.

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
