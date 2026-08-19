import type { Metadata } from "next";
import { notFound } from "next/navigation";
import type { BranchSummary } from "@nexora/contracts";
import { chamarApi } from "../../../../../lib/acoes";
import { exigirSessao, pode } from "../../../../../lib/sessao-servidor";
import { atualizarFilial } from "../../acoes";
import { FormularioDeFilial } from "../../formulario-de-filial";

export const metadata: Metadata = { title: "Filial · NEXORA" };

/**
 * Edicao de filial.
 *
 * A filial vem da LISTA da empresa, e nao de uma rota por identificador: a
 * listagem ja e escopada pela empresa do contexto, entao um identificador de
 * outra empresa simplesmente nao esta la - sem precisar de uma rota nova que
 * teria de repetir a mesma conferencia.
 */
export default async function EditarFilialPage({
  params,
}: {
  readonly params: Promise<{ branchId: string }>;
}) {
  const { branchId } = await params;
  const sessao = await exigirSessao();
  if (!pode(sessao, "core.company.manage")) notFound();

  const filiais = await chamarApi<readonly BranchSummary[]>(
    "/companies/current/branches?includeInactive=true",
  );
  if (!filiais.ok) notFound();

  const filial = filiais.data.find((f) => f.id === branchId);
  if (!filial) notFound();

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="text-2xl">{filial.name}</h1>
        <p className="font-mono text-sm text-text-muted">{filial.code}</p>
      </div>
      <FormularioDeFilial acao={atualizarFilial} filial={filial} />
    </div>
  );
}
