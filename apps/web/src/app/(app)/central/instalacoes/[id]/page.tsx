import type { Metadata } from "next";
import Link from "next/link";
import { chamarApi } from "../../../../../lib/acoes";
import { exigirSessao, pode } from "../../../../../lib/sessao-servidor";
import { SemAcesso } from "../../../../../shell/sem-acesso";
import { Badge } from "../../../../../ui";
import { EmitirLicenca, HistoricoDeLicencas } from "../../emitir";
import { FormCobranca, FormInstalacao, Recolhivel, TabelaDeCobrancas } from "../../formularios";
import {
  SITUACAO,
  mensagemDeRecusa,
  validade,
  type InstalacaoDetalhe,
  type Modulo,
  type Plano,
} from "../../tipos";

export const metadata: Metadata = { title: "Computador · Central de Licenças" };

export default async function InstalacaoPage({
  params,
}: {
  readonly params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const [sessao, maquina, planos, modulos] = await Promise.all([
    exigirSessao(),
    chamarApi<InstalacaoDetalhe>(`/central/installations/${encodeURIComponent(id)}`),
    chamarApi<Plano[]>("/central/plans"),
    chamarApi<Modulo[]>("/central/modules"),
  ]);
  if (!maquina.ok) {
    return (
      <SemAcesso
        titulo="Computador"
        mensagem={mensagemDeRecusa(maquina.error.code, maquina.error.message)}
        traceId={maquina.error.traceId}
      />
    );
  }
  const m = maquina.data;
  const listaDePlanos = planos.ok ? planos.data : [];
  const listaDeModulos = modulos.ok ? modulos.data : [];
  const nomes = Object.fromEntries(listaDeModulos.map((x) => [x.id, x.name]));
  const plano = listaDePlanos.find((p) => p.id === m.planId);
  const podeMexer = pode(sessao, "central.license.manage");

  return (
    <div className="flex flex-col gap-4">
      <header>
        <p className="text-sm">
          <Link
            href={`/central/clientes/${m.client.id}`}
            className="text-text-muted hover:underline"
          >
            {m.client.name}
          </Link>
        </p>
        <h1 className="flex flex-wrap items-center gap-2 text-2xl">
          <span className="font-mono">{m.code}</span>
          <Badge tone={SITUACAO[m.situation].tom}>{SITUACAO[m.situation].rotulo}</Badge>
        </h1>
        <p className="text-sm text-text-muted">
          {m.label ? `${m.label} · ` : ""}
          {m.planName ? `Plano ${m.planName}` : "Sem plano"} · {validade(m.lastLicense)}
        </p>
      </header>

      {pode(sessao, "central.license.issue") && m.isActive ? (
        <EmitirLicenca
          installationId={m.id}
          planos={listaDePlanos}
          planoAtual={m.planId}
          modulos={listaDeModulos}
        />
      ) : null}

      <section className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-4">
        <h2 className="text-lg">Licenças emitidas</h2>
        <HistoricoDeLicencas installationId={m.id} licencas={m.licenses} nomes={nomes} />
      </section>

      <TabelaDeCobrancas
        cobrancas={m.charges}
        mostrarCliente={false}
        podeMexer={podeMexer}
        vazio="Nenhuma cobrança deste computador."
      />
      {podeMexer ? (
        <Recolhivel titulo="Nova cobrança">
          <FormCobranca
            clientId={m.client.id}
            instalacoes={[m]}
            {...(plano
              ? {
                  sugestao: {
                    installationId: m.id,
                    descricao: `${plano.name}`,
                    valor: plano.price,
                  },
                }
              : {})}
          />
        </Recolhivel>
      ) : null}

      {podeMexer ? (
        <Recolhivel titulo="Dados do computador">
          <FormInstalacao clientId={m.client.id} planos={listaDePlanos} instalacao={m} />
        </Recolhivel>
      ) : null}
    </div>
  );
}
