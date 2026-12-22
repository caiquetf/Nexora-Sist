import type { Metadata } from "next";
import Link from "next/link";
import { chamarApi } from "../../../../../lib/acoes";
import { exigirSessao, pode } from "../../../../../lib/sessao-servidor";
import { SemAcesso } from "../../../../../shell/sem-acesso";
import { Badge } from "../../../../../ui";
import {
  FormCliente,
  FormCobranca,
  FormInstalacao,
  Recolhivel,
  TabelaDeCobrancas,
} from "../../formularios";
import { SITUACAO, mensagemDeRecusa, validade, type ClienteDetalhe, type Plano } from "../../tipos";

export const metadata: Metadata = { title: "Cliente · Central de Licenças" };

export default async function ClientePage({
  params,
}: {
  readonly params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const [sessao, cliente, planos] = await Promise.all([
    exigirSessao(),
    chamarApi<ClienteDetalhe>(`/central/clients/${encodeURIComponent(id)}`),
    chamarApi<Plano[]>("/central/plans"),
  ]);
  if (!cliente.ok) {
    return (
      <SemAcesso
        titulo="Cliente"
        mensagem={mensagemDeRecusa(cliente.error.code, cliente.error.message)}
        traceId={cliente.error.traceId}
      />
    );
  }
  const c = cliente.data;
  const listaDePlanos = planos.ok ? planos.data : [];
  const podeMexer = pode(sessao, "central.license.manage");

  return (
    <div className="flex flex-col gap-4">
      <header>
        <p className="text-sm">
          <Link href="/central/clientes" className="text-text-muted hover:underline">
            Clientes
          </Link>
        </p>
        <h1 className="text-2xl">
          {c.name} {c.isActive ? null : <Badge tone="neutral">inativo</Badge>}
        </h1>
        <p className="text-sm text-text-muted">
          {c.document}
          {c.phone ? ` · ${c.phone}` : ""}
          {c.email ? ` · ${c.email}` : ""}
        </p>
      </header>

      <section className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-4">
        <h2 className="text-lg">Computadores</h2>
        {c.installations.length === 0 ? (
          <p className="text-sm text-text-muted">
            Nenhum computador ainda. Peça ao cliente o código da tela Licença do NEXORA dele.
          </p>
        ) : (
          <ul className="flex flex-col divide-y divide-border">
            {c.installations.map((m) => (
              <li key={m.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span>
                  <Link
                    href={`/central/instalacoes/${m.id}`}
                    className="font-mono font-medium hover:underline"
                  >
                    {m.code}
                  </Link>
                  {m.label ? <span className="text-sm"> · {m.label}</span> : null}
                  <span className="block text-sm text-text-muted">
                    {m.planName ? `Plano ${m.planName} · ` : "Sem plano · "}
                    {validade(m.lastLicense)}
                  </span>
                </span>
                <Badge tone={SITUACAO[m.situation].tom}>{SITUACAO[m.situation].rotulo}</Badge>
              </li>
            ))}
          </ul>
        )}
        {podeMexer ? (
          <Recolhivel titulo="Cadastrar computador" aberto={c.installations.length === 0}>
            <FormInstalacao clientId={c.id} planos={listaDePlanos} />
          </Recolhivel>
        ) : null}
      </section>

      <TabelaDeCobrancas
        cobrancas={c.charges}
        mostrarCliente={false}
        podeMexer={podeMexer}
        vazio="Nenhuma cobrança para este cliente."
      />
      {podeMexer ? (
        <Recolhivel titulo="Nova cobrança">
          <FormCobranca clientId={c.id} instalacoes={c.installations} />
        </Recolhivel>
      ) : null}

      {podeMexer ? (
        <Recolhivel titulo="Dados do cliente">
          <FormCliente cliente={c} />
        </Recolhivel>
      ) : null}
    </div>
  );
}
