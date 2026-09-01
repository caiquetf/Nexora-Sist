import Link from "next/link";
import type { Metadata } from "next";
import type { CompanySummary } from "@nexora/contracts";
import { chamarApi } from "../../../lib/acoes";
import { exigirSessao, pode } from "../../../lib/sessao-servidor";
import { SemAcesso } from "../../../shell/sem-acesso";
import { ListaDePedidos } from "./lista";
import { mensagemDeRecusa } from "./recusa";
import { ROTULO_DA_SITUACAO, type PedidoNaLista } from "./tipos";

export const metadata: Metadata = { title: "Pedidos da loja · NEXORA" };

export default async function LojaPage({
  searchParams,
}: {
  readonly searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const status = primeiro(params.status) ?? "";

  const consulta = new URLSearchParams();
  if (status) consulta.set("status", status);

  const [sessao, lista, empresa] = await Promise.all([
    exigirSessao(),
    chamarApi<readonly PedidoNaLista[]>(`/loja/orders?${consulta.toString()}`),
    chamarApi<CompanySummary>("/companies/current"),
  ]);

  if (!lista.ok) {
    return (
      <SemAcesso
        titulo="Pedidos da loja"
        mensagem={mensagemDeRecusa(lista.error.code, lista.error.message, "os pedidos da loja")}
        traceId={lista.error.traceId}
      />
    );
  }

  const aguardando = lista.data.filter((p) => p.status === "recebido").length;

  return (
    <div className="flex flex-col gap-4">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl">Pedidos da loja</h1>
        {pode(sessao, "ecommerce.channel.view") ? (
          <Link
            href="/loja/canais"
            className="inline-flex min-h-11 items-center rounded-md border border-border-control px-4 font-semibold hover:bg-background"
          >
            Canais e anúncios
          </Link>
        ) : null}
      </header>

      {/* O AVISO QUE A LISTA SOZINHA NAO DA.
          Pedido em "recebido" SEGURA ESTOQUE: enquanto ele espera, a vitrine
          deixa de anunciar aquela mercadoria. Um pedido esquecido nao e apenas
          um cliente sem resposta - e a loja parando de vender o que esta na
          prateleira. */}
      {aguardando > 0 ? (
        <p className="rounded-md border-l-4 border-warning bg-surface p-3 text-sm">
          <strong>
            {aguardando} {aguardando === 1 ? "pedido aguarda" : "pedidos aguardam"} decisão.
          </strong>{" "}
          Enquanto esperam, a mercadoria deles fica reservada e sai da vitrine — aceite ou recuse
          para devolvê-la ao anúncio.
        </p>
      ) : null}

      {/* O filtro vai na URL, e funciona sem JavaScript. */}
      <form className="flex flex-wrap items-end gap-3 rounded-lg border border-border bg-surface p-3">
        <label className="flex min-w-0 flex-col gap-1 text-sm">
          <span className="text-text-muted">Situação</span>
          <select
            name="status"
            defaultValue={status}
            className="min-h-11 w-full min-w-0 rounded-md border border-border-control bg-surface px-3 sm:w-56"
          >
            <option value="">Todas</option>
            {Object.entries(ROTULO_DA_SITUACAO).map(([valor, rotulo]) => (
              <option key={valor} value={valor}>
                {rotulo}
              </option>
            ))}
          </select>
        </label>
        <button
          type="submit"
          className="inline-flex min-h-11 items-center rounded-md border border-border-control px-4 font-semibold hover:bg-background"
        >
          Filtrar
        </button>
        {status ? (
          <Link href="/loja" className="min-h-11 self-center text-sm hover:underline">
            Limpar
          </Link>
        ) : null}
      </form>

      <ListaDePedidos
        pedidos={lista.data}
        filtrada={status !== ""}
        moeda={empresa.ok ? empresa.data.baseCurrency : "BRL"}
      />
    </div>
  );
}

function primeiro(valor: string | string[] | undefined): string | undefined {
  return Array.isArray(valor) ? valor[0] : valor;
}
