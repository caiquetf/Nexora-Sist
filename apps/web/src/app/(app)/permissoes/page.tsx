import type { Metadata } from "next";
import type { PermissionMatrix } from "@nexora/contracts";
import { chamarApi } from "../../../lib/acoes";
import { exigirSessao, pode } from "../../../lib/sessao-servidor";
import { SemAcesso } from "../../../shell/sem-acesso";
import { gravarMatriz } from "./acoes";
import { MatrizDePermissoes } from "./matriz";

export const metadata: Metadata = { title: "Permissões · NEXORA" };

/**
 * Quem pode o que, nesta empresa.
 *
 * Ler a matriz exige `core.permission.view`; grava-la exige
 * `core.permission.manage`, que e do owner e nao concedivel. A separacao e
 * proposital: um administrador precisa ENTENDER por que uma tela responde 403,
 * sem poder mudar a politica da empresa por conta propria.
 */
export default async function PermissoesPage() {
  const [sessao, matriz] = await Promise.all([
    exigirSessao(),
    chamarApi<PermissionMatrix>("/permissions"),
  ]);

  if (!matriz.ok) {
    return (
      <SemAcesso
        titulo="Permissões"
        mensagem={
          matriz.error.code === "PERMISSION_DENIED"
            ? "Você não tem permissão para ver a matriz desta empresa."
            : matriz.error.message
        }
        traceId={matriz.error.traceId}
      />
    );
  }

  const podeGravar = pode(sessao, "core.permission.manage");

  return (
    <div className="flex flex-col gap-4">
      <header className="flex flex-col gap-1">
        <h1 className="text-2xl">Permissões</h1>
        <p className="text-sm text-text-muted">
          {podeGravar
            ? "Marque quais papéis têm cada permissão nesta empresa."
            : "Somente leitura: alterar a matriz é atribuição do proprietário da instalação."}
        </p>
      </header>

      <MatrizDePermissoes matriz={matriz.data} acao={gravarMatriz} somenteLeitura={!podeGravar} />
    </div>
  );
}
