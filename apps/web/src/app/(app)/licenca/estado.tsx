"use client";

import { useActionState } from "react";
import { Aviso, Badge, BotaoCopiar, Button, Field, type BadgeTone } from "../../../ui";
import { ESTADO_INICIAL, type EstadoDeFormulario } from "../../../lib/formulario";

/** O que a API devolve em `GET /license`. */
export interface EstadoDaLicenca {
  readonly installationCode: string;
  readonly license: {
    readonly license_id: string;
    readonly billing_model: "subscription" | "perpetual";
    readonly customer: { readonly name: string; readonly document: string };
    readonly edition: string;
    readonly modules: readonly string[];
    readonly engine: string;
    readonly issued_at: string;
    readonly valid_until?: string;
    readonly grace_days?: number;
    readonly perpetual_since?: string;
    readonly maintenance_until?: string;
  } | null;
  readonly capabilities: {
    readonly state: string;
    readonly canWrite: boolean;
    readonly canConfigure: boolean;
    readonly advancedReports: boolean;
    readonly canUpdate: boolean;
    readonly licensedModules: readonly string[];
    readonly limits: {
      readonly users: number | null;
      readonly companies: number | null;
      readonly branches: number | null;
    };
    readonly warning: {
      readonly kind: string;
      readonly daysRemaining: number | null;
      readonly message: string;
      readonly operationAffected: boolean;
    } | null;
  };
}

const ROTULO_DE_ESTADO: Readonly<Record<string, string>> = {
  no_license: "Sem licença",
  incompatible: "Incompatível com esta versão",
  active: "Ativa",
  grace: "Vencida, em carência",
  restricted: "Vencida, restrita",
  read_only: "Somente leitura",
};

const TOM_DE_ESTADO: Readonly<Record<string, BadgeTone>> = {
  no_license: "danger",
  incompatible: "danger",
  active: "success",
  grace: "warning",
  restricted: "warning",
  read_only: "danger",
};

/**
 * Estado da licenca desta instalacao.
 *
 * Duas coisas que esta tela nao pode fazer, e que sao o motivo de ela existir
 * com este desenho:
 *
 * 1. **Nao pode assustar quem esta em dia.** Licenca perpetua com manutencao
 *    vencida congela atualizacao e encerra suporte, e nao altera NADA na
 *    operacao. O aviso diz isso com todas as letras, porque induzir renovacao
 *    por medo e o oposto do que o produto promete.
 * 2. **Nao pode esconder a saida.** Aplicar licenca funciona em qualquer
 *    estado, inclusive somente leitura - senao renovar exigiria acesso ao
 *    servidor, e uma pendencia comercial viraria chamado tecnico.
 */
