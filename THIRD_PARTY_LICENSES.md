# THIRD_PARTY_LICENSES.md

Inventário de dependências de terceiros do NEXORA ERP.

- **Status:** política ativa e verificada no CI (`scripts/check-licenses.mjs`)
- **Versão:** 0.1

---

## 1. Política

O Nexora é software proprietário distribuído em forma binária/empacotada. Isso
restringe quais licenças de terceiros podem ser incorporadas.

### 1.1 Permitidas

| Licença            | Obrigação ao distribuirmos                                  |
| ------------------ | ----------------------------------------------------------- |
| MIT                | Manter aviso de copyright e texto da licença                |
| ISC                | Idem                                                        |
| BSD-2 / BSD-3      | Idem; BSD-3 proíbe usar o nome do autor para promover       |
| Apache-2.0         | Manter avisos, `NOTICE` se existir, e declarar modificações |
| PostgreSQL License | Manter aviso                                                |
| Unlicense / CC0    | Sem obrigação                                               |

Cumprimento: um `THIRD_PARTY_NOTICES.txt` gerado automaticamente é incluído no
artefato entregue ao cliente e acessível na tela "Sobre" do produto.

### 1.2 Proibidas

| Licença                        | Motivo                                                           |
| ------------------------------ | ---------------------------------------------------------------- |
| **GPL-2.0 / GPL-3.0**          | Copyleft forte: vincular ao nosso código exigiria abrir o Nexora |
| **AGPL-3.0**                   | Copyleft de rede: alcança até uso via API. Inaceitável           |
| **SSPL**                       | Exigiria abrir toda a pilha de operação                          |
| **BUSL-1.1**                   | Não é open source; restringe uso comercial e produto concorrente |
| **Commons Clause** e variações | Proíbem venda                                                    |
| Sem licença declarada          | Sem licença = sem permissão. Nunca incorporar                    |

### 1.3 Caso a caso

| Licença                 | Condição                                                                                                                                                    |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **LGPL-2.1 / LGPL-3.0** | Aceitável apenas como biblioteca dinâmica, separável e substituível pelo usuário. Nunca estaticamente vinculada nem modificada. Requer aprovação registrada |
| **MPL-2.0**             | Aceitável — copyleft por arquivo. Modificação em arquivo MPL deve ser publicada; o restante do Nexora permanece proprietário                                |
| **EPL-2.0**             | Idem MPL, com análise                                                                                                                                       |
| Licença dupla           | Registrar explicitamente qual opção foi escolhida                                                                                                           |

### 1.4 Aplicação

1. **Verificação automática no CI.** Toda dependência tem a licença checada; PR
   que introduza licença proibida é reprovado.
2. **Este arquivo é gerado**, não editado à mão, a partir do lockfile.
3. **Dependência transitiva conta.** A verificação percorre a árvore inteira.
4. **Nenhuma dependência entra sem justificativa** (§46 do briefing). Toda adição
   responde: por que precisamos, o que substitui, qual a licença, quão mantida é.

---

## 2. Registro do Celerp

Registrado permanentemente para constar no histórico de propriedade intelectual do
projeto:

| Projeto              | Celerp                                                                                                                                      |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| Origem               | https://github.com/celerp/celerp                                                                                                            |
| Licenças             | BUSL-1.1 (kernel); MIT (10 módulos de negócio); LicenseRef-Proprietary (UI, geração de documentos, gateway, IA, conectores, backup, testes) |
| Uso no Nexora        | **Referência arquitetural exclusivamente.** Analisado e documentado em `CELERP_ANALYSIS.md`                                                 |
| Código incorporado   | **Nenhum.** Zero arquivos, zero trechos, zero textos, zero identidade visual                                                                |
| Obrigação decorrente | **Nenhuma**, por não haver incorporação                                                                                                     |

Justificativa completa em `CELERP_ANALYSIS.md` §2 e `LICENSING.md` §10.

---

## 3. Inventário

A preencher ao final da Fase 0, gerado automaticamente. Licenças esperadas das
dependências previstas em `ARCHITECTURE.md` §2 — **todas a confirmar pela
ferramenta, não pela expectativa**:

| Componente                 | Licença esperada   | Verificado |
| -------------------------- | ------------------ | ---------- |
| Node.js                    | MIT                | ☐          |
| NestJS                     | MIT                | ☐          |
| Next.js                    | MIT                | ☐          |
| React                      | MIT                | ☐          |
| TypeScript                 | Apache-2.0         | ☐          |
| Tailwind CSS               | MIT                | ☐          |
| shadcn/ui                  | MIT                | ☐          |
| TanStack Table             | MIT                | ☐          |
| Drizzle ORM                | Apache-2.0         | ☐          |
| Zod                        | MIT                | ☐          |
| PostgreSQL                 | PostgreSQL License | ☐          |
| node-postgres (`pg`)       | MIT                | ☐          |
| decimal.js                 | MIT                | ☐          |
| Argon2 (`@node-rs/argon2`) | MIT                | ☐          |
| Vitest                     | MIT                | ☐          |
| Playwright                 | Apache-2.0         | ☑ 1.62.1   |
| Nginx                      | BSD-2              | ☐          |
| Docker (engine)            | Apache-2.0         | ☐          |

