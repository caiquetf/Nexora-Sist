"use client";

import { useState } from "react";
import { BotaoCopiar, Button } from "../../../ui";
import { prepararLicenca, registrarLicenca, textoDaLicenca } from "./acoes";
import { assinar, carregarChave, chaveCarregada, esquecerChave } from "./chave";
import {
  EDICAO,
  MODELO,
  data,
  limite,
  mensagemParaOCliente,
  reais,
  validade,
  type Licenca,
  type Modulo,
  type Plano,
} from "./tipos";

const SELECT = "min-h-11 w-full rounded-md border border-border-control bg-surface px-3";

interface Rascunho {
  readonly segment: string;
  readonly payload: Record<string, unknown>;
  readonly planId: string;
}

/**
 * Emitir licenca: escolher o plano, conferir o que vai sair, assinar e copiar.
 *
 * Tres passos visiveis de proposito. Licenca emitida nao se desfaz - ela vai
 * para o cliente, e o livro e append-only -, entao a pessoa ve o conteudo
 * (modulos, validade, limites) ANTES de assinar, e nao depois.
 */
export function EmitirLicenca({
  installationId,
  planos,
  planoAtual,
  modulos,
}: {
  readonly installationId: string;
  readonly planos: readonly Plano[];
  readonly planoAtual: string | null;
  readonly modulos: readonly Modulo[];
}) {
  const [planId, setPlanId] = useState(planoAtual ?? "");
  const [rascunho, setRascunho] = useState<Rascunho | null>(null);
  const [emitida, setEmitida] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [arquivoDaChave, setArquivoDaChave] = useState<string | null>(chaveCarregada());

  const nomes = new Map(modulos.map((m) => [m.id, m.name]));
  const disponiveis = planos.filter((p) => p.isActive || p.id === planoAtual);

  async function preparar() {
    setErro(null);
    setEmitida(null);
    setOcupado(true);
    const r = await prepararLicenca(installationId, planId || null);
    setOcupado(false);
    if (!r.ok) return setErro(r.mensagem);
    setRascunho(r.dados);
  }

  async function escolherChave(arquivo: File | undefined) {
    if (!arquivo) return;
    setErro(null);
    try {
      await carregarChave(arquivo);
      setArquivoDaChave(chaveCarregada());
    } catch (e) {
      setErro(e instanceof Error ? e.message : String(e));
    }
  }

  async function assinarEGravar() {
    if (!rascunho) return;
    setErro(null);
    setOcupado(true);
    try {
      const envelope = await assinar(rascunho.segment);
      const r = await registrarLicenca(installationId, envelope, rascunho.planId);
      if (!r.ok) return setErro(r.mensagem);
      setEmitida(r.dados.envelope);
      setRascunho(null);
    } catch (e) {
      setErro(e instanceof Error ? e.message : String(e));
    } finally {
      setOcupado(false);
    }
  }

  const p = rascunho?.payload as
    | {
        edition: string;
        billing_model: string;
        modules: string[];
        limits: { users: number | null; branches: number | null; companies: number | null };
        valid_until?: string;
        grace_days?: number;
        perpetual_since?: string;
        maintenance_until?: string;
        customer: { name: string; document: string };
      }
    | undefined;

  return (
    <section className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-4">
      <h2 className="text-lg">Emitir licença</h2>

      {erro ? (
        <p role="alert" className="rounded-md border border-danger p-3 text-sm text-danger">
          {erro}
        </p>
      ) : null}

      {emitida ? (
        <div className="flex flex-col gap-3">
          <p className="rounded-md border border-success p-3 text-sm">
            Licença emitida e registrada. Mande o texto abaixo para o cliente: ele cola na tela
            Licença do NEXORA dele e clica em Aplicar.
          </p>
          <textarea
            readOnly
            value={emitida}
            rows={4}
            aria-label="Texto da licença"
            className="w-full rounded-md border border-border-control bg-surface p-3 font-mono text-xs"
            onFocus={(e) => e.currentTarget.select()}
          />
          <div className="flex flex-wrap gap-3">
            <BotaoCopiar
              texto={mensagemParaOCliente(emitida)}
              rotulo="Copiar mensagem para o WhatsApp"
              variant="primary"
            />
            <BotaoCopiar texto={emitida} rotulo="Copiar só a licença" />
          </div>
        </div>
      ) : null}

      {!rascunho ? (
        <div className="flex flex-wrap items-end gap-3">
          <label className="flex min-w-64 flex-col gap-1">
            <span className="text-sm text-text-muted">Plano</span>
            <select value={planId} onChange={(e) => setPlanId(e.target.value)} className={SELECT}>
              <option value="">Escolha o plano</option>
              {disponiveis.map((pl) => (
                <option key={pl.id} value={pl.id}>
                  {pl.name} — {MODELO[pl.billingModel]} — {reais(pl.price)}
                </option>
              ))}
            </select>
          </label>
          <Button onClick={preparar} busy={ocupado} disabled={!planId}>
            Preparar licença
          </Button>
        </div>
      ) : null}

      {rascunho && p ? (
        <div className="flex flex-col gap-3">
          <p className="text-sm text-text-muted">
            Confira antes de assinar. Depois de emitida, não se desfaz.
          </p>
          <dl className="grid gap-2 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-text-muted">Cliente</dt>
              <dd>
                {p.customer.name} ({p.customer.document})
              </dd>
            </div>
            <div>
              <dt className="text-text-muted">Edição</dt>
              <dd>
                {EDICAO[p.edition] ?? p.edition} · {MODELO[p.billing_model]}
              </dd>
            </div>
            <div>
              <dt className="text-text-muted">Vale até</dt>
              <dd>
                {p.billing_model === "perpetual"
                  ? `Para sempre (manutenção até ${data(p.maintenance_until ?? null)})`
                  : `${data(p.valid_until ?? null)}, com ${p.grace_days} dias de carência`}
              </dd>
            </div>
            <div>
              <dt className="text-text-muted">Limites</dt>
              <dd>
                {limite(p.limits.users)} usuários · {limite(p.limits.branches)} filiais ·{" "}
                {limite(p.limits.companies)} empresas
              </dd>
            </div>
            <div className="sm:col-span-2">
              <dt className="text-text-muted">Módulos</dt>
              <dd>{p.modules.map((m) => nomes.get(m) ?? m).join(", ")}</dd>
            </div>
          </dl>

          <div className="rounded-md border border-border p-3 text-sm">
            {arquivoDaChave ? (
              <p className="flex flex-wrap items-center gap-3">
                <span>
                  Chave carregada: <span className="font-mono">{arquivoDaChave}</span>
                </span>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    esquecerChave();
                    setArquivoDaChave(null);
                  }}
                >
                  Esquecer a chave
                </Button>
              </p>
            ) : (
              <label className="flex flex-col gap-2">
                <span>
                  Escolha o arquivo da chave de licença (
                  <span className="font-mono">chave-privada-NAO-COMPARTILHE.pem</span>, na pasta
                  Nexora-Licenca). Ele é lido só aqui, nesta janela: não é enviado para lugar
                  nenhum, e é esquecido quando a janela fecha.
                </span>
                <input
                  type="file"
                  accept=".pem"
                  onChange={(e) => escolherChave(e.target.files?.[0])}
                  aria-label="Arquivo da chave de licença"
                />
              </label>
            )}
          </div>

          <div className="flex flex-wrap gap-3">
            <Button onClick={assinarEGravar} busy={ocupado} disabled={!arquivoDaChave}>
              Assinar e emitir
            </Button>
            <Button variant="ghost" onClick={() => setRascunho(null)}>
              Voltar
            </Button>
          </div>
        </div>
      ) : null}
    </section>
  );
}

