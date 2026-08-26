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

## O que este módulo não faz

**Não decide a alíquota.** Ele recebe a regra pronta e aplica. Qual regra vale
para este produto, nesta operação, para este destino é assunto da tabela de regra
tributária — outra fatia, e outro tipo de erro.

## Pendente

- Regra tributária por empresa (a tabela que decide a tributação)
- Schema: documento, itens, eventos e série
- `FiscalDocumentPort` e o adaptador do sidecar — **o runtime (Python ×
  .NET/ACBr) ainda não está decidido**; `ARCHITECTURE.md` §2.3 fixou o formato e
  deixou o runtime para esta fase.
