import type { ReactNode } from "react";
import { apiFetch } from "../../lib/api";
import { exigirSessao, navegacao } from "../../lib/sessao-servidor";
import { lerAcesso } from "../../lib/session";
import { Conta } from "../../shell/conta";
import { Navegacao } from "../../shell/navegacao";
import { AlternadorDeTema } from "../../shell/tema";

/**
 * Shell da aplicacao.
 *
 * Tudo que exige sessao vive dentro deste grupo de rotas. O portao do middleware
 * ja resolveu a ausencia de cookie; aqui se descobre o que so a API sabe - sessao
 * encerrada em outro dispositivo, papel rebaixado, empresa desativada.
 *
 * As duas leituras acontecem em PARALELO: a identidade e o menu nao dependem uma
 * da outra, e encadea-las dobraria a espera antes da primeira pintura.
 */
export default async function AppLayout({ children }: { readonly children: ReactNode }) {
  const [sessao, itens, empresa] = await Promise.all([exigirSessao(), navegacao(), empresaAtual()]);

  return (
    <div className="flex min-h-dvh flex-col bg-background lg:flex-row">
      <Navegacao itens={itens} />

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex items-center justify-between gap-3 border-b border-border bg-surface px-4 py-2">
          {/* O seletor de filial entra junto do primeiro modulo que depende de
              filial (Fase 5); ate la mostrar um seletor de um item so seria
              ruido. */}
          <p className="truncate text-sm text-text-muted">{empresa}</p>
          <div className="flex items-center gap-2">
            <AlternadorDeTema />
            <Conta email={sessao.email} role={sessao.role} companyName={empresa} />
          </div>
        </header>

        {/* `min-w-0` nos dois containers: sem isso, um filho largo - tabela -
            estica o flex e produz rolagem horizontal na pagina inteira, que e
            exatamente o que o criterio de saida da fase proibe. */}
        <main className="min-w-0 flex-1 p-4">{children}</main>
      </div>
    </div>
  );
}

/** Razao social da empresa da sessao, para o cabecalho. */
async function empresaAtual(): Promise<string> {
  const token = await lerAcesso();
  if (!token) return "";
  const resultado = await apiFetch<{ legalName: string; tradeName: string | null }>(
    "/companies/current",
    { token },
  );
  if (!resultado.ok) return "";
  return resultado.data.tradeName ?? resultado.data.legalName;
}
