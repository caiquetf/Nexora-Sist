# @nexora/module-registry — Cadastros

O primeiro módulo de negócio, e por isso também a **prova do sistema de
módulos**: se alguma coisa do kernel só funcionava para o próprio kernel,
aparece aqui.

Ele é a base sobre a qual estoque, vendas, compras e financeiro se apoiam — e
não depende de nenhum outro módulo.

## Estrutura

    src/module.manifest.ts   identidade, dependencias, permissoes, slots
    src/domain/              regra de negocio pura, sem framework
    src/schema/              tabelas em Drizzle, para o ScopedDb
    src/migrations/          o SQL que cria essas tabelas
    src/__tests__/           casos que exigem um PostgreSQL de verdade
    src/index.ts             o que o modulo exporta

## O que já existe

**Documento (`src/domain/documento.ts`).** CPF e CNPJ, validação por módulo 11.
O CNPJ **alfanumérico** (IN RFB 2.229/2024, valendo desde julho de 2026) passa
pelo mesmo caminho do numérico: cada caractere vale `ASCII - 48`, e para `0`–`9`
isso devolve o próprio dígito. Não há "modo novo" e "modo velho" de propósito —
uma base de cliente vai ter os dois formatos convivendo por anos, e um sistema
que precise saber de antemão qual é qual erra justamente na virada. O caso do
exemplo oficial da Receita (`12.ABC.345/01DE-35`) está no teste.

**Parceiros (`registry_partners`).** Uma tabela para cliente e fornecedor, não
duas: a mesma empresa é as duas coisas com frequência — a gráfica que imprime o
talão e compra papel —, e duas tabelas obrigariam a cadastrar a mesma pessoa
duas vezes, com dois endereços que divergem no primeiro mês. `roles` diz o que
ela é, e nada impede que seja ambas.

**Produtos, categorias e unidades.** Categoria é hierárquica com caminho
materializado, mantido pelo banco — inclusive ao mover um ramo inteiro. Unidade
é por empresa, e a conversão é **por produto**: "caixa" não tem quantidade fixa,
a de refrigerante tem 12 e a de cerveja tem 24. Os campos fiscais (NCM, CEST,
origem) são coletados aqui e usados na Fase 11: descobrir lá que o dado nunca
foi coletado significaria revisitar o cadastro inteiro do cliente.

**Unidades padrão (migration `0009`).** Toda empresa nasce com as dezesseis
unidades comuns (UN, PC, PAR, JG, KIT, CX, PCT, DZ, MC, ROLO, CM, M, ML, L, G,
KG): antes, o primeiro produto exigia cadastrar uma unidade, e a loja não sabe
que precisa. Quem semeia é um **gatilho em `companies`**, e não cada caminho que
cria empresa — a instalação, a tela de empresas e o que vier depois —, porque
depender de cada um lembrar é depender de ninguém esquecer. A lista continua
sendo da empresa: a loja desativa, renomeia e acrescenta. O formulário oferece
só as ativas e mais a que o produto já tem, mesmo desativada (defeito 3 do
`CLAUDE.md`: a lista de escolha precisa conter o valor que o documento já tem).

**Preço de compra, custo e markup (migration `0010`).** A linha de preços do
Venda Plus: preço de compra, custo financeiro (%), custo, markup e venda. Com
preço de compra, o **custo é do banco** — um gatilho calcula compra × (1 + %),
inclusive quando alguém grava só o custo direto (defeito 4 do `CLAUDE.md`). Sem
compra, o custo é digitado, como antes. O **markup não é coluna**: é a razão
entre venda e custo, e guardado seria um terceiro número para divergir. Na
tela, digitar o markup muda o preço; mudar o custo muda o markup e deixa o
preço da etiqueta onde estava. A importação que traz o custo tira o preço de
compra da ficha — sem isso, o gatilho trocaria o custo do arquivo pelo da
compra antiga, calado. O pedido ao fornecedor sugere o preço de compra, e não
o custo. Não há "preço a prazo": a regra da loja é o desconto do Pix e do
dinheiro (`sales`), sobre um preço só.