A **instalação Windows** (`desktop/windows/`) distribui mais quatro
componentes, verificados à mão porque não passam pelo `check-licenses.mjs`:

| Componente                    | Licença                         | Como entra                                               |
| ----------------------------- | ------------------------------- | -------------------------------------------------------- |
| Node.js 22 (`node.exe`)       | MIT                             | binário oficial, hash em `dependencias.json`             |
| PostgreSQL 17 (EDB, binários) | PostgreSQL License              | `bin`, `lib` e `share` do zip oficial, hash conferido    |
| WinSW 2.12                    | MIT                             | executável que vira cada serviço do Windows              |
| Tauri 2 e crates da janela    | MIT / Apache-2.0, cinco MPL-2.0 | compilados na janela; MPL sem modificação (§1.3)         |
| Inno Setup 6                  | Inno Setup License              | ferramenta de build; o stub do instalador é distribuível |

Os cinco crates MPL-2.0 (`cssparser`, `cssparser-macros`, `selectors`,
`dtoa-short`, `option-ext`) entram sem modificação, que é a condição da §1.3.
Na lista de crates aparecem também opções LGPL, sempre como alternativa
(`MIT OR Apache-2.0 OR LGPL-2.1-or-later`), e a escolha aqui é a permissiva.

O **Playwright** entrou na Fase 4, como dependência **apenas de
desenvolvimento**: ele dirige o navegador nos testes de ponta a ponta e nunca
entra no artefato instalado no cliente. Foi verificado à mão porque
`scripts/check-licenses.mjs` roda com `--prod` — de propósito: o que precisa
passar pela política é o que é **distribuído**.

O navegador que ele baixa (Chromium, BSD-3-Clause e outras) fica na máquina de
quem desenvolve e no runner do CI, nunca no servidor do cliente.

### 3.1 Exceções aprovadas (LGPL — seção 1.3)

| Pacote                 | Licença           | Como entra                                                                | Decisão                                                                                                                                                                                         |
| ---------------------- | ----------------- | ------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@img/sharp-libvips-*` | LGPL-3.0-or-later | Dependência transitiva do Next.js, via `sharp`, para otimização de imagem | **Aprovado.** libvips entra como binário nativo pré-compilado, carregado dinamicamente, não modificado e substituível pelo usuário — exatamente a condição da seção 1.3. Aprovado em 2026-08-18 |

Encontrada pelo `scripts/check-licenses.mjs` na primeira execução, o que é o
comportamento esperado: a verificação existe para que uma licença copyleft
entrando por dependência transitiva vire uma decisão registrada, e não uma
descoberta em auditoria de cliente.

Se a otimização de imagem do Next.js for desligada no futuro, `sharp` sai da
árvore e esta exceção deixa de ser necessária.

### 3.2 Pontos de atenção já identificados

- **Fontes e ícones** costumam ter licença própria (SIL OFL, CC-BY). Verificar
  antes de embarcar no design system, inclusive quanto a uso comercial.
  **Verificado e decidido na Fase 4** — ver §3.3.
- **Bibliotecas de PDF e código de barras** variam bastante — algumas são
  GPL ou têm variante comercial paga. Verificar antes de escolher.
- **Componentes de UI "gratuitos"** às vezes trazem cláusula de não revenda.
  Ler antes de adotar.
- **`psycopg2`** (LGPL-3) apareceu nas dependências do Celerp. Não é relevante
  para a stack Node escolhida, mas serve de lembrete de que uma dependência
  aparentemente trivial pode trazer copyleft.

### 3.3 Fontes embarcadas no artefato

| Família           | Licença     | Uso comercial | Redistribuição embutida |
| ----------------- | ----------- | ------------- | ----------------------- |
| Plus Jakarta Sans | SIL OFL 1.1 | Permitido     | Permitida               |
| JetBrains Mono    | SIL OFL 1.1 | Permitido     | Permitida               |

A OFL 1.1 permite os dois usos e **exige** que o texto da licença acompanhe os
arquivos de fonte. Por isso os `.woff2` e os respectivos `OFL-*.txt` ficam juntos
em `apps/web/src/app/fonts/`, versionados — citar a licença num documento não
cumpre a exigência; distribuí-la junto, sim.

A única restrição prática da OFL que nos afeta: **não usar "Plus Jakarta Sans"
nem "JetBrains Mono" como nome de uma versão modificada**. Como não modificamos
os arquivos, apenas usamos o subconjunto latino publicado, não há questão.

**As fontes são servidas pelo próprio NEXORA, nunca por CDN.** Cliente com rede
fechada é cenário contratado (`LICENSING.md` §5), e uma dependência de
`fonts.googleapis.com` faria a interface degradar em silêncio exatamente na
instalação mais exigente — além de transformar cada tela aberta numa requisição
do navegador do cliente para um terceiro, com IP e referenciador.

---

## 4. Comando

```bash
node scripts/check-licenses.mjs   # reprova se houver licença proibida ou não declarada
```

Roda no CI a cada PR, no job `licenses`. Classifica em três faixas: **proibida**
(reprova), **exige aprovação registrada** (avisa; entra na tabela 3.1) e
**sem licença declarada** (reprova — sem licença significa sem permissão).
