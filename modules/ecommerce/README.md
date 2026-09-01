# Módulo Loja (`ecommerce`)

Catálogo publicável, vitrine, e o pedido que chega de fora e vira venda.

Uma frase decide o desenho inteiro deste módulo: **a loja vende para quem não
está na sala.** Ninguém confere a prateleira antes de clicar, duas pessoas
clicam ao mesmo tempo, e o marketplace reentrega o mesmo aviso três vezes quando
não recebe confirmação rápido. Cada decisão abaixo é consequência disso.

## O que este módulo não tem

**Uma tabela de venda.** Um pedido aceito vira uma venda, no módulo de Vendas,
pela porta — como o PDV já faz. Guardar a venda aqui criaria um segundo lugar
para responder "quanto vendi hoje", e a loja teria faturamento que não aparece
no balancete (`CLAUDE.md`, defeito 4).

## 1. O que se anuncia nunca é o saldo

Anunciar o saldo cru vende a mesma peça duas vezes, e o erro só aparece na
separação — com dois pedidos pagos e uma peça no galpão.

O que sobra para anunciar é o saldo menos **três** promessas:

| Promessa             | O que é                                        |
| -------------------- | ---------------------------------------------- |
| `reservadoEmVendas`  | pedido de venda confirmado, ainda não separado |
| `pendenteNaLoja`     | pedido da loja recebido e ainda não aceito     |
| `reservaDeSeguranca` | a última peça que a empresa escolhe não vender |

**A segunda é a que some das implementações ingênuas.** Ela existe apenas dentro
de uma janela: entre o cliente comprar no site e alguém aqui aceitar o pedido.
Nessa janela o item não aparece em Vendas — a venda não existe ainda —, então o
reservado de lá não o cobre. Uma loja movimentada vive dentro dessa janela, e é
exatamente ali que a venda dupla acontece. Verificado por sabotagem: sem o
termo, dois casos reprovam.

A terceira não é pessimismo. O saldo do sistema erra por quebra, furto e
contagem, quase sempre para menos; num marketplace, cancelar por falta custa
reputação e às vezes dinheiro. Vender a última peça é a aposta com o pior
retorno da loja inteira.

### O que a vitrine mostra não é o número exato

Publicar a quantidade entrega o giro ao concorrente: ele consulta hoje, consulta
amanhã, e sabe quanto você vendeu. Abaixo de cinco unidades o número volta,
porque aí ele muda comportamento de verdade — "resta 1" é informação útil e
honesta.

## 2. A pergunta do aceite é diferente da pergunta da vitrine

Esta foi a correção que o teste achou, e ela vale registrar porque a versão
errada parecia certa.

A conferência do aceite perguntava _"tudo o que foi prometido cabe?"_, contando
os pedidos ainda em `recebido`. Dois pedidos de 3 com 5 no galpão recusariam **os
dois** — a loja diria "sem estoque" com cinco peças na prateleira e dois clientes
esperando.

A distinção que faltava:

- **comprometido** — venda já criada e reserva de segurança. Alguém já disse sim.
- **pedido** — pedido em `recebido`. Ninguém disse sim; ele pode ser recusado por
  fraude, endereço ou falta.

A **vitrine** desconta os dois. O **aceite** desconta só o comprometido, porque é
ele que cria o compromisso: quem aceitar primeiro leva, e o segundo encontra o
estoque tomado.

### A armadilha que quase entrou no lugar

A formulação natural para "este pedido cabe?" é _devolver a quantidade dele à
conta e comparar_ — afinal ele já está contado no pendente. Isso dá uma
tautologia: `livre + q >= q` é apenas `livre >= 0` escrito de forma que parece
conferir a quantidade. Um `if` assim passa em revisão com facilidade, e aprovaria
uma venda de 3 peças com 1 no galpão.

## 3. A idempotência mora no banco

Marketplace reentrega. A implementação óbvia — "consulta se já existe, se não
existir insere" — são duas transações com uma janela no meio, e duas entregas
simultâneas passam por ela juntas: as duas consultam, as duas não acham, as duas
inserem. Dois pedidos, duas vendas, uma peça no galpão.

Um índice único em `(company_id, channel_id, external_id)` transforma a segunda
inserção em conflito, e o serviço o traduz em "já recebido" — que é a resposta
certa, e a única que não depende de sorte de agendamento. Há caso com **dez
entregas simultâneas** gerando um pedido só.

## 4. O pedido não vira venda sozinho

Todo outro documento deste sistema nasce de alguém autenticado que responderá por
ele. Este nasce de um desconhecido na internet.

Por isso existe `recebido`, um estado a mais no começo. Não é burocracia: é o
lugar onde um pedido pode ser examinado, recusado ou cancelado **antes** de
existir como venda — antes de baixar estoque, gerar título e entrar no
faturamento. Gravar direto como venda tornaria cada teste de fraude e cada
duplicata do marketplace um estorno contábil.

**Receber não recusa por falta de estoque**, e isso é deliberado: o cliente já
pagou do outro lado. Um pedido descartado em silêncio seria uma venda paga que o
sistema não sabe que existe, e o cliente cobraria o envio. A conferência acontece
no aceite, onde há uma pessoa para ler a resposta.

