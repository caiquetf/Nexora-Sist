import Link from "next/link";
import type { Metadata } from "next";
import type { CompanySummary } from "@nexora/contracts";
import { chamarApi } from "../../../../lib/acoes";
import { exigirSessao, pode } from "../../../../lib/sessao-servidor";
import { SemAcesso } from "../../../../shell/sem-acesso";
import { registrarQuebra } from "../acoes";
import { mensagemDeRecusa } from "../recusa";
import type { DepositoResumo, RelatorioDeQuebras } from "../tipos";
import { PainelDeQuebras } from "./painel";

export const metadata: Metadata = { title: "Quebras · NEXORA" };

/** Data de hoje em Brasilia, no formato da API: o mes da loja, e nao o do UTC. */
function hojeNaLoja(): string {
  return new Date().toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" });
}

/**
 * Uma data AAAA-MM-DD que existe de verdade.
 *
 * Conferir por `Invalid Date` nao basta: `new Date("2026-02-30")` vira 2 de
 * marco calado. So a ida e volta pelo formato prova a data.
 */
function dataValida(valor: string | undefined): string | null {
  if (!valor || !/^\d{4}-\d{2}-\d{2}$/.test(valor)) return null;
  const d = new Date(`${valor}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === valor ? valor : null;
}

export default async function QuebrasPage({
  searchParams,
}: {
  readonly searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const hoje = hojeNaLoja();
  const de = dataValida(primeiro(params.from)) ?? `${hoje.slice(0, 8)}01`;
  const ate = dataValida(primeiro(params.to)) ?? hoje;
  const deposito = primeiro(params.warehouseId) ?? "";

  const consulta = new URLSearchParams({ from: de, to: ate });
  if (/^[0-9a-f-]{36}$/i.test(deposito)) consulta.set("warehouseId", deposito);

  const [sessao, relatorio, depositos, empresa] = await Promise.all([
    exigirSessao(),
    chamarApi<RelatorioDeQuebras>(`/inventory/losses?${consulta.toString()}`),
    chamarApi<DepositoResumo[]>("/inventory/warehouses"),
    chamarApi<CompanySummary>("/companies/current"),
  ]);

  if (!relatorio.ok) {
    return (
      <SemAcesso
        titulo="Quebras"
        mensagem={mensagemDeRecusa(relatorio.error.code, relatorio.error.message, "as quebras")}
        traceId={relatorio.error.traceId}
      />
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl">Quebras e avarias</h1>
          <p className="text-sm text-text-muted">
            A peça que quebrou, lascou ou chegou avariada sai do estoque por aqui, com o motivo. O
            custo é o médio do momento, e o total do mês mostra quanto a loja perdeu.
          </p>
        </div>
        <Link href="/estoque" className="min-h-11 self-center text-sm hover:underline">
          Voltar ao estoque
        </Link>
      </header>

      <PainelDeQuebras
        relatorio={relatorio.data}
        depositos={(depositos.ok ? depositos.data : []).filter((d) => d.isActive)}
        deposito={consulta.get("warehouseId") ?? ""}
        moeda={empresa.ok ? empresa.data.baseCurrency : "BRL"}
        podeRegistrar={pode(sessao, "inventory.move.adjust")}
        registrar={registrarQuebra}
      />
    </div>
  );
}

function primeiro(valor: string | string[] | undefined): string | undefined {
  return Array.isArray(valor) ? valor[0] : valor;
}