**Etiqueta de prateleira (migration `0011` e `apps/web/src/app/etiquetas`).**
O desenho das etiquetas que a loja já usa: nome da loja, número sobre as barras
(EAN-13, codificado em `ean13.ts` — três tabelas da norma, sem dependência),
preço à esquerda e, no modelo de roupa, o tamanho (atributo "Tamanho") à
direita, e o **nome na etiqueta** embaixo. Esse nome abreviado é coluna própria,
de até 30 letras, porque cortar o nome pelo tamanho tira justamente a palavra
que distingue um produto do outro; e a letra diminui até caber, em vez de
cortar. A folha (`folha.ts`) é a da loja — 216 × 280 mm, 5 × 12 etiquetas de
38 × 21 mm — e pode começar em qualquer posição, para aproveitar a folha usada
pela metade. A página fica fora do grupo `(app)`, sem menu, e imprime em margem
zero: as posições são medidas da borda do papel.

**Fila de etiquetas (migration `0012`, `registry_label_queue`; tela em
Cadastros › Etiquetas).** Como a tela de impressão do sistema anterior: o botão
Etiqueta da lista de produtos e o fim da entrada por nota **mandam para a fila**,
e quem imprime abre a fila depois e junta tudo numa folha só — em vez de gastar
uma folha de sessenta para cada produto. A fila fica no banco, e não no
navegador, porque quem confere a mercadoria no celular não é quem imprime no
notebook; e é da **empresa**, não de cada pessoa, como era no papel. O mesmo
produto no mesmo modelo é uma linha só, e mandar de novo **soma**. A linha sem
código de barras válido ou sem preço fica de fora da folha, e a folha diz qual
ficou: travar a impressão inteira por um produto pararia o resto. Sem auditoria:
é fila de trabalho, limpa por quem imprimiu, e não muda preço nem estoque.

**Tipo de etiqueta na ficha (migration `0013`, `label_model`).** Produto ou
roupa é do **produto**, como no sistema anterior: a camiseta sai sempre na de
roupa. Mandar para a fila sem dizer o modelo usa o da ficha (a linha ainda pode
mudar, para a exceção), e a impressão escolhe **um tipo por vez** — cada um tem o
próprio desenho —, e depois tira da fila só as daquele tipo. A importação lê o
tipo pelo texto ("ETIQUETA ROUPAS", "acessório"), e não pelo número do modelo no
sistema antigo, que é de cada instalação; e coluna ausente não muda o tipo nem
apaga o nome na etiqueta, para reimportar uma planilha de preços sem desfazer o
que a loja digitou.

**Importação cria o que falta.** Categoria do arquivo que o cadastro não tem é
criada antes dos lotes (o ensaio só diz quais seriam), em vez de recusar a
linha: obrigar a loja a cadastrar trinta grupos à mão antes de migrar é onde a
migração para. `>` separa nível; a barra **não**, ao criar — o sistema anterior
chama grupo de "BANHOS/ COLÔNIAS/ LIQUIDOS", e isso é um nome só. A coluna
**tamanho** vira o valor do atributo "Tamanho" (criado se não existir, e o valor
entra na lista fechada sem distinguir maiúscula), que é o que a etiqueta de roupa
lê; vazio não mexe no tamanho que o produto já tem.

**Código automático do produto (`codigoDeBarrasDaLoja`, em `domain/gtin.ts`).**
Produto novo com o código em branco recebe o **próximo número da loja**: o SKU
em dez dígitos e o código de barras `1` + número em onze dígitos + verificador
do EAN-13 — `1000000025156` é o produto 2515. É o padrão do Venda Plus, e é por
isso que vale aqui: as etiquetas já coladas seguem bipando. O próximo número é
o maior já usado em **qualquer** código da loja (de barras, de unidade
alternativa ou SKU só de dígitos), inclusive de produto excluído — a etiqueta
dele pode seguir colada, e reaproveitar o número biparia o produto errado. Uma
trava por empresa, até o fim da transação, impede que dois cadastros
simultâneos leiam o mesmo maior. O GS1 reserva o prefixo `2` para uso interno,
e não o `1`; fica o `1` porque é o que a loja já tem em milhares de etiquetas.