export function EstadoDaInstalacao({
  estado,
  acao,
}: {
  readonly estado: EstadoDaLicenca;
  readonly acao: (anterior: EstadoDeFormulario, dados: FormData) => Promise<EstadoDeFormulario>;
}) {
  const [resposta, enviar, enviando] = useActionState(acao, ESTADO_INICIAL);
  const { capabilities: cap, license } = estado;

  return (
    <div className="flex flex-col gap-6">
      <section className="rounded-lg border border-border bg-surface p-4">
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="text-xl">Situação</h2>
          <Badge tone={TOM_DE_ESTADO[cap.state] ?? "neutral"}>
            {ROTULO_DE_ESTADO[cap.state] ?? cap.state}
          </Badge>
        </div>

        {cap.warning ? (
          <div
            className={`mt-3 rounded-md border p-3 text-sm ${
              cap.warning.operationAffected ? "border-warning" : "border-border"
            }`}
          >
            <p>{cap.warning.message}</p>
            {/* Sem esta frase, "manutencao vencida" numa perpetua e lido como
                "o sistema vai parar" - e nao vai. */}
            <p className="mt-1 text-text-muted">
              {cap.warning.operationAffected
                ? "A operação diária é afetada."
                : "A operação diária NÃO é afetada por isto."}
            </p>
          </div>
        ) : null}

        <dl className="mt-4 grid gap-3 sm:grid-cols-2">
          <div>
            <Item rotulo="Código desta instalação" valor={estado.installationCode} mono />
            {/* E o que se manda a quem vende o sistema para receber a licenca:
                copiar evita o O trocado por 0 que faria a licenca ser recusada. */}
            <div className="mt-1">
              <BotaoCopiar texto={estado.installationCode} rotulo="Copiar código" />
            </div>
          </div>
          <Item rotulo="Escrita" valor={cap.canWrite ? "Liberada" : "Bloqueada"} />
          <Item rotulo="Configuração" valor={cap.canConfigure ? "Liberada" : "Bloqueada"} />
          <Item rotulo="Atualização" valor={cap.canUpdate ? "Com direito" : "Sem direito"} />
        </dl>

        {/* A regra que nenhum estado de licenca altera. Escrita aqui porque e a
            pergunta que o cliente faz quando ve "somente leitura". */}
        <p className="mt-4 text-sm text-text-muted">
          Em qualquer estado, ler, exportar e fazer backup dos seus dados continua funcionando.
        </p>
      </section>

      {license ? (
        <section className="rounded-lg border border-border bg-surface p-4">
          <h2 className="text-xl">Licença</h2>
          <dl className="mt-4 grid gap-3 sm:grid-cols-2">
            <Item rotulo="Cliente" valor={license.customer.name} />
            <Item rotulo="Identificador" valor={license.license_id} mono />
            <Item rotulo="Edição" valor={license.edition} />
            <Item
              rotulo="Modelo"
              valor={license.billing_model === "perpetual" ? "Perpétua" : "Assinatura"}
            />
            {license.billing_model === "subscription" ? (
              <Item rotulo="Uso até" valor={data(license.valid_until)} />
            ) : (
              <>
                <Item rotulo="Direito permanente desde" valor={data(license.perpetual_since)} />
                <Item rotulo="Manutenção até" valor={data(license.maintenance_until)} />
              </>
            )}
            <Item rotulo="Versões do sistema" valor={license.engine} mono />
            <Item rotulo="Usuários" valor={teto(cap.limits.users)} />
            <Item rotulo="Empresas" valor={teto(cap.limits.companies)} />
            <Item rotulo="Filiais por empresa" valor={teto(cap.limits.branches)} />
          </dl>

          <div className="mt-4">
            <p className="text-sm text-text-muted">Módulos contratados</p>
            <div className="mt-1 flex flex-wrap gap-2">
              {cap.licensedModules.length === 0 ? (
                <span className="text-sm">Nenhum</span>
              ) : (
                cap.licensedModules.map((m) => (
                  <Badge key={m} tone="neutral">
                    {m}
                  </Badge>
                ))
              )}
            </div>
          </div>
        </section>
      ) : null}

      <section className="rounded-lg border border-border bg-surface p-4">
        <h2 className="text-xl">Aplicar licença</h2>
        <p className="mt-1 text-sm text-text-muted">
          Cole o texto que você recebeu. A verificação acontece neste servidor, sem conexão com a
          internet.
        </p>
        <form action={enviar} className="mt-4 flex flex-col gap-4">
          <Aviso estado={resposta} />
          <Field label="Licença" error={resposta.campos?.license} required>
            {(props) => (
              <textarea
                {...props}
                name="license"
                rows={5}
                spellCheck={false}
                className="w-full rounded-md border border-border-control bg-surface p-3 font-mono text-xs"
              />
            )}
          </Field>
          <div>
            <Button type="submit" busy={enviando}>
              Aplicar
            </Button>
          </div>
        </form>
      </section>
    </div>
  );
}

function Item({
  rotulo,
  valor,
  mono = false,
}: {
  readonly rotulo: string;
  readonly valor: string;
  readonly mono?: boolean;
}) {
  return (
    <div>
      <dt className="text-sm text-text-muted">{rotulo}</dt>
      <dd className={mono ? "font-mono break-all" : undefined}>{valor}</dd>
    </div>
  );
}

/** `null` no teto significa ILIMITADO, e nao zero. */
function teto(valor: number | null): string {
  return valor === null ? "Sem limite" : String(valor);
}

function data(iso: string | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? "—"
    : new Intl.DateTimeFormat("pt-BR", { dateStyle: "long" }).format(d);
}
