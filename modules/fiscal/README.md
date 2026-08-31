# Módulo Fiscal

Documento fiscal eletrônico: NF-e, NFC-e e NFS-e. Esta é a fase de maior risco
do `ROADMAP.md`, e a única em que errar **não produz um número errado** — produz
uma nota que a SEFAZ autoriza e o fisco glosa meses depois, pelo cliente.

## O que já existe

Só o **domínio puro** (`src/domain/`): regra de negócio sem NestJS, sem ORM e sem
HTTP. Nada aqui toca banco ou rede, e o módulo ainda **não está registrado** em
`apps/api/src/modules/installed.ts` — não há tabela, rota nem tela.

| Arquivo       | O que decide                                            |
| ------------- | ------------------------------------------------------- |
| `cfop.ts`     | Se o CFOP escolhido corresponde ao que a operação **é** |
| `situacao.ts` | CST × CSOSN, e qual dos dois o regime da empresa usa    |
| `tributos.ts` | ICMS, FCP, ST, IPI, PIS, COFINS e DIFAL de um item      |

## Três decisões que valem revisão

### 1. O primeiro dígito do CFOP não é escolha, é consequência

Ele é função do sentido (entrada/saída) e do âmbito (mesmo estado, outro estado,
exterior). Um `5102` numa venda interestadual declara operação interna — outra
alíquota, outra obrigação acessória. Como o dígito é **derivável** do que já se
sabe da operação, `conferirCfop` deriva e confere, e a frase de recusa diz o
código certo (`6102`) em vez de "CFOP inválido": quem está com a nota na mão
precisa saber o que colocar no lugar.

Os três últimos dígitos — a natureza — não se derivam. Este módulo recusa a
combinação impossível; não adivinha a natureza.

### 2. A ordem do arredondamento é parte da regra

No XML, base (`vBC`) e imposto (`vICMS`) são campos de **duas casas**, e a SEFAZ
reconfere o segundo a partir do primeiro — do valor que a nota **declarou**, não
do que o emissor tinha internamente.

```
base cheia:     10,026 × 18% = 1,80468  → 1,80
base declarada: 10,03  × 18% = 1,8054   → 1,81   ← é este o certo
```

Um centavo, e a rejeição chega como código de validação, sem falar em
arredondamento. Então: arredonda a base, **e só então** aplica a alíquota. O caso
de teste usa exatamente esses números — com números que batem nos dois caminhos,
o teste passaria sem testar nada.

### 3. No Simples com ST, o ICMS próprio não é destacado — mas é abatido

Parece redundante e não é. No Simples o ICMS vai na guia única e não aparece na
nota; ainda assim ele é abatido do ST, pelo motivo de sempre (senão a operação é
tributada duas vezes). Zerar o próprio junto com o destaque inflaria o ST em
exatamente o valor do ICMS — e o número sai **plausível**: ninguém percebe
olhando a nota.

## O CRT 2, que merece confirmação com o contador

`usaCsosn` trata **CRT 2 — "Simples Nacional, excesso de sublimite" — como regime
normal**: destaca ICMS e usa CST, não CSOSN. O entendimento é que quem excedeu o
sublimite recolhe o ICMS fora da guia única, pelas regras normais.

É a regra mais consequente deste arquivo e a mais fácil de errar nos dois
sentidos, então está isolada numa função só, com teste próprio. **Vale confirmar
com a contabilidade do cliente antes da primeira emissão real.**

## A regra tributária: como uma regra é escolhida

Cada dimensão aceita **nulo como curinga**, e vence a mais específica que casa. A
precedência é fixa:

```
produto > NCM > UF de destino > perfil do cliente > operação
```

"Mais específica" precisa ser uma **ordem total**, senão duas regras empatam e o
banco devolve uma das duas conforme a ordem física das linhas — que muda com um
`VACUUM`. O mesmo pedido daria impostos diferentes em dias diferentes, sem erro
nenhum. Duas coisas garantem isso, e as duas ficam **no banco**:

1. **`specificity` é coluna gerada.** A aplicação não a escreve e não tem como
   esquecer de recalculá-la (defeito 4 do `CLAUDE.md`).
2. **`NULLS NOT DISTINCT` no índice único.** O padrão do PostgreSQL trata cada
   nulo como distinto de qualquer outro, então a unicidade comum deixaria entrar
   **duas regras curinga idênticas** — as duas com especificidade zero, e o
   imposto saindo de uma delas sem critério. Sem essa cláusula, a garantia 1 não
   vale nada.

As duas foram conferidas **por sabotagem**: sem a coluna gerada, a curinga passa
a vencer a regra específica e seis casos reprovam.

A resolução é **uma consulta**. A alternativa óbvia — trazer as regras da empresa
e escolher em JavaScript — é o defeito 3, que já apareceu três vezes neste
projeto: a janela some com a regra que estava fora dela, e o sistema afirma que
"não há regra para este produto" enquanto ela existe. Há caso com **trezentas
regras cadastradas** justamente para provar que o número não muda nada.

### O que a tabela ainda não faz: vigência

