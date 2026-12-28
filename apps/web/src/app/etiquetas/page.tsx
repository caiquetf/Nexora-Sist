import Link from "next/link";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import type { CompanySummary } from "@nexora/contracts";
import { chamarApi } from "../../lib/acoes";
import { exigirSessao, pode } from "../../lib/sessao-servidor";
import { problemaDaLinha, type ItemDaFila } from "../(app)/produtos/etiquetas/tipos";
import { BotaoImprimir } from "./botoes";
import { paraEan13 } from "./ean13";
import { Etiqueta, type DadosDaEtiqueta, type ModeloDeEtiqueta } from "./etiqueta";
import { FOLHA, MAXIMO_DE_ETIQUETAS, POR_FOLHA, posicoes } from "./folha";

export const metadata: Metadata = { title: "Etiquetas · NEXORA" };

/**
 * A folha de etiquetas para imprimir: as da fila de UM tipo (produto ou
 * roupa), na ordem dela. Um tipo por folha, como no sistema anterior: cada
 * um tem o proprio desenho, e quem imprime escolhe qual vai agora.
 *
 * Fora do grupo `(app)`, de proposito: sem o menu e o cabecalho do sistema, o
 * que vai para o papel e so a folha - e a posicao de cada etiqueta, em
 * milimetros a partir da borda, nao depende de nada mais na pagina.
 *
 * A linha que nao pode sair (sem codigo de barras, sem preco) fica de fora e
 * aparece na tela, acima da folha: etiqueta sem preco na prateleira e pior do
 * que nenhuma, e travar a folha inteira por um produto pararia a impressao do
 * resto.
 */
export default async function FolhaDeEtiquetasPage({
  searchParams,
}: {
  readonly searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sessao = await exigirSessao();
  if (!pode(sessao, "registry.product.manage")) notFound();

  const params = await searchParams;
  const bruto = (Array.isArray(params.inicio) ? params.inicio[0] : params.inicio) ?? "";
  // So digitos, e convertido com Number: "3abc" e "1e3" nao viram 3 nem mil.
  const inicio = bruto === "" ? 1 : /^\d{1,2}$/.test(bruto) ? Number(bruto) : Number.NaN;
  const modelo: ModeloDeEtiqueta =
    (Array.isArray(params.modelo) ? params.modelo[0] : params.modelo) === "roupa"
      ? "roupa"
      : "produto";
  const nomeDoModelo = modelo === "roupa" ? "roupa" : "produto";

  const [fila, empresa] = await Promise.all([
    chamarApi<ItemDaFila[]>("/registry/label-queue"),
    chamarApi<CompanySummary>("/companies/current"),
  ]);
  const loja = empresa.ok ? (empresa.data.tradeName ?? empresa.data.legalName) : "";
  const itens = (fila.ok ? fila.data : []).filter((i) => i.model === modelo);

  const fora = itens.filter((i) => problemaDaLinha(i) !== null);
  const etiquetas: { dados: DadosDaEtiqueta; modelo: ModeloDeEtiqueta }[] = [];
  for (const item of itens) {
    const codigo = paraEan13(item.barcode);
    if (!codigo || item.salePrice === null) continue;
    const dados: DadosDaEtiqueta = {
      loja,
      codigo,
      preco: Number(item.salePrice).toLocaleString("pt-BR", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      }),
      nome: item.labelName,
      tamanho: item.size,
    };
    for (let n = 0; n < item.quantity; n++) etiquetas.push({ dados, modelo });
  }

  const problemas: string[] = [];
  if (!fila.ok) problemas.push(`Não foi possível ler a fila: ${fila.error.message}`);
  else if (etiquetas.length === 0) {
    problemas.push(`Nenhuma etiqueta de ${nomeDoModelo} na fila pode sair na folha.`);
  }
  if (etiquetas.length > MAXIMO_DE_ETIQUETAS) {
    problemas.push(`No máximo ${MAXIMO_DE_ETIQUETAS} etiquetas (10 folhas) por vez.`);
  }
  if (!Number.isInteger(inicio) || inicio < 1 || inicio > POR_FOLHA) {
    problemas.push(`A posição inicial vai de 1 a ${POR_FOLHA}.`);
  }

  const voltar = (
    <Link
      href="/produtos/etiquetas"
      className="inline-flex min-h-11 items-center rounded-md border border-border-control px-4 font-semibold hover:bg-background"
    >
      Voltar à fila
    </Link>
  );
  const avisoDosQueFicamFora =
    fora.length > 0 ? (
      <div role="alert" className="text-sm text-danger">
        Ficaram de fora:
        <ul className="list-disc pl-5">
          {fora.map((i) => (
            <li key={i.id}>
              {i.name} — {problemaDaLinha(i)}
            </li>
          ))}
        </ul>
      </div>
    ) : null;

  if (problemas.length > 0) {
    return (
      <main className="mx-auto flex max-w-xl flex-col gap-4 p-6">
        <h1 className="text-2xl">Etiquetas</h1>
        <ul role="alert" className="list-disc pl-5 text-danger">
          {problemas.map((m) => (
            <li key={m}>{m}</li>
          ))}
        </ul>
        {avisoDosQueFicamFora}
        {voltar}
      </main>
    );
  }

  const lugares = posicoes(etiquetas.length, inicio);
  const folhas = lugares[lugares.length - 1]!.folha + 1;

  return (
    <main className="flex flex-col items-center gap-4 bg-background p-4 print:block print:bg-white print:p-0">
      <div className="nao-imprimir flex w-full max-w-3xl flex-col gap-3 rounded-lg border border-border bg-surface p-4">
        <h1 className="text-xl">
          {etiquetas.length} etiqueta{etiquetas.length > 1 ? "s" : ""} de {nomeDoModelo}, {folhas}{" "}
          folha{folhas > 1 ? "s" : ""}
        </h1>
        <p className="text-sm text-text-muted">
          Começando na posição {inicio}. Na janela de impressão, escolha o papel{" "}
          <strong>Carta</strong>, margens <strong>Nenhuma</strong> e escala <strong>100%</strong> —
          com outra escala, as etiquetas saem fora do lugar. Depois de imprimir, volte à fila e tire
          de lá as de {nomeDoModelo}.
        </p>
        {avisoDosQueFicamFora}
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
          {lugares.map((l, n) =>
            l.folha === f ? (
              <div
                key={`${l.esquerdaMm}-${l.topoMm}`}
                style={{ position: "absolute", left: `${l.esquerdaMm}mm`, top: `${l.topoMm}mm` }}
              >
                <Etiqueta dados={etiquetas[n]!.dados} modelo={etiquetas[n]!.modelo} />
              </div>
            ) : null,
          )}
        </section>
      ))}
    </main>
  );
}