**Importação por CSV.** O risco §10 do briefing: migrar do ERP legado é o
obstáculo comercial da venda. Idempotente pelo código do produto — rodar o mesmo
arquivo de novo atualiza, não duplica —, parcial com relatório linha a linha, e
com **ensaio** que percorre o arquivo inteiro sem gravar nada.

**Características (`registry_attributes`, `registry_attribute_values`).** Santo,
material, tamanho, acabamento: o que distingue uma peça de outra numa loja de
artigos religiosos, e que categoria sozinha não diz — a mesma imagem de São
Bento é "Imagens" e também é "resina, 30 cm". O valor é uma **lista fechada por
atributo**, e não texto livre no produto: "Resina", "resina" e "Resina " seriam
três materiais no filtro. O formulário sugere os valores existentes e cria o que
faltar; a unicidade é por `lower(valor)` no banco, e a criação concorrente usa
`ON CONFLICT DO NOTHING` — ler-e-depois-gravar deixaria dois cliques criarem o
mesmo valor duas vezes.

O vínculo produto → valor carrega o **atributo na chave**
(`(company_id, attribute_id, value_id)`): sem ele, um produto podia ter "Tamanho
= Resina", com as duas linhas no escopo certo e a RLS aprovando as duas — a
variante do defeito 1 do `CLAUDE.md`. Desativar um valor só o tira das
sugestões; quem já o tem continua com ele.

**Variações (`registry_products.variant_of`).** A mesma imagem em 20, 30 e 40
cm são produtos **diferentes** — código, código de barras, preço e saldo
próprios, porque é assim que se vende e se conta —, ligados a um principal. Um
nível só: o gatilho `variant_check` recusa variação de variação e principal que
vire variação, com `FOR UPDATE` no principal para que duas gravações simultâneas
não montem a cadeia que cada uma sozinha recusaria.

**Pacote do segmento (`src/domain/pacotes.ts`).** Categorias e características
de partida para artigos religiosos, aplicadas por um botão em Características.
Idempotente: aplicar de novo só acrescenta o que falta, e nunca renomeia nem
apaga o que a loja já mudou. É dado de partida, e não regra: depois de aplicado,
é cadastro da loja como qualquer outro.

**Tabelas de preço (`registry_price_tables`, `registry:0007`).** "Paróquias",
"Revenda": um ajuste percentual sobre o preço de venda e, quando precisa, preço
**fixo** por produto. O cliente aponta para no máximo uma tabela
(`registry_partners.price_table_id`, chave composta por empresa). A ordem de
resolução é curta de propósito (`src/domain/tabela-de-preco.ts`): preço fixo →
preço de venda com o ajuste, arredondado pela moeda → preço de venda. Tabela
desativada volta ao preço de venda **inteira**, fixos inclusive.

Vendas não sabe que tabela existe: a ponte da aplicação passa o cliente ao
catálogo, e `precosParaCliente` resolve o preço **na transação que a ponte já
abriu** (recebe o executor, em vez de abrir outra — defeito 2). O documento
congela o preço do momento: mudar a tabela não mexe em orçamento já feito.

Mexer em tabela, e **escolher a tabela de um cliente**, exige
`registry.product.manage` — a mesma permissão de quem muda o preço do produto.
Por isso a escolha tem rota própria (`PUT /registry/partners/:id/price-table`)
e não está no `PATCH` do parceiro, que o operador usa: dar a tabela de revenda a
um cliente é dar desconto.

## A busca de produto, e o que ela ensinou sobre RLS

O catálogo tem uma coluna `search_text` — nome, código e código de barras
normalizados (minúsculas, sem acento) — e uma tabela `registry_product_terms`
com **uma linha por palavra**, mantida pelo banco por gatilho.

Parece elaborado, e a primeira versão não era: era um índice GIN sobre
`to_tsvector`. Medindo com 200 mil produtos, ele **nunca era usado** pelo papel
da aplicação — ~700 ms por busca, com o plano varrendo todas as linhas da
empresa.

