import type { Metadata } from "next";
import { chamarApi } from "../../../lib/acoes";
import { SemAcesso } from "../../../shell/sem-acesso";
import { aplicarLicenca } from "./acoes";
import { EstadoDaInstalacao, type EstadoDaLicenca } from "./estado";

export const metadata: Metadata = { title: "Licença · NEXORA" };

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
        titulo="Licença"
        mensagem={
          estado.error.code === "PERMISSION_DENIED"
            ? "Somente quem administra a licença da instalação vê esta tela."
            : estado.error.message
        }
        traceId={estado.error.traceId}
      />
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <header className="flex flex-col gap-1">
        <h1 className="text-2xl">Licença</h1>
        <p className="text-sm text-text-muted">
          O código da instalação identifica este servidor para a emissão. A licença é verificada
          aqui mesmo, sem falar com o fabricante.
        </p>
      </header>
      <EstadoDaInstalacao estado={estado.data} acao={aplicarLicenca} />
    </div>
  );
}