/** O historico da maquina, com o texto de cada licenca para reenviar. */
export function HistoricoDeLicencas({
  installationId,
  licencas,
  nomes,
}: {
  readonly installationId: string;
  readonly licencas: readonly Licenca[];
  readonly nomes: Readonly<Record<string, string>>;
}) {
  const [textos, setTextos] = useState<Record<string, string>>({});
  const [erro, setErro] = useState<string | null>(null);

  async function mostrar(id: string) {
    const r = await textoDaLicenca(installationId, id);
    if (!r.ok) return setErro(r.mensagem);
    setTextos((t) => ({ ...t, [id]: r.dados }));
  }

  if (licencas.length === 0) {
    return <p className="text-sm text-text-muted">Nenhuma licença emitida para este computador.</p>;
  }
  return (
    <ol className="flex flex-col gap-3">
      {erro ? (
        <li role="alert" className="text-sm text-danger">
          {erro}
        </li>
      ) : null}
      {licencas.map((l, i) => (
        <li key={l.id} className="rounded-md border border-border p-3 text-sm">
          <p className="flex flex-wrap items-center gap-2">
            <span className="font-medium">{validade(l)}</span>
            {i === 0 ? <span className="text-success">(a mais recente)</span> : null}
          </p>
          <p className="text-text-muted">
            Emitida em {data(l.issuedAt)} · {EDICAO[l.edition] ?? l.edition}
            {l.planName ? ` · plano ${l.planName}` : ""} · {l.licenseId}
          </p>
          <p className="text-text-muted">{l.modules.map((m) => nomes[m] ?? m).join(", ")}</p>
          {textos[l.id] ? (
            <div className="mt-2 flex flex-wrap gap-3">
              <BotaoCopiar
                texto={mensagemParaOCliente(textos[l.id]!)}
                rotulo="Copiar mensagem para o WhatsApp"
              />
              <BotaoCopiar texto={textos[l.id]!} rotulo="Copiar só a licença" />
            </div>
          ) : (
            <Button size="sm" variant="ghost" onClick={() => mostrar(l.id)}>
              Reenviar ao cliente
            </Button>
          )}
        </li>
      ))}
    </ol>
  );
}
