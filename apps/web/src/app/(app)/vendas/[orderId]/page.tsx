import Link from "next/link";
import type { Metadata } from "next";
import type { CompanySummary } from "@nexora/contracts";
import { chamarApi } from "../../../../lib/acoes";
import { exigirSessao, pode } from "../../../../lib/sessao-servidor";
import { SemAcesso } from "../../../../shell/sem-acesso";
import { atualizarVenda, definirPrevisao, lancarSinal, moverVenda } from "../acoes";
import { FormularioDeVenda } from "../formulario";
import { mensagemDeRecusa } from "../recusa";
import type { VendaDetalhe } from "../tipos";
import { PainelDaEncomenda } from "./encomenda";
import { FichaDaVenda } from "./ficha";

export const metadata: Metadata = { title: "Venda · NEXORA" };

interface ParceiroResumo {
  readonly id: string;
  readonly legalName: string;
  readonly tradeName: string | null;
}

interface DepositoResumo {
  readonly id: string;
  readonly code: string;
  readonly name: string;
  readonly isActive: boolean;
}

export default async function VendaPage({
  params,
}: {
  readonly params: Promise<{ orderId: string }>;
}) {
  const { orderId } = await params;
  const [sessao, venda, empresa, limite] = await Promise.all([
    exigirSessao(),
    chamarApi<VendaDetalhe>(`/sales/orders/${orderId}`),
    chamarApi<CompanySummary>("/companies/current"),
    chamarApi<{ limitPercent: string | null }>("/sales/discount-policy/me"),
  ]);

  if (!venda.ok) {
    return (
      <SemAcesso
        titulo="Venda"
        mensagem={mensagemDeRecusa(venda.error.code, venda.error.message, "esta venda")}
        traceId={venda.error.traceId}
      />
    );
  }

  const editavel = venda.data.status === "quote" && pode(sessao, "sales.order.create");
  const [clientes, depositos, filiais] = editavel
    ? await Promise.all([
        chamarApi<{ items: ParceiroResumo[] }>("/registry/partners?role=customer&pageSize=200"),
        chamarApi<DepositoResumo[]>("/inventory/warehouses"),
        chamarApi<{ id: string; code: string; name: string }[]>("/companies/current/branches"),
      ])
    : [null, null, null];

  return (
    <div className="flex flex-col gap-4">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl">
            {venda.data.orderNumber ?? venda.data.quoteNumber} — {venda.data.customerName}
          </h1>
          <p className="text-sm text-text-muted">
            Emitida em {new Date(venda.data.issuedAt).toLocaleString("pt-BR")}.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-4">
          {venda.data.status === "quote" ? (
            <Link
              href={`/vendas/${venda.data.id}/imprimir`}
              className="min-h-11 self-center text-sm hover:underline"
            >
              Imprimir ou enviar orçamento
            </Link>
          ) : null}
          <Link href="/vendas" className="min-h-11 self-center text-sm hover:underline">
            Voltar
          </Link>
        </div>
      </header>

      <FichaDaVenda
        venda={venda.data}
        moeda={empresa.ok ? empresa.data.baseCurrency : "BRL"}
        podeMover={pode(sessao, "sales.order.fulfill")}
        podeCancelar={pode(sessao, "sales.order.cancel")}
        mover={moverVenda}
      />

      <PainelDaEncomenda
        venda={venda.data}
        moeda={empresa.ok ? empresa.data.baseCurrency : "BRL"}
        podeReceber={pode(sessao, "sales.order.fulfill")}
        podeDevolver={pode(sessao, "sales.order.cancel")}
        podeMudarData={pode(sessao, "sales.order.create")}
        lancar={lancarSinal}
        definirData={definirPrevisao}
      />

      {editavel && clientes && depositos && filiais ? (
        <section className="flex flex-col gap-3">
          <h2 className="text-lg">Editar orçamento</h2>
          {/* So o orcamento aceita edicao: editar um pedido mudaria o que o
              cliente aceitou, e editar uma venda mudaria o que ja saiu. */}
          <FormularioDeVenda
            venda={venda.data}
            clientes={(clientes.ok ? clientes.data.items : []).map((c) => ({
              id: c.id,
              rotulo: c.tradeName ?? c.legalName,
            }))}
            depositos={(depositos.ok ? depositos.data : [])
              .filter((d) => d.isActive)
              .map((d) => ({ id: d.id, rotulo: `${d.code} — ${d.name}` }))}
            filiais={(filiais.ok ? filiais.data : []).map((f) => ({
              id: f.id,
              rotulo: `${f.code} — ${f.name}`,
            }))}
            limiteDeDesconto={limite.ok ? limite.data.limitPercent : "0"}
            acao={atualizarVenda}
          />
        </section>
      ) : null}
    </div>
  );
}
