import Link from "next/link";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import type { CompanySummary } from "@nexora/contracts";
import { chamarApi } from "../../lib/acoes";
import { exigirSessao, pode } from "../../lib/sessao-servidor";
import type { ProdutoDetalhe } from "../(app)/produtos/tipos";
import { BotaoImprimir } from "./botoes";
import { paraEan13 } from "./ean13";
import { Etiqueta, type DadosDaEtiqueta, type ModeloDeEtiqueta } from "./etiqueta";
import { FOLHA, MAXIMO_DE_ETIQUETAS, POR_FOLHA, posicoes } from "./folha";

export const metadata: Metadata = { title: "Etiquetas · NEXORA" };

/**
 * A folha de etiquetas para imprimir.
 *
 * Fora do grupo `(app)`, de proposito: sem o menu e o cabecalho do sistema, o
 * que vai para o papel e so a folha - e a posicao de cada etiqueta, em
 * milimetros a partir da borda, nao depende de nada mais na pagina.
 */
export default async function EtiquetasPage({
  searchParams,
}: {
  readonly searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sessao = await exigirSessao();
  if (!pode(sessao, "registry.product.manage")) notFound();

  const params = await searchParams;
  const um = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
  const produtoId = um(params.produto);
  if (!/^[0-9a-f-]{36}$/i.test(produtoId)) notFound();
  // So digitos, e convertidos com Number: "3abc" e "1e3" nao viram 3 nem mil.
  const quantidade = /^\d{1,4}$/.test(um(params.quantidade)) ? Number(um(params.quantidade)) : NaN;
  const inicio =
    um(params.inicio) === ""
      ? 1
      : /^\d{1,2}$/.test(um(params.inicio))
        ? Number(um(params.inicio))
        : NaN;
  const modelo: ModeloDeEtiqueta = um(params.modelo) === "roupa" ? "roupa" : "produto";

  const [produto, empresa] = await Promise.all([
    chamarApi<ProdutoDetalhe>(`/registry/products/${produtoId}`),
    chamarApi<CompanySummary>("/companies/current"),
  ]);
  if (!produto.ok) notFound();
  const p = produto.data;

  const problemas: string[] = [];
  const codigo = paraEan13(p.barcode);
  if (!codigo) problemas.push("O produto não tem um código de barras de 13 dígitos válido.");
  if (!p.salePrice) problemas.push("O produto não tem preço de venda.");
  if (!Number.isInteger(quantidade) || quantidade < 1 || quantidade > MAXIMO_DE_ETIQUETAS) {
    problemas.push(`A quantidade vai de 1 a ${MAXIMO_DE_ETIQUETAS}.`);
  }
  if (!Number.isInteger(inicio) || inicio < 1 || inicio > POR_FOLHA) {
    problemas.push(`A posição inicial vai de 1 a ${POR_FOLHA}.`);
  }

  const voltar = (
    <Link
      href={`/produtos?salvo=${p.id}`}
      className="inline-flex min-h-11 items-center rounded-md border border-border-control px-4 font-semibold hover:bg-background"
    >
      Voltar aos produtos
    </Link>
  );

  if (problemas.length > 0 || !codigo) {
    return (
      <main className="mx-auto flex max-w-xl flex-col gap-4 p-6">
        <h1 className="text-2xl">Etiquetas de {p.name}</h1>
        <ul role="alert" className="list-disc pl-5 text-danger">
          {problemas.map((m) => (
            <li key={m}>{m}</li>
          ))}
        </ul>
        {voltar}
      </main>
    );
  }

  const tamanho =
    p.attributes.find((a) => a.attributeName.trim().toLowerCase() === "tamanho")?.value ?? null;
  const dados: DadosDaEtiqueta = {
    loja: empresa.ok ? (empresa.data.tradeName ?? empresa.data.legalName) : "",
    codigo,
    preco: Number(p.salePrice).toLocaleString("pt-BR", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }),
    nome: p.labelName ?? p.name,
    tamanho,
  };

  const lugares = posicoes(quantidade, inicio);
  const folhas = lugares[lugares.length - 1]!.folha + 1;

  return (
    <main className="flex flex-col items-center gap-4 bg-background p-4 print:block print:bg-white print:p-0">
      <div className="nao-imprimir flex w-full max-w-3xl flex-col gap-3 rounded-lg border border-border bg-surface p-4">
        <h1 className="text-xl">
          {quantidade} etiqueta{quantidade > 1 ? "s" : ""} de {p.name}
        </h1>
        <p className="text-sm text-text-muted">
          {folhas} folha{folhas > 1 ? "s" : ""}, começando na posição {inicio}. Na janela de
          impressão, escolha o papel <strong>Carta</strong>, margens <strong>Nenhuma</strong> e
          escala <strong>100%</strong> — com outra escala, as etiquetas saem fora do lugar.
        </p>
        <div className="flex flex-wrap gap-2">
          <BotaoImprimir />
          {voltar}
        </div>
      </div>

      {Array.from({ length: folhas }, (_, f) => (
        <section
          key={f}
          aria-label={`Folha ${f + 1}`}
          className="folha-de-etiquetas bg-white shadow print:shadow-none"
          style={{
            position: "relative",
            width: `${FOLHA.larguraMm}mm`,
            height: `${FOLHA.alturaMm}mm`,
          }}
        >
          {lugares
            .filter((l) => l.folha === f)
            .map((l) => (
              <div
                key={`${l.esquerdaMm}-${l.topoMm}`}
                style={{ position: "absolute", left: `${l.esquerdaMm}mm`, top: `${l.topoMm}mm` }}
              >
                <Etiqueta dados={dados} modelo={modelo} />
              </div>
            ))}
        </section>
      ))}
    </main>
  );
}
