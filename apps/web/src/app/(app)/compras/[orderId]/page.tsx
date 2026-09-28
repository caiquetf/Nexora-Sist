import Link from "next/link";
import type { Metadata } from "next";
import type { BranchSummary, CompanySummary } from "@nexora/contracts";
import { chamarApi } from "../../../../lib/acoes";
import { exigirSessao, pode } from "../../../../lib/sessao-servidor";
import { SemAcesso } from "../../../../shell/sem-acesso";
import { listasQueFalharam } from "../../../../lib/listas";
import { ListasIncompletas } from "../../../../shell/listas-incompletas";
import { atualizarCompra, moverCompra, receberMercadoria, retomarEntrada } from "../acoes";
import { FormularioDeCompra } from "../formulario";
import { mensagemDeRecusa } from "../recusa";
import type { CompraDetalhe } from "../tipos";
import { FichaDaCompra } from "./ficha";
import { FormularioDeRecebimento } from "./recebimento";

export const metadata: Metadata = { title: "Compra · NEXORA" };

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

export default async function CompraPage({
  params,
}: {
  readonly params: Promise<{ orderId: string }>;
}) {
  const { orderId } = await params;
  const [sessao, compra, empresa] = await Promise.all([
    exigirSessao(),
    chamarApi<CompraDetalhe>(`/purchases/orders/${orderId}`),
    chamarApi<CompanySummary>("/companies/current"),
  ]);

  if (!compra.ok) {
    return (
      <SemAcesso
        titulo="Compra"
        mensagem={mensagemDeRecusa(compra.error.code, compra.error.message, "esta compra")}
        traceId={compra.error.traceId}
      />
    );
  }

  const moeda = empresa.ok ? empresa.data.baseCurrency : "BRL";
  const editavel = compra.data.status === "quote" && pode(sessao, "purchases.order.create");
  const podeReceber = compra.data.aceitaRecebimento && pode(sessao, "purchases.receipt.create");

  // Os depositos servem ao recebimento tambem, e nao so a edicao: sem eles a
  // tela de receber ficaria sem para onde mandar a mercadoria.
  const precisaDeListas = editavel || podeReceber;
  const [fornecedores, depositos, filiais] = precisaDeListas
    ? await Promise.all([
        chamarApi<{ items: ParceiroResumo[] }>("/registry/partners?role=supplier&pageSize=200"),
        chamarApi<DepositoResumo[]>("/inventory/warehouses"),
        chamarApi<BranchSummary[]>("/companies/current/branches"),
      ])
    : [null, null, null];
  // Os depositos alimentam o recebimento: sem eles o formulario de receber
  // simplesmente sumia, e a pessoa nao sabia se a compra ainda aceitava
  // mercadoria ou se a tela tinha falhado.
  const falhas = listasQueFalharam({
    "a lista de fornecedores": fornecedores,
    "a lista de depósitos": depositos,
    "a lista de filiais": filiais,
  });

  const opcoesDeDeposito = (depositos?.ok ? depositos.data : [])
    .filter((d) => d.isActive)
    .map((d) => ({ id: d.id, rotulo: `${d.code} — ${d.name}` }));

  return (
    <div className="flex flex-col gap-4">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl">
            {compra.data.orderNumber ?? compra.data.quoteNumber} — {compra.data.supplierName}
          </h1>
          <p className="text-sm text-text-muted">
            Emitida em {new Date(compra.data.issuedAt).toLocaleString("pt-BR")}.
            {compra.data.expectedAt
              ? ` Previsão de entrega em ${new Date(`${compra.data.expectedAt}T00:00:00`).toLocaleDateString("pt-BR")}.`
              : ""}
          </p>
        </div>
        <Link href="/compras" className="min-h-11 self-center text-sm hover:underline">
          Voltar
        </Link>
      </header>

      <FichaDaCompra
        compra={compra.data}
        moeda={moeda}
        podeMover={pode(sessao, "purchases.order.approve")}
        podeCancelar={pode(sessao, "purchases.order.cancel")}
        podeRetomar={pode(sessao, "purchases.receipt.create")}
        mover={moverCompra}
        retomar={retomarEntrada}
      />

      <ListasIncompletas falhas={falhas} />

      {podeReceber && opcoesDeDeposito.length > 0 ? (
        <FormularioDeRecebimento
          compra={compra.data}
          depositos={opcoesDeDeposito}
          acao={receberMercadoria}
          moeda={moeda}
        />
      ) : null}

      {editavel && fornecedores && filiais?.ok ? (
        <section className="flex flex-col gap-3">
          <h2 className="text-lg">Editar cotação</h2>
          {/* So a cotacao aceita edicao: editar um pedido emitido mudaria o que
              o fornecedor recebeu, e editar um recebido mudaria o que ja entrou
              no galpao. */}
          <FormularioDeCompra
            compra={compra.data}
            fornecedores={(fornecedores.ok ? fornecedores.data.items : []).map((f) => ({
              id: f.id,
              rotulo: f.tradeName ?? f.legalName,
            }))}
            depositos={opcoesDeDeposito}
            filiais={filiais.data.map((f) => ({
              id: f.id,
              rotulo: `${f.code} — ${f.name}`,
            }))}
            acao={atualizarCompra}
          />
        </section>
      ) : null}
    </div>
  );
}
