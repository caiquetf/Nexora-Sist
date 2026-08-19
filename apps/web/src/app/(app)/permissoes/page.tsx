import type { Metadata } from "next";
import type { PermissionMatrix } from "@nexora/contracts";
import { chamarApi } from "../../../lib/acoes";
import { exigirSessao, pode } from "../../../lib/sessao-servidor";
import { SemAcesso } from "../../../shell/sem-acesso";
import { gravarMatriz } from "./acoes";
import { MatrizDePermissoes } from "./matriz";

export const metadata: Metadata = { title: "Permissoes · NEXORA" };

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
        titulo="Permissoes"
        mensagem={
          matriz.error.code === "PERMISSION_DENIED"
            ? "Voce nao tem permissao para ver a matriz desta empresa."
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
        <h1 className="text-2xl">Permissoes</h1>
        <p className="text-sm text-text-muted">
          {podeGravar
            ? "Marque quais papeis tem cada permissao nesta empresa."
            : "Somente leitura: alterar a matriz e atribuicao do proprietario da instalacao."}
        </p>
      </header>

      <MatrizDePermissoes matriz={matriz.data} acao={gravarMatriz} somenteLeitura={!podeGravar} />
    </div>
  );
}
