import type { Metadata } from "next";
import { notFound } from "next/navigation";
import type { BranchSummary } from "@nexora/contracts";
import { chamarApi } from "../../../../lib/acoes";
import { exigirSessao, pode } from "../../../../lib/sessao-servidor";
import { SemAcesso } from "../../../../shell/sem-acesso";
import { criarUsuario } from "../acoes";
import { FormularioDeUsuario } from "../formulario";

export const metadata: Metadata = { title: "Novo usuário · NEXORA" };

export default async function NovoUsuarioPage() {
  const sessao = await exigirSessao();
  // 404, e nao 403: quem nao gerencia usuarios nao precisa saber que esta tela
  // existe. O guard da rota de gravacao e quem de fato recusa.
  if (!pode(sessao, "core.user.manage")) notFound();

  const filiais = await chamarApi<readonly BranchSummary[]>("/companies/current/branches");

  // Sem a lista, o formulario diria "esta empresa ainda nao tem filiais" e
  // criaria o usuario sem vinculo nenhum - que da acesso a TODAS as filiais.
  // Uma falha de rede nao pode conceder acesso.
  if (!filiais.ok) {
    return (
      <SemAcesso
        titulo="Novo usuário"
        mensagem={`Não foi possível carregar a lista de filiais: ${filiais.error.message}`}
        traceId={filiais.error.traceId}
      />
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-2xl">Novo usuário</h1>
      <FormularioDeUsuario acao={criarUsuario} filiais={filiais.data} />
    </div>
  );
}
