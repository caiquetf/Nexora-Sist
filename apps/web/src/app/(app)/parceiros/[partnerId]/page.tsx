import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { chamarApi } from "../../../../lib/acoes";
import { exigirSessao, pode } from "../../../../lib/sessao-servidor";
import { atualizarParceiro } from "../acoes";
import { FormularioDeParceiro } from "../formulario";
import { documento as formatarDocumento } from "../../../../lib/rotulos";
import type { ParceiroDetalhe } from "../tipos";
import { definirTabelaDoCliente } from "../../tabelas-de-preco/acoes";
import type { TabelaDePreco } from "../../tabelas-de-preco/tipos";
import { TabelaDoCliente } from "./tabela-do-cliente";

export const metadata: Metadata = { title: "Cadastro · NEXORA" };

export default async function ParceiroPage({
  params,
}: {
  readonly params: Promise<{ partnerId: string }>;
}) {
  const { partnerId } = await params;
  const sessao = await exigirSessao();
  if (!pode(sessao, "registry.partner.manage")) notFound();

  const [parceiro, tabelas] = await Promise.all([
    chamarApi<ParceiroDetalhe>(`/registry/partners/${partnerId}`),
    chamarApi<TabelaDePreco[]>("/registry/price-tables"),
  ]);
  if (!parceiro.ok) notFound();

  return (
    <div className="flex flex-col gap-4">
      <header className="flex flex-col gap-1">
        <h1 className="text-2xl">{parceiro.data.legalName}</h1>
        <p className="text-sm text-text-muted">
          {parceiro.data.document ? formatarDocumento(parceiro.data.document) : "Sem documento"}
        </p>
      </header>
      <FormularioDeParceiro parceiro={parceiro.data} acao={atualizarParceiro} />
      {parceiro.data.roles.includes("customer") && tabelas.ok ? (
        <TabelaDoCliente
          partnerId={parceiro.data.id}
          atual={parceiro.data.priceTableId}
          tabelas={tabelas.data}
          podeEscolher={pode(sessao, "registry.product.manage")}
          definir={definirTabelaDoCliente}
        />
      ) : null}
    </div>
  );
}
