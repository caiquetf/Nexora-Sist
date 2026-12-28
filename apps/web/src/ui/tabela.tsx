"use client";

import type { ReactNode } from "react";
import { cn } from "./cn";
import { Paginacao } from "./paginacao";

/**
 * Tabela de listagem.
 *
 * E o componente mais usado de um ERP: toda tela de cadastro, todo relatorio e
 * toda consulta terminam nele. As decisoes abaixo existem porque cada uma delas
 * e um defeito classico de listagem em sistema de gestao.
 *
 * 1. **Ordenacao e do servidor, ou nao existe.** Ordenar no navegador o que veio
 *    paginado do servidor ordena apenas a pagina visivel - a tela parece
 *    ordenada e nao esta, e ninguem percebe ate exportar. Coluna so fica
 *    clicavel quando quem chama declara `ordenavel` E passa `aoOrdenar`.
 * 2. **No celular vira lista, e nao tabela rolando de lado** - com UMA arvore de
 *    DOM, reflowada por CSS. O criterio da fase e operar em 360px sem rolagem
 *    horizontal, e tabela de oito colunas em 360px nao passa: vira cartao com
 *    rotulo e valor, sem esconder coluna nenhuma.
 *
 *    A primeira versao desenhava DUAS arvores - tabela e cartoes -, cada uma
 *    escondida por CSS na largura da outra. Ler funcionava; o resto nao. Todo
 *    controle existia duas vezes: dois formularios por linha, duas caixas de
 *    marcacao com o mesmo nome acessivel, e o dobro de DOM numa tela de 50
 *    linhas. E nenhum teste conseguia afirmar "existe UM botao Ativar" - a
 *    afirmacao que importa numa acao que muda estado.
 *
 *    Com uma arvore so, o `display` muda abaixo de `md`, e por isso os papeis
 *    ARIA sao EXPLICITOS: trocar o `display` de um elemento de tabela faz o
 *    navegador descartar a semantica implicita, e a lista deixaria de ser
 *    anunciada como tabela justamente no celular.
 * 3. **"Selecionar tudo" seleciona esta pagina, e diz isso.** Acreditar que
 *    selecionou 4.000 registros e apagar 25 - ou o contrario - e o pior desfecho
 *    possivel de uma acao em lote.
 * 4. **Exportar e do servidor.** Exportar so o que esta na tela produz um arquivo
 *    silenciosamente incompleto. Aqui so ha o botao; o arquivo vem da API, com
 *    o mesmo filtro da consulta.
 * 5. **Vazio por filtro e vazio por cadastro sao estados diferentes.** Um pede
 *    limpar o filtro, o outro pede criar o primeiro registro. Mostrar a mesma
 *    frase para os dois faz a pessoa procurar o que nao existe.
 * 6. **Carregando nao apaga o que ja estava na tela.** Trocar de pagina piscando
 *    para vazio e voltando desloca o layout e perde o contexto; as linhas
 *    antigas ficam esmaecidas e a tabela anuncia `aria-busy`.
 */

export type Alinhamento = "start" | "end";

export interface Coluna<T> {
  /** Identifica a coluna e, quando ordenavel, e o campo enviado ao servidor. */
  readonly key: string;
  readonly header: string;
  readonly celula: (linha: T) => ReactNode;
  readonly alinhamento?: Alinhamento;
  /** Numero, valor ou data: alinha a direita e usa algarismos de largura fixa. */
  readonly numerico?: boolean;
  /** Exige `aoOrdenar`. Ver decisao 1. */
  readonly ordenavel?: boolean;
  /** Esconde o rotulo no cartao do celular (util quando a celula ja se explica). */
  readonly rotuloOculto?: boolean;
}

export interface Ordenacao {
  readonly campo: string;
  readonly direcao: "asc" | "desc";
}

