import type { Metadata } from "next";
import { chamarApi } from "../../../lib/acoes";
import { exigirSessao, pode } from "../../../lib/sessao-servidor";
import { SemAcesso } from "../../../shell/sem-acesso";
import { ativarModulo, desativarModulo } from "./acoes";
import { ListaDeModulos, type EstadoDeModulo } from "./lista";

export const metadata: Metadata = { title: "Módulos · NEXORA" };

/**
 * Modulos da instalacao.
 *
 * O que existe no servidor e decisao de EMPACOTAMENTO - o modulo precisa estar
 * no artefato. O que esta ligado nesta empresa e decisao do administrador, e e
 * o que esta tela controla.
 */
export default async function ModulosPage() {
  const sessao = await exigirSessao();
  const modulos = await chamarApi<EstadoDeModulo[]>("/modules");

  if (!modulos.ok) {
    return (
      <SemAcesso
        titulo="Módulos"
        mensagem={
          modulos.error.code === "PERMISSION_DENIED"
            ? "Você não tem permissão para ver os módulos desta empresa."
            : modulos.error.message
        }
        traceId={modulos.error.traceId}
      />
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <header className="flex flex-col gap-1">
        <h1 className="text-2xl">Módulos</h1>
        <p className="text-sm text-text-muted">
          Ligue nesta empresa o que ela usa. Um módulo fora da licença não pode ser ativado — e a
          tela diz isso em vez de deixar o botão falhar.
        </p>
      </header>
      <ListaDeModulos
        modulos={modulos.data}
        podeGerenciar={pode(sessao, "core.settings.manage")}
        ativar={ativarModulo}
        desativar={desativarModulo}
      />
    </div>
  );
}
