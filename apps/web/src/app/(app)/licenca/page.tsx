import type { Metadata } from "next";
import { chamarApi } from "../../../lib/acoes";
import { SemAcesso } from "../../../shell/sem-acesso";
import { aplicarLicenca } from "./acoes";
import { EstadoDaInstalacao, type EstadoDaLicenca } from "./estado";

export const metadata: Metadata = { title: "Licenca · NEXORA" };

/**
 * Licenca desta instalacao.
 *
 * Disponivel em qualquer estado - inclusive sem licenca nenhuma, que e
 * exatamente quando o administrador mais precisa dela.
 */
export default async function LicencaPage() {
  const estado = await chamarApi<EstadoDaLicenca>("/license");

  if (!estado.ok) {
    return (
      <SemAcesso
        titulo="Licenca"
        mensagem={
          estado.error.code === "PERMISSION_DENIED"
            ? "Somente quem administra a licenca da instalacao ve esta tela."
            : estado.error.message
        }
        traceId={estado.error.traceId}
      />
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <header className="flex flex-col gap-1">
        <h1 className="text-2xl">Licenca</h1>
        <p className="text-sm text-text-muted">
          O codigo da instalacao identifica este servidor para a emissao. A licenca e verificada
          aqui mesmo, sem falar com o fabricante.
        </p>
      </header>
      <EstadoDaInstalacao estado={estado.data} acao={aplicarLicenca} />
    </div>
  );
}
