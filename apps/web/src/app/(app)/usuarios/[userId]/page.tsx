import type { Metadata } from "next";
import { notFound } from "next/navigation";
import type { BranchSummary, UserSummary } from "@nexora/contracts";
import { chamarApi } from "../../../../lib/acoes";
import { exigirSessao, pode } from "../../../../lib/sessao-servidor";
import { SemAcesso } from "../../../../shell/sem-acesso";
import { atualizarUsuario } from "../acoes";
import { FormularioDeUsuario } from "../formulario";

export const metadata: Metadata = { title: "Usuário · NEXORA" };

export default async function EditarUsuarioPage({
  params,
}: {
  readonly params: Promise<{ userId: string }>;
}) {
  const { userId } = await params;
  const sessao = await exigirSessao();
  if (!pode(sessao, "core.user.manage")) notFound();

  const [usuario, filiais] = await Promise.all([
    chamarApi<UserSummary>(`/users/${userId}`),
    // Inclui as INATIVAS de proposito. O formulario reenvia a lista inteira de
    // filiais marcadas, entao uma filial que nao aparecesse aqui teria o
    // vinculo apagado em silencio ao salvar. E o desfecho e pior do que perder
    // um vinculo: ficar sem NENHUM vinculo significa acesso a TODAS as filiais
    // da empresa (`AuthService.branchesFor`) - a pessoa terminaria com mais
    // acesso do que tinha, por causa de uma tela que escondeu um dado.
    chamarApi<readonly BranchSummary[]>("/companies/current/branches?includeInactive=true"),
  ]);

  // A API ja devolve 404 para quem nao tem vinculo com esta empresa - dizer
  // "existe, mas voce nao pode" confirmaria a conta a quem chutou o
  // identificador. A tela repete a mesma resposta.
  if (!usuario.ok) notFound();

  // O mesmo raciocinio do comentario acima, pelo caminho da falha: sem a
  // lista, o formulario mostraria "nenhuma filial", e salvar apagaria TODOS
  // os vinculos - acesso a todas as filiais por causa de uma requisicao que
  // falhou. A edicao nao abre sem a lista.
  if (!filiais.ok) {
    return (
      <SemAcesso
        titulo={usuario.data.name}
        mensagem={`Não foi possível carregar a lista de filiais, e sem ela salvar apagaria os vínculos deste usuário: ${filiais.error.message}`}
        traceId={filiais.error.traceId}
      />
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="text-2xl">{usuario.data.name}</h1>
        <p className="text-sm text-text-muted">{usuario.data.email}</p>
      </div>
      <FormularioDeUsuario acao={atualizarUsuario} usuario={usuario.data} filiais={filiais.data} />
    </div>
  );
}
