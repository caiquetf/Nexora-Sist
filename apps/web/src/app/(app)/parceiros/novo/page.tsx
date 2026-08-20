import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { exigirSessao, pode } from "../../../../lib/sessao-servidor";
import { criarParceiro } from "../acoes";
import { FormularioDeParceiro } from "../formulario";

export const metadata: Metadata = { title: "Novo cadastro · NEXORA" };

export default async function NovoParceiroPage() {
  const sessao = await exigirSessao();
  // `notFound` e nao uma tela de recusa: quem nao pode gerenciar nao deveria ter
  // chegado ate aqui pelo menu, e confirmar que a rota existe nao acrescenta
  // nada. A rota da API tem o proprio guard, que e quem de fato recusa.
  if (!pode(sessao, "registry.partner.manage")) notFound();

  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-2xl">Novo cliente ou fornecedor</h1>
      <FormularioDeParceiro acao={criarParceiro} />
    </div>
  );
}