Não há `valid_from`/`valid_to`. Alíquota muda por lei, e uma mudança agendada
para o dia 1 precisaria disso. Ficou de fora porque **período que se sobrepõe
reabre exatamente o empate** que o resto da tabela existe para impedir, e
impedi-lo de verdade pede constraint de exclusão com `btree_gist` — extensão que
exige privilégio que a migration não tem no cliente.

Não quebra documento antigo: o imposto calculado é gravado no documento como
**fato daquela emissão**, e não recalculado na leitura. Trocar a alíquota hoje
não mexe na nota de ontem.

## O documento fiscal: o número não volta

Assim que um documento existe com número, aquele número é dele **para sempre** —
rejeitado, denegado ou cancelado. A numeração é sem lacuna por exigência legal, e
o buraco só é aceito quando existe uma **inutilização** registrada junto à SEFAZ
dizendo que aquele número nunca virou nota.

Três consequências, todas no banco:

1. **A linha do documento não é apagada.** Um gatilho recusa o `DELETE` de
   qualquer documento numerado — rascunho pode sumir, porque nunca teve número.
   A linha é a prova de onde o número foi parar.
2. **O índice único do número não filtra por situação.** Um índice parcial que
   ignorasse cancelada deixaria o número ser reemitido, e a SEFAZ recusaria a
   segunda com um código que não fala de numeração.
3. **A unicidade inclui a filial.** Sem ela, a primeira nota da segunda loja
   colide com a primeira da matriz — o defeito 4.1 do `CLAUDE.md`, que já travou
   cinco séries de três módulos. Aqui seria pior: a filial ficaria sem conseguir
   emitir, e emitir é faturar.

As três foram conferidas **por sabotagem**.

### O rejeitado volta com o mesmo número

É o caminho legal do documento recusado: corrigir e retransmitir. Emitir outro
deixaria o número anterior sem destino.

### A denegada não se cancela nem se inutiliza

O caso que mais gera tentativa errada. A nota nunca foi autorizada, então não há
o que cancelar; e para a SEFAZ o número **já consta como usado**, então também
não se inutiliza. A frase de recusa diz isso e manda emitir outra.

### O prazo de cancelamento vem da UF

24 horas na maioria dos estados, diferente em alguns — é coluna da série, não
constante no código. Fixá-lo aceitaria um cancelamento vencido em algum estado, e
aí a SEFAZ recusa **depois** de o operador já ter avisado o cliente.

### O ambiente é gravado na nota, não só na série

Trocar a série para produção não pode reescrever a história das notas de
homologação que já saíram: elas continuam sem valor fiscal, e a tela precisa
continuar dizendo isso.

## O contrato com o sidecar, e a regra que ele não pode quebrar

A emissão não é escrita em Node (`ARCHITECTURE.md` §2.3): vive num contêiner
separado, com o certificado A1 num volume só dele, alcançável apenas pela rede
interna. `EmissorFiscal` é a única coisa que o módulo sabe sobre ele — assinar,
transmitir, consultar, cancelar, corrigir, inutilizar.

**Ausência de resposta não é falha.** Tempo esgotado, conexão recusada, 502 do
proxy, JSON ilegível, situação desconhecida: tudo volta como
`{ tipo: "indeterminado" }`, porque do outro lado a nota **pode** ter sido
autorizada.

É o defeito clássico de integração fiscal, e ele custa nota duplicada: o código
lê o silêncio como falha, alguém manda de novo, e agora há duas notas para a
mesma venda — a segunda só sai com cancelamento, justificativa e dentro do prazo.

Por isso `indeterminado` é um resultado de primeira classe, e não um `catch` no
chamador: um erro lançado convida ao retry, e o retry é exatamente o que não pode
acontecer. A única saída é **consultar pela chave**. Dezessete casos cobrem cada
forma de não-resposta contra um servidor HTTP de verdade, e a garantia foi
conferida por sabotagem.

Lançar continua certo para o que nunca chegou à SEFAZ — corpo malformado,
documento sem itens. Esses são defeito nosso.

### O runtime ainda não está escolhido, e isso é deliberado

O contrato está fechado; o runtime é troca de contêiner. A recomendação é **.NET
8** (assinatura XMLDSig na biblioteca padrão, cauda longa de contingência e
eventos mais coberta, binário auto-contido), mas ela não deve ser tomada por
leitura de documentação: pede duas semanas de teste contra a homologação da SEFAZ
da UF do primeiro cliente. O raciocínio inteiro está em `ARCHITECTURE.md` §2.3.1.

## O que este módulo não faz

**Não decide a alíquota.** Ele recebe a regra pronta e aplica. Qual regra vale
para este produto, nesta operação, para este destino é assunto da tabela de regra
tributária — outra fatia, e outro tipo de erro.

## Pendente

- Borda HTTP e telas do módulo (é o que falta para ele deixar de ser código
  inalcançável e virar produto)
- O sidecar em si, e a escolha do runtime
- Emissão de verdade: montar o documento a partir de uma venda, numerar,
  transmitir e registrar o evento
