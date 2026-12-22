import type { Metadata } from "next";
import { chamarApi } from "../../../../lib/acoes";
import { exigirSessao, pode } from "../../../../lib/sessao-servidor";
import { SemAcesso } from "../../../../shell/sem-acesso";
import { Badge } from "../../../../ui";
import { FormPlano, Recolhivel } from "../formularios";
import {
  EDICAO,
  MODELO,
  limite,
  mensagemDeRecusa,
  prazo,
  reais,
  type Modulo,
  type Plano,
} from "../tipos";

export const metadata: Metadata = { title: "Planos · Central de Licenças" };

/**
 * As opcoes de venda. Mudar um plano NAO muda licenca ja emitida - ela esta
 * assinada. Vale para a proxima emissao de quem tem esse plano.
 */
export default async function PlanosPage() {
  const [sessao, planos, modulos] = await Promise.all([
    exigirSessao(),
    chamarApi<Plano[]>("/central/plans"),
    chamarApi<Modulo[]>("/central/modules"),
  ]);
  if (!planos.ok) {
    return (
      <SemAcesso
        titulo="Planos"
        mensagem={mensagemDeRecusa(planos.error.code, planos.error.message)}
        traceId={planos.error.traceId}
      />
    );
  }
  const listaDeModulos = modulos.ok ? modulos.data : [];
  const nomes = new Map(listaDeModulos.map((m) => [m.id, m.name]));
  const podeMexer = pode(sessao, "central.license.manage");

  return (
    <div className="flex flex-col gap-4">
      <header>
        <h1 className="text-2xl">Planos</h1>
        <p className="text-sm text-text-muted">
          O que você vende: módulos, limites, prazo e preço. Mudar um plano não altera licença já
          emitida; vale a partir da próxima emissão.
        </p>
      </header>

      {podeMexer ? (
        <Recolhivel titulo="Novo plano" aberto={planos.data.length === 0}>
          <FormPlano modulos={listaDeModulos} />
        </Recolhivel>
      ) : null}

      {planos.data.length === 0 ? (
        <p className="text-sm text-text-muted">Nenhum plano cadastrado ainda.</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {planos.data.map((p) => (
            <li key={p.id} className="rounded-lg border border-border bg-surface p-4">
              <p className="flex flex-wrap items-center gap-2">
                <span className="text-lg">{p.name}</span>
                <Badge tone={p.billingModel === "perpetual" ? "info" : "neutral"}>
                  {MODELO[p.billingModel]}
                </Badge>
                {p.isActive ? null : <Badge tone="neutral">fora de venda</Badge>}
              </p>
              <p className="text-sm">
                {reais(p.price)} · {prazo(p)} · {EDICAO[p.edition] ?? p.edition}
              </p>
              <p className="text-sm text-text-muted">
                {p.modules.map((m) => nomes.get(m) ?? m).join(", ")}
              </p>
              <p className="text-sm text-text-muted">
                {limite(p.maxUsers)} usuários · {limite(p.maxBranches)} filiais ·{" "}
                {limite(p.maxCompanies)} empresas ·{" "}
                {p.installationCount === 1 ? "1 computador" : `${p.installationCount} computadores`}
              </p>
              {podeMexer ? (
                <div className="mt-2">
                  <Recolhivel titulo="Editar">
                    <FormPlano plano={p} modulos={listaDeModulos} />
                  </Recolhivel>
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
