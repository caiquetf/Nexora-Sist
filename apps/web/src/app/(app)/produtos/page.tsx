import Link from "next/link";
import type { Metadata } from "next";
import type { CompanySummary } from "@nexora/contracts";
import { chamarApi } from "../../../lib/acoes";
import { exigirSessao, pode } from "../../../lib/sessao-servidor";
import { SemAcesso } from "../../../shell/sem-acesso";
import { ListaDeProdutos } from "./lista";
import { mensagemDeRecusa } from "./recusa";
import type { Atributo, CategoriaNaArvore, PaginaDeProdutos } from "./tipos";

export const metadata: Metadata = { title: "Produtos · NEXORA" };

export default async function ProdutosPage({
  searchParams,
}: {
  readonly searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const busca = primeiro(params.search) ?? "";
  const categoria = primeiro(params.categoryId) ?? "";
  const incluirInativos = primeiro(params.includeInactive) === "1";
  // So um uuid vai para a API: e texto que veio da barra de endereco.
  const valorBruto = primeiro(params.attributeValueId) ?? "";
  const valorDeAtributo = /^[0-9a-f-]{36}$/i.test(valorBruto) ? valorBruto : "";
  const page = Math.max(1, Number.parseInt(primeiro(params.page) ?? "1", 10) || 1);

  const consulta = new URLSearchParams({ page: String(page) });
  if (busca) consulta.set("q", busca);
  if (categoria) consulta.set("categoryId", categoria);
  if (incluirInativos) consulta.set("includeInactive", "true");
  if (valorDeAtributo) consulta.set("attributeValueId", valorDeAtributo);

  // Em paralelo: as tres leituras sao independentes, e serializa-las dobraria a
  // espera a toa.
  const [sessao, lista, categorias, empresa, atributos] = await Promise.all([
    exigirSessao(),
    chamarApi<PaginaDeProdutos>(`/registry/products?${consulta.toString()}`),
    chamarApi<CategoriaNaArvore[]>("/registry/categories"),
    chamarApi<CompanySummary>("/companies/current"),
    chamarApi<Atributo[]>("/registry/attributes"),
  ]);

  if (!lista.ok) {
    return (
      <SemAcesso
        titulo="Produtos"
        mensagem={mensagemDeRecusa(lista.error.code, lista.error.message, "os produtos")}
        traceId={lista.error.traceId}
      />
    );
  }

  const podeGerenciar = pode(sessao, "registry.product.manage");
  const podeImportar = pode(sessao, "registry.import.run");

  return (
    <div className="flex flex-col gap-4">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl">Produtos</h1>
        <div className="flex flex-wrap gap-2">
          {podeImportar ? (
            <Link
              href="/produtos/importar"
              className="inline-flex min-h-11 items-center rounded-md border border-border-control px-4 font-semibold hover:bg-background"
            >
              Importar
            </Link>
          ) : null}
          {podeGerenciar ? (
            <Link
              href="/produtos/novo"
              className="inline-flex min-h-11 items-center rounded-md bg-primary px-4 font-semibold text-primary-foreground hover:bg-primary-hover"
            >
              Novo produto
            </Link>
          ) : null}
        </div>
      </header>

      <ListaDeProdutos
        produtos={lista.data.items}
        categorias={categorias.ok ? categorias.data : []}
        total={lista.data.total}
        page={lista.data.page}
        pageSize={lista.data.pageSize}
        busca={busca}
        categoria={categoria}
        incluirInativos={incluirInativos}
        podeGerenciar={podeGerenciar}
        // A moeda vem da EMPRESA, e nao fixada em "BRL": o produto foi
        // desenhado para atender mais de um cliente, e o mesmo codigo pode
        // rodar numa empresa que fatura noutra moeda.
        moeda={empresa.ok ? empresa.data.baseCurrency : "BRL"}
        atributos={atributos.ok ? atributos.data : []}
        valorDeAtributo={valorDeAtributo}
      />
    </div>
  );
}

function primeiro(valor: string | string[] | undefined): string | undefined {
  return Array.isArray(valor) ? valor[0] : valor;
}
