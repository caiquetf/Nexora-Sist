"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useState, useTransition } from "react";
import { Badge, Tabela, type Coluna } from "../../../ui";
import { JanelaDeEtiqueta } from "./janela-de-etiqueta";
import {
  ROTULO_DE_TIPO,
  caminhoDaCategoria,
  type Atributo,
  type CategoriaNaArvore,
  type ProdutoResumo,
} from "./tipos";

/**
 * Catalogo de produtos.
 *
 * A busca e o filtro por categoria vao na URL, num `<form method="get">`: o
 * link do filtro pode ser mandado ao colega, e a tela funciona com a rede ruim
 * de uma loja - que e onde ela vai rodar.
 */
export function ListaDeProdutos({
  produtos,
  categorias,
  total,
  page,
  pageSize,
  busca,
  categoria,
  incluirInativos,
  podeGerenciar,
  moeda,
  atributos = [],
  valorDeAtributo = "",
  selecionadoInicial = null,
}: {
  readonly produtos: readonly ProdutoResumo[];
  readonly categorias: readonly CategoriaNaArvore[];
  readonly total: number;
  readonly page: number;
  readonly pageSize: number;
  readonly busca: string;
  readonly categoria: string;
  readonly incluirInativos: boolean;
  readonly podeGerenciar: boolean;
  readonly moeda: string;
  readonly atributos?: readonly Atributo[];
  readonly valorDeAtributo?: string;
  /** O produto que acabou de ser salvo: a lista volta com ele selecionado. */
  readonly selecionadoInicial?: ProdutoResumo | null;
}) {
  const router = useRouter();
  const caminho = usePathname();
  const parametros = useSearchParams();
  const [carregando, iniciar] = useTransition();
  const [selecionado, selecionar] = useState<string | null>(selecionadoInicial?.id ?? null);
  const [etiquetaAberta, setEtiquetaAberta] = useState(false);
  const produtoSelecionado =
    produtos.find((p) => p.id === selecionado) ??
    (selecionadoInicial?.id === selecionado ? selecionadoInicial : null);

  function irParaPagina(pagina: number): void {
    const proximos = new URLSearchParams(parametros.toString());
    proximos.set("page", String(pagina));
    iniciar(() => router.push(`${caminho}?${proximos.toString()}`));
  }

  const colunas: readonly Coluna<ProdutoResumo>[] = [
    {
      key: "sku",
      header: "Código",
      // Monoespacado: e o campo que se confere caractere a caractere, e 0 e O
      // precisam ser distinguiveis.
      celula: (p) => <span className="font-mono text-xs">{p.sku}</span>,
    },
    {
      key: "name",
      header: "Produto",
      celula: (p) => (
        <span className="flex flex-col">
          {podeGerenciar ? (
            <Link href={`/produtos/${p.id}`} className="font-medium hover:underline">
              {p.name}
            </Link>
          ) : (
            <span className="font-medium">{p.name}</span>
          )}
          {p.categoryName ? (
            <span className="text-xs text-text-muted">{p.categoryName}</span>
          ) : null}
        </span>
      ),
    },
    {
      key: "salePrice",
      header: "Preço de venda",
      numerico: true,
      celula: (p) => (p.salePrice ? dinheiro(p.salePrice, moeda) : "—"),
    },
    { key: "unitCode", header: "Unidade", celula: (p) => p.unitCode },
    {
      key: "isActive",
      header: "Situação",
      celula: (p) => (
        <span className="flex flex-wrap gap-1">
          {p.kind === "service" ? <Badge tone="info">{ROTULO_DE_TIPO.service}</Badge> : null}
          <Badge tone={p.isActive ? "success" : "neutral"}>
            {p.isActive ? "Ativo" : "Inativo"}
          </Badge>
        </span>
      ),
    },
  ];

  return (
    <div className="flex flex-col gap-3">
      {podeGerenciar ? (
        <div
          role="toolbar"
          aria-label="Produto selecionado"
          className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-surface p-3"
        >
          <span className="min-w-0 flex-1 text-sm">
            {produtoSelecionado ? (
              <>
                Selecionado: <strong>{produtoSelecionado.name}</strong>{" "}
                <span className="font-mono text-xs text-text-muted">{produtoSelecionado.sku}</span>
              </>
            ) : (
              <span className="text-text-muted">Clique num produto para selecioná-lo.</span>
            )}
          </span>
          {produtoSelecionado ? (
            <>
              <Link
                href={`/produtos/novo?copiar=${produtoSelecionado.id}`}
                className="inline-flex min-h-11 items-center rounded-md border border-border-control px-4 font-semibold hover:bg-background"
              >
                Copiar
              </Link>
              <button
                type="button"
                onClick={() => setEtiquetaAberta(true)}
                className="inline-flex min-h-11 items-center rounded-md border border-border-control px-4 font-semibold hover:bg-background"
              >
                Etiqueta
              </button>
            </>
          ) : (
            // Desligados, e nao escondidos: o botao no lugar ensina que existe.
            <>
              <button
                type="button"
                disabled
                className="inline-flex min-h-11 items-center rounded-md border border-border-control px-4 font-semibold opacity-50"
              >
                Copiar
              </button>
              <button
                type="button"
                disabled
                className="inline-flex min-h-11 items-center rounded-md border border-border-control px-4 font-semibold opacity-50"
              >
                Etiqueta
              </button>
            </>
          )}
        </div>
      ) : null}
      {produtoSelecionado ? (
        <JanelaDeEtiqueta
          key={produtoSelecionado.id}
          produto={produtoSelecionado}
          aberta={etiquetaAberta}
          aoFechar={() => setEtiquetaAberta(false)}
        />
      ) : null}
      <Tabela
        titulo="Produtos desta empresa"
        linhaAtiva={selecionado}
        aoAtivarLinha={podeGerenciar ? selecionar : undefined}
        colunas={colunas}
        linhas={produtos}
        chave={(p) => p.id}
        ocupado={carregando}
        filtrada={
          busca.length > 0 || categoria.length > 0 || incluirInativos || valorDeAtributo.length > 0
        }
        vazio="Nenhum produto cadastrado ainda."
        vazioFiltrado="Nenhum produto corresponde a este filtro."
        filtros={
          <form method="get" className="flex flex-wrap items-end gap-2">
            <label className="flex min-w-0 flex-1 flex-col gap-1 text-sm sm:flex-none">
              <span className="text-text-muted">Buscar</span>
              <input
                type="search"
                name="search"
                defaultValue={busca}
                placeholder="Nome, código ou código de barras"
                className="min-h-11 w-full min-w-0 rounded-md border border-border-control bg-surface px-3 sm:w-80"
              />
            </label>
            <label className="flex flex-col gap-1 text-sm">
              <span className="text-text-muted">Categoria</span>
              <select
                name="categoryId"
                defaultValue={categoria}
                className="min-h-11 max-w-60 rounded-md border border-border-control bg-surface px-3"
              >
                <option value="">Todas</option>
                {categorias.map((c) => (
                  <option key={c.id} value={c.id}>
                    {caminhoDaCategoria(c, categorias)}
                  </option>
                ))}
              </select>
            </label>
            {atributos.length > 0 ? (
              <label className="flex flex-col gap-1 text-sm">
                <span className="text-text-muted">Característica</span>
                {/* Um campo so, agrupado por atributo: "Santo: Sao Bento" e
                  "Material: Resina" na mesma lista, sem um filtro por
                  atributo ocupando a tela do celular. */}
                <select
                  name="attributeValueId"
                  defaultValue={valorDeAtributo}
                  className="min-h-11 max-w-60 rounded-md border border-border-control bg-surface px-3"
                >
                  <option value="">Todas</option>
                  {atributos.map((a) => (
                    <optgroup key={a.id} label={a.name}>
                      {a.values
                        // O valor do filtro atual fica, mesmo desativado: sem ele
                        // o seletor mostraria "Todas" com a lista filtrada.
                        .filter((v) => v.isActive || v.id === valorDeAtributo)
                        .map((v) => (
                          <option key={v.id} value={v.id}>
                            {v.value}
                          </option>
                        ))}
                    </optgroup>
                  ))}
                </select>
              </label>
            ) : null}
            <label className="flex min-h-11 items-center gap-2 text-sm">
              <input
                type="checkbox"
                name="includeInactive"
                value="1"
                defaultChecked={incluirInativos}
                className="size-4 rounded-sm border border-border-control accent-primary"
              />
              Incluir inativos
            </label>
            <button
              type="submit"
              className="min-h-11 rounded-md border border-border-control px-4 font-semibold hover:bg-background"
            >
              Buscar
            </button>
          </form>
        }
        paginacao={{ page, pageSize, total, aoMudarPagina: irParaPagina }}
        acoes={
          podeGerenciar
            ? (p) => (
                <Link
                  href={`/produtos/${p.id}`}
                  className="inline-flex min-h-9 items-center rounded-md border border-border-control px-3 text-sm hover:bg-background"
                >
                  Editar
                </Link>
              )
            : undefined
        }
      />
    </div>
  );
}

/**
 * Valor monetario para leitura.
 *
 * A API devolve o decimal exato como STRING - nunca `number`, que e ponto
 * flutuante binario. Aqui ele so vira texto formatado; nenhuma conta acontece
 * no navegador.
 */
function dinheiro(valor: string, moeda: string): string {
  const numero = Number.parseFloat(valor);
  if (Number.isNaN(numero)) return valor;
  return numero.toLocaleString("pt-BR", { style: "currency", currency: moeda });
}
