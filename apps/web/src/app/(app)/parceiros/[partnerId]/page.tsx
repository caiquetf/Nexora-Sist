import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { chamarApi } from "../../../../lib/acoes";
import { exigirSessao, pode } from "../../../../lib/sessao-servidor";
import { atualizarParceiro } from "../acoes";
import { FormularioDeParceiro } from "../formulario";
import { documento as formatarDocumento } from "../../../../lib/rotulos";
import type { ParceiroDetalhe } from "../tipos";

export const metadata: Metadata = { title: "Cadastro · NEXORA" };

export default async function ParceiroPage({
  params,
}: {
  readonly params: Promise<{ partnerId: string }>;
}) {
  const { partnerId } = await params;
  const sessao = await exigirSessao();
  if (!pode(sessao, "registry.partner.manage")) notFound();

  const parceiro = await chamarApi<ParceiroDetalhe>(`/registry/partners/${partnerId}`);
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
    </div>
  );
}