export interface TabelaProps<T> {
  /** Descreve a tabela para quem usa leitor de tela. Obrigatoria. */
  readonly titulo: string;
  readonly colunas: readonly Coluna<T>[];
  readonly linhas: readonly T[];
  readonly chave: (linha: T) => string;
  readonly ocupado?: boolean;

  /** Barra acima da tabela: busca, filtros, acoes em lote. */
  readonly filtros?: ReactNode;

  readonly ordenacao?: Ordenacao;
  readonly aoOrdenar?: (ordenacao: Ordenacao) => void;

  /** Selecao controlada. Sem `aoSelecionar` a coluna de marcacao nao aparece. */
  readonly selecionadas?: readonly string[];
  readonly aoSelecionar?: (chaves: readonly string[]) => void;

  readonly acoes?: (linha: T) => ReactNode;

  /**
   * Linha ATIVA: uma so, escolhida com um clique na linha - como no Venda
   * Plus, em que se clica no produto e depois no que fazer com ele (etiqueta,
   * copia). Diferente de `selecionadas`, que e marcacao em lote por caixa.
   */
  readonly linhaAtiva?: string | null;
  readonly aoAtivarLinha?: (chave: string) => void;

  readonly paginacao?: {
    readonly page: number;
    readonly pageSize: number;
    readonly total: number;
    readonly aoMudarPagina: (pagina: number) => void;
  };

  /** Mostrado quando nao ha registro nenhum cadastrado. */
  readonly vazio?: ReactNode;
  /** Mostrado quando ha filtro aplicado e ele nao encontrou nada. Ver decisao 5. */
  readonly vazioFiltrado?: ReactNode;
  readonly filtrada?: boolean;
}

