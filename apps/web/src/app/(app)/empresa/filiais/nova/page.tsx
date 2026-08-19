import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { exigirSessao, pode } from "../../../../../lib/sessao-servidor";
import { criarFilial } from "../../acoes";
import { FormularioDeFilial } from "../../formulario-de-filial";

export const metadata: Metadata = { title: "Nova filial · NEXORA" };

export default async function NovaFilialPage() {
  const sessao = await exigirSessao();
  // 404, e nao 403: quem nao administra a empresa nao precisa saber que a tela
  // existe. O guard da rota de gravacao e quem de fato recusa.
  if (!pode(sessao, "core.company.manage")) notFound();

  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-2xl">Nova filial</h1>
      <FormularioDeFilial acao={criarFilial} />
    </div>
  );
}
