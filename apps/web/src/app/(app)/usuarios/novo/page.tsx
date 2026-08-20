import type { Metadata } from "next";
import { notFound } from "next/navigation";
import type { BranchSummary } from "@nexora/contracts";
import { chamarApi } from "../../../../lib/acoes";
import { exigirSessao, pode } from "../../../../lib/sessao-servidor";
import { criarUsuario } from "../acoes";
import { FormularioDeUsuario } from "../formulario";

export const metadata: Metadata = { title: "Novo usuário · NEXORA" };

export default async function NovoUsuarioPage() {
  const sessao = await exigirSessao();
  // 404, e nao 403: quem nao gerencia usuarios nao precisa saber que esta tela
  // existe. O guard da rota de gravacao e quem de fato recusa.
  if (!pode(sessao, "core.user.manage")) notFound();

  const filiais = await chamarApi<readonly BranchSummary[]>("/companies/current/branches");

  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-2xl">Novo usuário</h1>
      <FormularioDeUsuario acao={criarUsuario} filiais={filiais.ok ? filiais.data : []} />
    </div>
  );
}