export function Tabela<T>({
  titulo,
  colunas,
  linhas,
  chave,
  ocupado = false,
  filtros,
  ordenacao,
  aoOrdenar,
  selecionadas,
  aoSelecionar,
  acoes,
  linhaAtiva,
  aoAtivarLinha,
  paginacao,
  vazio,
  vazioFiltrado,
  filtrada = false,
}: TabelaProps<T>) {
  const selecionavel = typeof aoSelecionar === "function";
  const marcadas = new Set(selecionadas ?? []);
  const chavesVisiveis = linhas.map(chave);
  const todasMarcadas = chavesVisiveis.length > 0 && chavesVisiveis.every((c) => marcadas.has(c));

  function alternarLinha(c: string): void {
    if (!aoSelecionar) return;
    const proximas = new Set(marcadas);
    if (proximas.has(c)) proximas.delete(c);
    else proximas.add(c);
    aoSelecionar([...proximas]);
  }

  function alternarPagina(): void {
    if (!aoSelecionar) return;
    // Preserva o que foi marcado em OUTRAS paginas: desmarcar a pagina atual
    // nao pode desfazer uma selecao que a pessoa nao esta vendo.
    const proximas = new Set(marcadas);
    for (const c of chavesVisiveis) {
      if (todasMarcadas) proximas.delete(c);
      else proximas.add(c);
    }
    aoSelecionar([...proximas]);
  }

  function ordenarPor(campo: string): void {
    if (!aoOrdenar) return;
    const direcao = ordenacao?.campo === campo && ordenacao.direcao === "asc" ? "desc" : "asc";
    aoOrdenar({ campo, direcao });
  }

  if (linhas.length === 0 && !ocupado) {
    return (
      <div className="rounded-lg border border-border bg-surface">
        {filtros ? <div className="border-b border-border p-3">{filtros}</div> : null}
        <div className="p-8 text-center text-sm text-text-muted">
          {filtrada
            ? (vazioFiltrado ?? "Nenhum registro corresponde ao filtro.")
            : (vazio ?? "Nenhum registro cadastrado ainda.")}
        </div>
      </div>
    );
  }

  return (
    <div className="rounded-lg border border-border bg-surface">
      {filtros ? <div className="border-b border-border p-3">{filtros}</div> : null}

      {/* Ver decisao 2: UMA arvore, reflowada por CSS abaixo de `md`. */}
      <table
        role="table"
        className="w-full border-collapse text-sm max-md:block"
        aria-busy={ocupado || undefined}
        aria-rowcount={paginacao?.total}
      >
        <caption className="sr-only">{titulo}</caption>
        {/* No celular o cabecalho some: o rotulo passa a viajar dentro de cada
            celula, ao lado do valor. */}
        <thead role="rowgroup" className="max-md:hidden">
          <tr role="row" className="border-b border-border text-left">
            {selecionavel ? (
              <th scope="col" role="columnheader" className="w-10 px-3 py-2">
                <Marcacao
                  rotulo="Selecionar todos os registros desta página"
                  marcada={todasMarcadas}
                  aoAlternar={alternarPagina}
                />
              </th>
            ) : null}
            {colunas.map((coluna) => (
              <th
                key={coluna.key}
                scope="col"
                role="columnheader"
                aria-sort={
                  ordenacao?.campo === coluna.key
                    ? ordenacao.direcao === "asc"
                      ? "ascending"
                      : "descending"
                    : coluna.ordenavel && aoOrdenar
                      ? "none"
                      : undefined
                }
                className={cn(
                  "px-3 py-2 font-semibold text-text-muted",
                  alinhar(coluna) === "end" && "text-right",
                )}
              >
                {coluna.ordenavel && aoOrdenar ? (
                  <button
                    type="button"
                    onClick={() => ordenarPor(coluna.key)}
                    className="inline-flex items-center gap-1 rounded-sm hover:text-text"
                  >
                    {coluna.header}
                    <Seta
                      direcao={ordenacao?.campo === coluna.key ? ordenacao.direcao : undefined}
                    />
                  </button>
                ) : (
                  coluna.header
                )}
              </th>
            ))}
            {acoes ? (
              <th
                scope="col"
                role="columnheader"
                className="py-2 pr-4 pl-3 text-right font-semibold text-text-muted"
              >
                Ações
              </th>
            ) : null}
          </tr>
        </thead>
        <tbody
          role="rowgroup"
          className={cn(
            "max-md:block max-md:divide-y max-md:divide-border",
            ocupado && "opacity-60",
          )}
        >
          {linhas.map((linha) => {
            const c = chave(linha);
            return (
              <tr
                key={c}
                role="row"
                aria-selected={aoAtivarLinha ? linhaAtiva === c : undefined}
                onClick={
                  aoAtivarLinha
                    ? (evento) => {
                        // O clique no nome (link), no Editar ou numa caixa faz
                        // o que ele faz, e nao seleciona por cima.
                        const alvo = evento.target as HTMLElement;
                        if (alvo.closest("a, button, input, select, label, textarea")) return;
                        aoAtivarLinha(c);
                      }
                    : undefined
                }
                // Teclado tambem seleciona: Tab ate a linha e Enter ou espaco.
                tabIndex={aoAtivarLinha ? 0 : undefined}
                onKeyDown={
                  aoAtivarLinha
                    ? (evento) => {
                        if (evento.target !== evento.currentTarget) return;
                        if (evento.key !== "Enter" && evento.key !== " ") return;
                        evento.preventDefault();
                        aoAtivarLinha(c);
                      }
                    : undefined
                }
                className={cn(
                  "border-b border-border last:border-0 hover:bg-background",
                  aoAtivarLinha &&
                    "cursor-pointer focus-visible:outline-2 focus-visible:outline-primary",
                  aoAtivarLinha &&
                    linhaAtiva === c &&
                    "bg-primary/10 outline outline-2 -outline-offset-2 outline-primary hover:bg-primary/10",
                  // No celular a linha vira o cartao: bloco com respiro proprio,
                  // e sem a borda de linha, que vem do `divide` do corpo.
                  "max-md:block max-md:border-0 max-md:p-3",
                )}
              >
                {selecionavel ? (
                  <td
                    role="cell"
                    className="px-3 py-2 max-md:block max-md:px-0 max-md:pt-0 max-md:pb-2"
                  >
                    <Marcacao
                      rotulo={`Selecionar ${c}`}
                      marcada={marcadas.has(c)}
                      aoAlternar={() => alternarLinha(c)}
                    />
                  </td>
                ) : null}
                {colunas.map((coluna) => (
                  <td
                    key={coluna.key}
                    role="cell"
                    className={cn(
                      "px-3 py-2",
                      alinhar(coluna) === "end" && "text-right",
                      // Rotulo e valor lado a lado, quebrando quando nao cabem.
                      "max-md:flex max-md:flex-wrap max-md:items-baseline max-md:gap-2",
                      "max-md:px-0 max-md:py-1 max-md:text-left",
                    )}
                  >
                    {/* Sem `aria-hidden`, e de proposito.
                        No celular o `thead` inteiro esta com `display:none`, e
                        `display:none` tira o elemento da arvore de
                        acessibilidade: nao ha cabecalho de coluna nenhum para o
                        leitor de tela associar a celula. Escondendo TAMBEM este
                        rotulo, quem usa leitor de tela no celular ouvia
                        "1200,50" sem saber de que campo - o pior dos dois
                        mundos, e justamente na tela onde o valor esta mais
                        solto. No computador o proprio `md:hidden` retira este
                        rotulo da arvore, entao nao ha repeticao. */}
                    <span
                      className={cn(
                        // Visivel so no cartao: no desktop quem nomeia a coluna
                        // e o cabecalho da tabela.
                        "text-xs text-text-muted md:hidden",
                        coluna.rotuloOculto && "hidden",
                      )}
                    >
                      {coluna.header}
                    </span>
                    {/* `break-words`: codigo de produto e e-mail longos sao a
                        causa mais comum de rolagem horizontal em 360px. */}
                    <span className={cn("min-w-0 break-words", coluna.numerico && "nx-numeric")}>
                      {coluna.celula(linha)}
                    </span>
                  </td>
                ))}
                {acoes ? (
                  <td
                    role="cell"
                    className={cn(
                      "py-2 pr-4 pl-3 text-right",
                      "max-md:flex max-md:flex-wrap max-md:gap-2",
                      "max-md:px-0 max-md:pt-2 max-md:pb-0 max-md:text-left",
                    )}
                  >
                    {acoes(linha)}
                  </td>
                ) : null}
              </tr>
            );
          })}
        </tbody>
      </table>

      {paginacao ? <Paginacao {...paginacao} ocupado={ocupado} /> : null}
    </div>
  );
}

