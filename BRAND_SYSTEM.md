# BRAND_SYSTEM.md

Identidade visual do NEXORA. Este documento é a fonte das decisões visuais; os
valores vivem em `apps/web/src/design/tokens.css`, e é lá que a interface os lê.

- **Status:** v1.0 — tokens implementados na Fase 4
- **Origem:** especificação de marca fornecida pelo cliente, com três ajustes de
  contraste registrados em §4

---

## 1. Conceito

**Conectar. Organizar. Evoluir.** O NEXORA liga vendas, estoque e financeiro num
ecossistema só.

A marca transmite tecnologia, confiança, integração e organização — e faz isso
por **geometria, tipografia, espaçamento e interface**, nunca por clichê visual.
Estão explicitamente fora: cérebro digital, robô, circuito, globo, engrenagem,
raio, escudo, aperto de mãos, neon, estética gamer ou de criptomoeda.

Direção: **tech + corporate**. Deve parecer caro sem parecer complicado.

---

## 2. Tipografia

| Papel     | Família           | Uso                                                                |
| --------- | ----------------- | ------------------------------------------------------------------ |
| Principal | Plus Jakarta Sans | Interface inteira: títulos, tabelas, formulários                   |
| Técnica   | JetBrains Mono    | **Uso limitado**: código de instalação, SKU, versão, identificador |

Hierarquia: H1/H2 **700**, H3 **600**, corpo **400**, rótulos **500**, botões
**600**, números importantes **700**.

**As fontes são embarcadas no artefato, nunca vindas de CDN.** A razão está em
`THIRD_PARTY_LICENSES.md` §3.3: cliente com rede fechada é cenário contratado, e
uma dependência externa degradaria a interface em silêncio na instalação mais
exigente.

Números em coluna usam `tabular-nums` (classe `.nx-numeric`). Sem isso, as
vírgulas de uma coluna de valores ficam em zigue-zague e conferir uma soma a olho
vira exercício — num ERP, essa é a tela mais usada.

---

## 3. Cor

**Azul = operação. Roxo = inteligência e inovação.** O roxo não domina a
interface; ele marca IA, automação e recurso premium.

| Papel              | Claro     | Escuro    |
| ------------------ | --------- | --------- |
| Preenchimento azul | `#2563EB` | `#2563EB` |
| Azul como texto    | `#2563EB` | `#60A5FA` |
| Acento (inovação)  | `#7C3AED` | `#A78BFA` |
| Fundo              | `#F8FAFC` | `#0B1120` |
| Superfície         | `#FFFFFF` | `#111827` |
| Texto              | `#0F172A` | `#F8FAFC` |
| Texto secundário   | `#64748B` | `#94A3B8` |

Funcionais — usadas **semanticamente**, jamais como decoração: sucesso, atenção,
erro, informação e neutro.

---

## 4. Os três ajustes de contraste

A especificação original foi medida contra a WCAG AA antes de virar código.
Três valores reprovaram e foram alterados. Não é preciosismo: um ERP é usado oito
horas por dia, e texto de baixo contraste cansa quem o lê mesmo quando ninguém
sabe dizer por quê.

| Onde                         | Especificado         | Medido | Decidido                                                     |
| ---------------------------- | -------------------- | ------ | ------------------------------------------------------------ |
| Texto sobre âmbar (atenção)  | branco (implícito)   | 2.15   | Texto **grafite** `#0F172A` (8.31)                           |
| Azul da marca no tema escuro | `#2563EB` como texto | 3.64   | `#60A5FA` **para texto**; `#2563EB` segue como preenchimento |
| Borda no tema escuro         | `#334155`            | 1.71   | `#475569`, e `#6B7B90` em controle                           |

E duas separações que a medição obrigou a existir:

- **`border` × `border-control`.** Divisória entre linhas de tabela é decoração e
  pode ser discreta. A aresta de um campo de texto é o que diz onde clicar — é
  informação, e a WCAG 1.4.11 exige 3:1. O cinza claro da marca mediria 1.48 ali.
- **`primary` × `primary-text`.** Um azul preenche um botão (o que contrasta é o
  branco **sobre** ele); o outro vira link ou rótulo (o que contrasta é ele
  **contra o fundo**). Um token só não resolve os dois — só parece resolver.

Tudo isso é verificado por `apps/web/src/design/contrast.test.ts`, que lê os
pares direto do CSS: token novo que reprove derruba o build.

---

## 5. Forma

- **Raio:** 8px padrão, 12px em componente maior, 16px em card especial.
- **Sombra:** discreta. A interface se estrutura por contraste, espaço e borda
  sutil — não por profundidade.
- **Espaço:** múltiplos de 4px.
- **Ícones:** Lucide (outline). Sem 3D, sem emoji, sem ícone sobrecarregado.
- **Movimento:** 150–250ms. Respeita `prefers-reduced-motion` — animação dispara
  enxaqueca e enjoo em parte das pessoas, e o sistema operacional já carrega essa
  escolha.
- **Alvo tocável:** mínimo 44px. O NEXORA roda no Android.

---

## 6. Responsividade

Desktop 1440px+, notebook 1280px, tablet 768px, celular **360–430px**. O celular
não é adaptação posterior: o critério de saída da Fase 4 é operar em 360px sem
rolagem horizontal.

Tabela em tela estreita **não** espreme quinze colunas — ganha uma apresentação
própria.

---

## 7. Logo

A identidade chegou: `N` diagonal em traço contínuo, com dois nós — o de baixo
conecta, o de cima evolui —, gradiente do azul da operação ao roxo da inovação,
e o descritor `ERP` sob o nome.

O que está no código hoje é uma **aproximação** desse símbolo, desenhada em SVG
em dois lugares e só neles:

| Onde             | Arquivo                        | Por que separado                                                                  |
| ---------------- | ------------------------------ | --------------------------------------------------------------------------------- |
| Interface        | `apps/web/src/shell/marca.tsx` | acompanha o tema por token, escala sem borrar, não custa requisição               |
| Aba do navegador | `apps/web/src/app/icon.svg`    | arquivo estático: ali não existe folha de estilo, então as cores são hexadecimais |

Quando o arquivo vetorial original estiver disponível, ele entra nesses dois
lugares e nada mais precisa mudar.

Duas armadilhas já custaram caro e estão registradas no próprio componente:

- `var()` **não resolve em atributo de apresentação do SVG** (`stop-color`,
  `fill`). Com o atributo, o gradiente nasce sem cor e o traço do `N` some,
  restando os dois pontos soltos. Use `style`.
- O `id` do gradiente é **por instância** (`useId`). A navegação desenha a marca
  duas vezes — barra de celular e gaveta — e, com `id` repetido, `url(#…)`
  resolve sempre no primeiro do documento; no desktop esse primeiro está em
  `display:none`, e o traço some de novo.

O símbolo ainda precisa ser produzido em: ícone do aplicativo Android,
instalador, site e material impresso. Versões necessárias: principal (símbolo +
NEXORA), horizontal (+ ERP), símbolo isolado, monocromática e negativa.

---

## 8. Regra que governa o desenvolvimento

Nenhum componente escreve valor literal de cor, espaço, raio ou tipografia.
Tudo vem de token. É o que permite trocar a identidade — inclusive a paleta
inteira — sem reescrever a aplicação.