**De `aceito` não sai nada.** Depois do aceite quem tem estado é a venda. Desfazer
é uma **devolução** no módulo de Vendas, que estorna estoque e título — não é um
botão aqui. Dois gatilhos garantem isso no banco: o pedido que virou venda não se
apaga, e o aceite não se desfaz por `UPDATE`.

**Recusado e cancelado são separados** apesar de terminarem no mesmo lugar: quem
recusou foi a empresa, quem cancelou foi o cliente. Num marketplace as duas
contam em indicadores diferentes, e uma delas pune a conta.

## 5. A vitrine pública: a única borda que atende quem não entrou

Todo o resto da API exige identidade, empresa ativa, módulo contratado e
permissão. Aqui não há nada disso.

### O único ponto do sistema que lê sem escopo

A vitrine é anônima, então no instante da consulta ainda não há empresa para
publicar em `app.company_id`. Com a RLS valendo, a busca pela chave devolveria
zero linhas — e a vitrine responderia "loja não encontrada" para toda loja que
existe.

`nexora_ecommerce_canal_por_chave` é `SECURITY DEFINER` e roda por fora da
policy. Três restrições a tornam aceitável, e as três estão testadas:

1. devolve **apenas** os dois identificadores — nada de nome, credencial ou
   depósito; quem quiser mais abre transação com escopo como todo o resto;
2. só enxerga canal **ativo** e não removido;
3. `STABLE`, com `search_path` fixo — sem ele, um schema plantado na frente do
   `public` trocaria a tabela lida.

Um teste reprova se o retorno ganhar uma coluna, para que a conversa aconteça
antes e não depois.

### O gate de módulo não pode ser um decorador aqui

`@RequiresModule` lê a empresa do contexto **autenticado**, e na vitrine a
empresa só passa a existir depois de a chave ser resolvida. O gate foi para
dentro de `resolverCanal`. Sem isso, desligar a Loja fecharia todas as telas
internas e deixaria a **vitrine no ar, vendendo** — o pior desfecho possível,
porque ninguém estaria olhando. Verificado nos dois sentidos.

### 404 para tudo o que não serve

Canal inexistente, canal desligado, módulo não contratado: a mesma resposta, sem
mensagem. Um 403 dizendo `MODULE_NOT_LICENSED` está certo na API interna, onde
quem lê é o cliente; aqui entregaria a um desconhecido que a empresa usa este
sistema e não pagou por este módulo.

### O que nunca sai daqui

Custo, fornecedor e saldo exato. A resposta é montada **campo a campo**, e não
espalhando o objeto do serviço: um `...item` faria toda coluna nova vazar para a
internet no dia em que alguém a acrescentasse, sem revisão e sem aviso.

A borda é **somente leitura**. O pedido entra pela borda autenticada, pelo
adaptador do canal. Um `POST` anônimo seria um formulário aberto para encher a
fila de pedidos falsos — e, pior, para segurar estoque de graça, porque pedido
em `recebido` some da vitrine.

## 6. A credencial do marketplace não mora no banco

`credential_ref` guarda o **nome** da variável de ambiente que contém o token no
servidor do cliente (`NEXORA_CANAL_ML_TOKEN`), nunca o token. Um segredo em
coluna entra no dump de backup, no log de uma consulta lenta e na tela de quem
tem leitura no banco — e um token de marketplace vende em nome da empresa. É a
mesma regra da chave privada de licenciamento (`SECURITY.md`).

O schema recusa qualquer coisa que não pareça um nome de variável. É uma rede:
quem colar o token ali por engano recebe erro de validação em vez de gravar um
segredo.

## 7. O contrato do canal externo, e o runtime que não existe

`CanalDeVenda` segue a disciplina do sidecar fiscal: **ausência de resposta não é
falha**. Tempo esgotado, 502, JSON ilegível — do outro lado o anúncio **pode** ter
sido criado. Ler o silêncio como falha faz a loja criar o anúncio duas vezes, com
a praça punindo a conta por duplicidade.

`sincronizarEstoque` é separado de `publicar` de propósito: a quantidade muda a
cada venda e o resto do anúncio quase nunca. Reenviar tudo a cada baixa poria a
loja no limite de requisições da praça — e em algumas delas, republicar reinicia
a posição do anúncio na busca.

`pedidosDesde` existe **além** do webhook, não no lugar dele: webhook se perde. A
idempotência no banco é o que torna os dois caminhos seguros ao mesmo tempo.

**Nenhum adaptador está implementado.** `CanalNaoConfigurado` devolve
`indeterminado` em todo método, que é a resposta honesta — não há marketplace do
outro lado.

## O que falta

- **Os adaptadores de marketplace** (Mercado Livre, Shopee). O contrato está
  fechado; cada praça é um adaptador, um por vez.
- **Telas de formulário** para canal e anúncio. Hoje a listagem existe e a edição
  é pela API.
- **A vitrine como página**, com carrinho e checkout. O que existe é a API de
  catálogo; a loja em si pode ser qualquer front consumindo `/vitrine/:chave`.
- **Preço por canal em lista**, se algum dia for preciso mais do que o override
  por anúncio.
