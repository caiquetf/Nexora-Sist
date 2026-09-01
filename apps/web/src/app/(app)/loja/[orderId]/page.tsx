import Link from "next/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import type { CompanySummary } from "@nexora/contracts";
import { chamarApi } from "../../../../lib/acoes";
import { exigirSessao, pode } from "../../../../lib/sessao-servidor";
import { SemAcesso } from "../../../../shell/sem-acesso";
import { Badge } from "../../../../ui";
import { aceitar, cancelar, recusar } from "../acoes";
import { mensagemDeRecusa } from "../recusa";
import {
  ROTULO_DA_SITUACAO,
  ROTULO_DO_MOTIVO,
  TOM_DA_SITUACAO,
  dataHora,
  dinheiro,
  quantidade,
  type PedidoDetalhado,
} from "../tipos";
import { AcoesDoPedido, type ClienteDoCadastro } from "./acoes-do-pedido";

export const metadata: Metadata = { title: "Pedido da loja · NEXORA" };

interface PaginaDeParceiros {
  readonly items: readonly { readonly id: string; readonly legalName: string }[];
}

export default async function PedidoPage({
  params,
}: {
  readonly params: Promise<{ readonly orderId: string }>;
}) {
  const { orderId } = await params;

  const [sessao, pedido, empresa, parceiros] = await Promise.all([
    exigirSessao(),
    chamarApi<PedidoDetalhado>(`/loja/orders/${orderId}`),
    chamarApi<CompanySummary>("/companies/current"),
    // Os clientes do cadastro, para o aceite. `pageSize` alto de propósito e
    // ainda assim uma janela: se a empresa tiver mais clientes do que isto, a
    // escolha precisa virar busca no servidor. Enquanto for lista, ela precisa
    // conter o cliente que se quer escolher — um `select` cujo valor desejado
    // não está entre as opções não avisa nada, só não envia.
    chamarApi<PaginaDeParceiros>("/partners?role=customer&pageSize=200"),
  ]);

  if (!pedido.ok) {
    if (pedido.error.code === "NOT_FOUND") notFound();
    return (
      <SemAcesso
        titulo="Pedido da loja"
        mensagem={mensagemDeRecusa(pedido.error.code, pedido.error.message, "este pedido")}
        traceId={pedido.error.traceId}
      />
    );
  }

  const p = pedido.data;
  const moeda = empresa.ok ? empresa.data.baseCurrency : "BRL";
  const clientes: readonly ClienteDoCadastro[] = parceiros.ok
    ? parceiros.data.items.map((c) => ({ id: c.id, nome: c.legalName }))
    : [];

  const TOM = { neutro: "neutral", aviso: "warning", bom: "success", ruim: "danger" } as const;

  return (
    <div className="flex flex-col gap-4">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-col gap-1">
          <Link href="/loja" className="text-sm text-text-muted hover:underline">
            ← Pedidos da loja
          </Link>
          <h1 className="text-2xl">Pedido {p.externalNumber ?? p.externalId}</h1>
        </div>
        <span className="flex flex-wrap items-center gap-2">
          <Badge tone={TOM[TOM_DA_SITUACAO[p.status] ?? "neutro"]}>
            {ROTULO_DA_SITUACAO[p.status] ?? p.status}
          </Badge>
          {p.divergent ? <Badge tone="warning">total não confere</Badge> : null}
        </span>
      </header>

      {/* A DIVERGENCIA MERECE EXPLICACAO, e nao so um selo.
          Ela nao derruba o pedido de propósito - derrubar faria a loja perder
          venda boa por um centavo de arredondamento do marketplace. Mas alguem
          precisa olhar, e precisa saber o que olhar. */}
      {p.divergent ? (
        <p className="rounded-md border-l-4 border-warning bg-surface p-3 text-sm">
          O canal informou <strong>{dinheiro(p.channelTotal ?? "0", moeda)}</strong> e a nossa conta
          deu <strong>{dinheiro(p.total, moeda)}</strong>. O pedido foi aceito assim mesmo — pode
          ser arredondamento do canal, regra de frete que mudou, ou o pedido ter sido alterado a
          caminho. Confira antes de aceitar.
        </p>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-[2fr_1fr]">
        <div className="flex flex-col gap-4">
          <section className="rounded-lg border border-border bg-surface p-4">
            <h2 className="text-lg">Itens</h2>
            <div className="mt-3 overflow-x-auto">
              <table className="w-full min-w-[36rem] text-sm">
                <thead className="text-left text-text-muted">
                  <tr>
                    <th className="pb-2">Produto</th>
                    <th className="pb-2 text-right">Qtd.</th>
                    <th className="pb-2 text-right">Unitário</th>
                    <th className="pb-2 text-right">Total</th>
                  </tr>
                </thead>
                <tbody>
                  {p.items.map((i) => (
                    <tr key={i.id} className="border-t border-border">
                      <td className="py-2">{i.description}</td>
                      <td className="py-2 text-right">
                        {quantidade(i.quantity)} {i.unitCode}
                      </td>
                      <td className="py-2 text-right">{dinheiro(i.unitPrice, moeda)}</td>
                      <td className="py-2 text-right">{dinheiro(i.total, moeda)}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot className="border-t border-border">
                  <tr>
                    <td colSpan={3} className="pt-2 text-right text-text-muted">
                      Itens
                    </td>
                    <td className="pt-2 text-right">{dinheiro(p.itemsTotal, moeda)}</td>
                  </tr>
                  <tr>
                    <td colSpan={3} className="text-right text-text-muted">
                      Frete
                    </td>
                    <td className="text-right">{dinheiro(p.freight, moeda)}</td>
                  </tr>
                  <tr>
                    <td colSpan={3} className="text-right text-text-muted">
                      Desconto
                    </td>
                    <td className="text-right">−{dinheiro(p.discount, moeda)}</td>
                  </tr>
                  <tr className="font-semibold">
                    <td colSpan={3} className="pt-1 text-right">
                      Total
                    </td>
                    <td className="pt-1 text-right">{dinheiro(p.total, moeda)}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </section>

          <AcoesDoPedido
            orderId={p.id}
            situacao={p.status}
            podeDecidir={pode(sessao, "ecommerce.order.manage")}
            clientes={clientes}
            clienteSugerido={null}
            aceitar={aceitar}
            recusar={recusar}
            cancelar={cancelar}
          />
        </div>

        <aside className="flex flex-col gap-4">
          <section className="rounded-lg border border-border bg-surface p-4">
            <h2 className="text-lg">Quem comprou</h2>
            {/* Estes dados vieram do CANAL, e nao do cadastro. Dizer isso evita
                que alguem os trate como cadastro conferido. */}
            <p className="mt-1 text-xs text-text-muted">
              Informado pelo canal — não é o cadastro de parceiros.
            </p>
            <dl className="mt-3 flex flex-col gap-2 text-sm">
              <Linha rotulo="Nome" valor={p.customerName} />
              <Linha rotulo="Documento" valor={p.customerDocument} />
              <Linha rotulo="E-mail" valor={p.customerEmail} />
              <Linha rotulo="Telefone" valor={p.customerPhone} />
            </dl>
          </section>

          <section className="rounded-lg border border-border bg-surface p-4">
            <h2 className="text-lg">Entrega</h2>
            <dl className="mt-3 flex flex-col gap-2 text-sm">
              <Linha rotulo="Endereço" valor={p.shippingAddress} />
              <Linha
                rotulo="Cidade"
                valor={
                  p.shippingCity
                    ? `${p.shippingCity}${p.shippingState ? ` / ${p.shippingState}` : ""}`
                    : null
                }
              />
              <Linha rotulo="CEP" valor={p.shippingZip} />
            </dl>
          </section>

          <section className="rounded-lg border border-border bg-surface p-4">
            <h2 className="text-lg">Registro</h2>
            <dl className="mt-3 flex flex-col gap-2 text-sm">
              <Linha rotulo="Recebido em" valor={dataHora(p.placedAt)} />
              <Linha rotulo="Identificador no canal" valor={p.externalId} />
              {p.acceptedAt ? <Linha rotulo="Aceito em" valor={dataHora(p.acceptedAt)} /> : null}
              {p.refusalReason ? (
                <Linha
                  rotulo="Motivo da recusa"
                  valor={
                    ROTULO_DO_MOTIVO[p.refusalReason as keyof typeof ROTULO_DO_MOTIVO] ??
                    p.refusalReason
                  }
                />
              ) : null}
              {p.refusalNote ? <Linha rotulo="Observação" valor={p.refusalNote} /> : null}
            </dl>
            {p.saleId ? (
              <Link
                href={`/vendas/${p.saleId}`}
                className="mt-3 inline-flex text-sm font-semibold hover:underline"
              >
                Ver a venda que este pedido gerou →
              </Link>
            ) : null}
          </section>
        </aside>
      </div>
    </div>
  );
}

function Linha({ rotulo, valor }: { readonly rotulo: string; readonly valor: string | null }) {
  return (
    <div className="flex flex-wrap justify-between gap-2">
      <dt className="text-text-muted">{rotulo}</dt>
      <dd className="text-right">{valor ?? "—"}</dd>
    </div>
  );
}