function alinhar<T>(coluna: Coluna<T>): Alinhamento {
  return coluna.alinhamento ?? (coluna.numerico ? "end" : "start");
}

/**
 * Marcacao de linha.
 *
 * O rotulo e sempre texto real, escondido visualmente: caixa de marcacao sem
 * rotulo e anunciada como "caixa de selecao, nao marcada" e nada mais - quem usa
 * leitor de tela nao descobre qual linha esta marcando.
 */
function Marcacao({
  rotulo,
  marcada,
  aoAlternar,
}: {
  readonly rotulo: string;
  readonly marcada: boolean;
  readonly aoAlternar: () => void;
}) {
  return (
    <label className="inline-flex cursor-pointer items-center">
      <input
        type="checkbox"
        checked={marcada}
        onChange={aoAlternar}
        className="size-4 rounded-sm border border-border-control accent-primary"
      />
      <span className="sr-only">{rotulo}</span>
    </label>
  );
}

/** Indicador visual da ordenacao; quem anuncia e o `aria-sort` do cabecalho. */
function Seta({ direcao }: { readonly direcao?: "asc" | "desc" }) {
  return (
    <span aria-hidden="true" className="text-xs">
      {direcao === "asc" ? "↑" : direcao === "desc" ? "↓" : "↕"}
    </span>
  );
}
