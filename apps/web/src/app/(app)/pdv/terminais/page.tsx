import Link from "next/link";
import type { Metadata } from "next";
import type { BranchSummary } from "@nexora/contracts";
import { chamarApi } from "../../../../lib/acoes";
import { exigirSessao, pode } from "../../../../lib/sessao-servidor";
import { SemAcesso } from "../../../../shell/sem-acesso";
import { Badge } from "../../../../ui";
import { atualizarTerminal, criarTerminal, definirConsumidorPadrao } from "../acoes";
import { mensagemDeRecusa } from "../recusa";
import type { PreferenciasDoBalcao, TerminalResumo } from "../tipos";
import { FormularioDeConsumidor, FormularioDeEdicao, FormularioDeTerminal } from "./formularios";

export const metadata: Metadata = { title: "Terminais do PDV · NEXORA" };

interface DepositoResumo {
  readonly id: string;
  readonly code: string;
  readonly name: string;
  readonly branchId: string;
  readonly isActive: boolean;
}

interface ParceiroResumo {
  readonly id: string;
  readonly legalName: string;
  readonly document: string | null;
}

export default async function TerminaisPage() {
  const [sessao, terminais, depositos, filiais, preferencias] = await Promise.all([
    exigirSessao(),
    chamarApi<readonly TerminalResumo[]>("/pos/terminals"),
    chamarApi<readonly DepositoResumo[]>("/inventory/warehouses"),
    chamarApi<readonly BranchSummary[]>("/companies/current/branches"),
    chamarApi<PreferenciasDoBalcao>("/pos/settings"),
  ]);

  if (!terminais.ok) {
    return (
      <SemAcesso
        titulo="Terminais"
        mensagem={mensagemDeRecusa(terminais.error.code, terminais.error.message, "os terminais")}
        traceId={terminais.error.traceId}
      />
    );
  }

  const podeConfigurar = pode(sessao, "pos.terminal.manage");
  const depositosAtivos = depositos.ok
    ? depositos.data
        .filter((d) => d.isActive)
        .map((d) => ({ id: d.id, rotulo: `${d.code} · ${d.name}` }))
    : [];

  // A lista de clientes traz os primeiros duzentos, e por isso o valor JÁ
  // CONFIGURADO entra nela mesmo que não esteja entre eles: um `<select>` cujo
  // `defaultValue` não casa com opção nenhuma aparece vazio, e salvar o
  // formulário apagaria a preferência sem ninguém pedir (CLAUDE.md, defeito 3).
  const clientes = await chamarApi<{ items: readonly ParceiroResumo[] }>(
    "/registry/partners?role=customer&pageSize=200",
  );
  const opcoesDeCliente = clientes.ok ? [...clientes.data.items] : [];
  const configurado = preferencias.ok ? preferencias.data.defaultCustomerId : null;
  if (configurado && !opcoesDeCliente.some((c) => c.id === configurado)) {
    opcoesDeCliente.unshift({
      id: configurado,
      legalName:
        (preferencias.ok ? preferencias.data.defaultCustomerName : null) ??
        "(cliente fora do cadastro atual)",
      document: null,
    });
  }

  return (
    <div className="flex flex-col gap-4">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl">Terminais do PDV</h1>
        <Link href="/pdv" className="min-h-11 self-center text-sm hover:underline">
          Frente de caixa
        </Link>
      </header>

      <section className="rounded-lg border border-border bg-surface">
        <h2 className="border-b border-border p-3 text-lg">Terminais</h2>
        {terminais.data.length === 0 ? (
          <p className="p-4 text-sm text-text-muted">
            Nenhum terminal cadastrado. Cada gaveta do balcão é um terminal: somá-las esconderia a
            diferença de uma dentro da outra.
          </p>
        ) : (
          <ul className="divide-y divide-border">
            {terminais.data.map((t) => (
              <li key={t.id}>
                <div className="flex flex-wrap items-center gap-3 p-3">
                  <span className="font-mono text-xs">{t.code}</span>
                  <span className="min-w-0 flex-1 font-medium">{t.name}</span>
                  {!t.warehouseId ? (
                    <Badge tone="warning">sem depósito</Badge>
                  ) : (
                    <span className="text-sm text-text-muted">
                      {depositos.ok
                        ? (depositos.data.find((d) => d.id === t.warehouseId)?.name ??
                          "(depósito removido)")
                        : "—"}
                    </span>
                  )}
                  {t.sessaoAberta ? <Badge tone="success">caixa aberto</Badge> : null}
                  {!t.isActive ? <Badge tone="neutral">desativado</Badge> : null}
                </div>
                {podeConfigurar ? (
                  <FormularioDeEdicao
                    acao={atualizarTerminal}
                    terminal={t}
                    depositos={depositosAtivos}
                  />
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </section>

      {podeConfigurar ? (
        <>
          <FormularioDeTerminal
            acao={criarTerminal}
            filiais={filiais.ok ? filiais.data.map((f) => ({ id: f.id, rotulo: f.name })) : []}
            depositos={depositosAtivos}
          />
          <FormularioDeConsumidor
            acao={definirConsumidorPadrao}
            atual={configurado}
            tolerancia={preferencias.ok ? preferencias.data.differenceTolerance : "0"}
            clientes={opcoesDeCliente.map((c) => ({
              id: c.id,
              rotulo: c.document ? `${c.legalName} · ${c.document}` : c.legalName,
            }))}
          />
        </>
      ) : (
        <p className="rounded-lg border border-border bg-surface p-4 text-sm text-text-muted">
          Você não tem permissão para configurar terminais.
        </p>
      )}
    </div>
  );
}