A causa vale para o produto inteiro:

> Uma cláusula de RLS é uma **barreira de segurança**. O planejador só aplica
> uma condição do usuário antes dela se essa condição for `leakproof` — se não
> puder revelar o conteúdo de uma linha que a policy esconderia. `@@` (busca
> textual) e `LIKE` **não são**. Sob RLS, eles só rodam como filtro sobre as
> linhas que a policy já liberou, e o índice deles vira enfeite.

Testado nos três caminhos — GIN simples, token da empresa dentro do texto, e
índice composto com `btree_gin`. Nos três o plano dirigiu pela `company_id` e
filtrou o texto depois.

O que **é** leakproof: `=`, `<` e `>=` em texto. Então a busca virou um
intervalo de prefixo sobre a tabela de termos. Mesmos 200 mil produtos:

| Consulta                          | p95 medido |
| --------------------------------- | ---------- |
| Busca por texto                   | < 5 ms     |
| Filtro por subárvore de categoria | < 5 ms     |
| Código de barras (o balcão)       | < 5 ms     |
| Contagem para a paginação         | < 100 ms   |

Os valores oscilam entre execuções — a tabela é ordem de grandeza, não promessa
de número. Quem cobra o limite é o teste.

O critério de saída da fase é 300 ms. `src/__tests__/desempenho.test.ts` carrega
os 200 mil de verdade e mede; roda com `NEXORA_TESTE_DE_CARGA=1`, e o CI o
executa num passo próprio.

**Consequência para os próximos módulos:** qualquer busca textual sob RLS tem o
mesmo problema. O caminho é o mesmo — termos normalizados e intervalo de
prefixo — e não um índice de texto que parece funcionar em desenvolvimento,
onde se costuma consultar como dono do banco e sem escopo publicado.

## Regras que valem aqui

- Este módulo **nunca** importa outro módulo. Use evento de domínio ou porta
  declarada por quem consome.
- Toda tabela nasce com `company_id` e RLS — as **duas** barreiras, porque
  nenhuma delas avisa quando falta. `src/__tests__/isolamento.test.ts` prova as
  duas separadamente, e lê a lista de tabelas do **catálogo do banco**, para que
  a tabela que um caso futuro acrescentar entre sozinha na verificação.
- Dinheiro em `NUMERIC`, nunca `float`. Use os helpers de `@nexora/core`.
- **PATCH: ausente é "não mexa", vazio é "apague".** Schema de atualização vem
  de `parcialParaPatch` (`@nexora/contracts`), nunca de `.partial()` — o
  `.partial()` do Zod mantém os `.default()`, e um PATCH só com o nome chegava
  ao serviço com `addresses: []`, apagando os endereços do parceiro. E texto
  vazio vira `null`, e não `undefined`: sem isso não há como corrigir um código
  de barras errado. Ver `ARCHITECTURE.md` §6.1.
- **Importação nunca falha inteira por causa de uma linha.** Linha ruim vira
  erro no relatório, com número da linha e coluna. Isso inclui o código
  repetido dentro do próprio arquivo: um `INSERT` recusado pelo índice único
  aborta a transação e leva o lote junto.

## Testes

Os casos de domínio e de manifesto rodam sozinhos. Os de isolamento exigem
PostgreSQL, e criam o **próprio banco** (`nexora_registry_test`) — não o
`nexora_test` do kernel, que só tem as migrations do kernel. Uma verificação de
RLS que rodasse lá enxergaria estas tabelas apenas se este pacote tivesse rodado
antes, passando ou não conforme a ordem; verificação que depende da ordem dá a
pior das garantias, a de que parece verificar.

```bash
export TEST_ADMIN_DATABASE_URL=postgresql://nexora:nexora@127.0.0.1:5432/nexora_test
export TEST_APP_DATABASE_URL=postgresql://nexora_app:nexora@127.0.0.1:5432/nexora_test
pnpm --filter @nexora/module-registry test
```

As URLs apontam para o banco do kernel só para dizer **onde é o servidor** e
**com quais papéis conectar**; o banco de teste sai delas com outro nome.
