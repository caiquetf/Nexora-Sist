"use client";

import Link from "next/link";
import { useActionState, useState } from "react";
import { Aviso, Badge, Button, Field, Tabela, type Coluna } from "../../../ui";
import { ESTADO_INICIAL, type EstadoDeFormulario } from "../../../lib/formulario";
import {
  cancelarCobranca,
  criarCobranca,
  desfazerPagamento,
  pagarCobranca,
  salvarCliente,
  salvarInstalacao,
  salvarPlano,
} from "./acoes";
import {
  EDICAO,
  FORMA,
  MODELO,
  SITUACAO_DA_COBRANCA,
  data,
  reais,
  type ClienteDetalhe,
  type Cobranca,
  type Instalacao,
  type Modulo,
  type Plano,
} from "./tipos";

const SELECT = "min-h-11 w-full rounded-md border border-border-control bg-surface px-3";
const AREA = "w-full rounded-md border border-border-control bg-surface p-3";

function hoje(): string {
  return new Date().toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" });
}

/**
 * Um bloco que abre e fecha: o formulario de cadastro nao ocupa a tela toda.
 *
 * O aberto/fechado e ESTADO do bloco, e nao propriedade vinda do servidor: o
 * "Novo plano" nasce aberto quando nao ha plano nenhum, e a pagina recarregada
 * depois de cadastrar o primeiro mandaria `aberto=false` - o bloco fecharia por
 * cima da mensagem "Plano cadastrado", e a pessoa acharia que nada aconteceu.
 */
export function Recolhivel({
  titulo,
  aberto = false,
  children,
}: {
  readonly titulo: string;
  readonly aberto?: boolean;
  readonly children: React.ReactNode;
}) {
  const [aberta, setAberta] = useState(aberto);
  return (
    <details
      open={aberta}
      onToggle={(e) => setAberta(e.currentTarget.open)}
      className="rounded-lg border border-border bg-surface p-4 [&_summary]:cursor-pointer"
    >
      <summary className="text-lg">{titulo}</summary>
      <div className="mt-3">{children}</div>
    </details>
  );
}

// --- cliente ------------------------------------------------------------------

export function FormCliente({ cliente }: { readonly cliente?: ClienteDetalhe }) {
  const [estado, acao, gravando] = useActionState(salvarCliente, ESTADO_INICIAL);
  return (
    <form action={acao} className="flex flex-col gap-3">
      <Aviso estado={estado} />
      {cliente ? <input type="hidden" name="id" value={cliente.id} /> : null}
      <div className="grid gap-3 sm:grid-cols-2">
        <Field
          label="Nome / razão social"
          name="name"
          required
          defaultValue={cliente?.name}
          error={estado.campos?.name}
        />
        <Field
          label="CNPJ ou CPF"
          name="document"
          required
          defaultValue={cliente?.document}
          hint="Vai escrito dentro da licença."
          error={estado.campos?.document}
        />
        <Field
          label="Telefone / WhatsApp"
          name="phone"
          defaultValue={cliente?.phone ?? ""}
          error={estado.campos?.phone}
        />
        <Field
          label="E-mail"
          name="email"
          type="email"
          defaultValue={cliente?.email ?? ""}
          error={estado.campos?.email}
        />
      </div>
      <Field label="Observações" error={estado.campos?.notes}>
        {(c) => (
          <textarea
            {...c}
            name="notes"
            rows={2}
            defaultValue={cliente?.notes ?? ""}
            className={AREA}
          />
        )}
      </Field>
      {cliente ? (
        <label className="flex min-h-11 items-center gap-2">
          <input type="checkbox" name="isActive" defaultChecked={cliente.isActive} />
          <span>Cliente ativo</span>
        </label>
      ) : null}
      <div>
        <Button type="submit" busy={gravando}>
          {cliente ? "Salvar" : "Cadastrar cliente"}
        </Button>
      </div>
    </form>
  );
}

// --- instalacao ---------------------------------------------------------------

/**
 * O plano ATUAL entra na lista mesmo desativado: um `<select>` cujo valor nao
 * casa com nenhuma opcao aparece vazio e trava o envio (CLAUDE.md, defeito 3).
 */
function opcoesDePlano(planos: readonly Plano[], atual: string | null): readonly Plano[] {
  return planos.filter((p) => p.isActive || p.id === atual);
}

export function FormInstalacao({
  clientId,
  planos,
  instalacao,
}: {
  readonly clientId: string;
  readonly planos: readonly Plano[];
  readonly instalacao?: Instalacao & { readonly notes?: string | null };
}) {
  const [estado, acao, gravando] = useActionState(salvarInstalacao, ESTADO_INICIAL);
  return (
    <form action={acao} className="flex flex-col gap-3">
      <Aviso estado={estado} />
      {instalacao ? (
        <input type="hidden" name="id" value={instalacao.id} />
      ) : (
        <input type="hidden" name="clientId" value={clientId} />
      )}
      <div className="grid gap-3 sm:grid-cols-3">
        {instalacao ? null : (
          <Field
            label="Código da instalação"
            name="code"
            required
            mono
            placeholder="NXR-XXXX-XXXX-XXXX"
            hint="O cliente copia na tela Licença do NEXORA dele."
            error={estado.campos?.code}
          />
        )}
        <Field
          label="Apelido"
          name="label"
          placeholder="Notebook do caixa"
          defaultValue={instalacao?.label ?? ""}
          error={estado.campos?.label}
        />
        <Field label="Plano" error={estado.campos?.planId}>
          {(c) => (
            <select {...c} name="planId" defaultValue={instalacao?.planId ?? ""} className={SELECT}>
              <option value="">Ainda não definido</option>
              {opcoesDePlano(planos, instalacao?.planId ?? null).map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} — {reais(p.price)}
                  {p.isActive ? "" : " (desativado)"}
                </option>
              ))}
            </select>
          )}
        </Field>
      </div>
      {instalacao ? (
        <>
          <Field label="Observações" error={estado.campos?.notes}>
            {(c) => (
              <textarea
                {...c}
                name="notes"
                rows={2}
                defaultValue={instalacao.notes ?? ""}
                className={AREA}
              />
            )}
          </Field>
          <label className="flex min-h-11 items-center gap-2">
            <input type="checkbox" name="isActive" defaultChecked={instalacao.isActive} />
            <span>Instalação ativa (desative quando o computador for trocado)</span>
          </label>
        </>
      ) : null}
      <div>
        <Button type="submit" busy={gravando}>
          {instalacao ? "Salvar" : "Cadastrar instalação"}
        </Button>
      </div>
    </form>
  );
}

// --- plano --------------------------------------------------------------------

export function FormPlano({
  plano,
  modulos,
}: {
  readonly plano?: Plano;
  readonly modulos: readonly Modulo[];
}) {
  const [estado, acao, gravando] = useActionState(salvarPlano, ESTADO_INICIAL);
  const [modelo, setModelo] = useState(plano?.billingModel ?? "subscription");
  const marcados = new Set(plano?.modules ?? modulos.map((m) => m.id));
  return (
    <form action={acao} className="flex flex-col gap-3">
      <Aviso estado={estado} />
      {plano ? <input type="hidden" name="id" value={plano.id} /> : null}
      <div className="grid gap-3 sm:grid-cols-3">
        <Field
          label="Nome do plano"
          name="name"
          required
          placeholder="Loja completa mensal"
          defaultValue={plano?.name}
          error={estado.campos?.name}
        />
        <Field label="Tipo" error={estado.campos?.billingModel}>
          {(c) => (
            <select
              {...c}
              name="billingModel"
              value={modelo}
              onChange={(e) => setModelo(e.target.value as typeof modelo)}
              className={SELECT}
            >
              <option value="subscription">Assinatura (paga por período)</option>
              <option value="perpetual">Perpétua (paga uma vez)</option>
            </select>
          )}
        </Field>
        <Field
          label="Edição"
          error={estado.campos?.edition}
          hint={modelo === "perpetual" ? "Perpétua: só Business ou Enterprise." : undefined}
        >
          {(c) => (
            <select
              {...c}
              name="edition"
              defaultValue={plano?.edition ?? "professional"}
              className={SELECT}
            >
              {Object.entries(EDICAO).map(([id, rotulo]) => (
                <option key={id} value={id}>
                  {rotulo}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field
          label="Preço (R$)"
          name="price"
          inputMode="decimal"
          defaultValue={plano ? String(Number(plano.price)) : ""}
          placeholder="99,90"
          error={estado.campos?.price}
        />
        <Field
          label={modelo === "perpetual" ? "Meses de manutenção" : "Meses por pagamento"}
          name="termMonths"
          inputMode="numeric"
          required
          defaultValue={String(plano?.termMonths ?? (modelo === "perpetual" ? 12 : 1))}
          hint={modelo === "perpetual" ? "Atualizações e suporte." : "1 = mensal, 12 = anual."}
          error={estado.campos?.termMonths}
        />
        {modelo === "subscription" ? (
          <Field
            label="Carência (dias)"
            name="graceDays"
            inputMode="numeric"
            defaultValue={String(plano?.graceDays ?? 15)}
            hint="Depois de vencer, quantos dias o sistema segue normal."
            error={estado.campos?.graceDays}
          />
        ) : (
          <input type="hidden" name="graceDays" value={String(plano?.graceDays ?? 15)} />
        )}
        <Field
          label="Usuários"
          name="maxUsers"
          inputMode="numeric"
          defaultValue={plano?.maxUsers?.toString() ?? ""}
          hint="Vazio = ilimitado"
          error={estado.campos?.maxUsers}
        />
        <Field
          label="Filiais"
          name="maxBranches"
          inputMode="numeric"
          defaultValue={plano?.maxBranches?.toString() ?? ""}
          hint="Vazio = ilimitado"
          error={estado.campos?.maxBranches}
        />
        <Field
          label="Empresas"
          name="maxCompanies"
          inputMode="numeric"
          defaultValue={plano?.maxCompanies?.toString() ?? ""}
          hint="Vazio = ilimitado"
          error={estado.campos?.maxCompanies}
        />
      </div>
      <fieldset className="flex flex-col gap-1">
        <legend className="mb-1 text-sm text-text-muted">Módulos liberados</legend>
        <div className="flex flex-wrap gap-x-4">
          {modulos.map((m) => (
            <label key={m.id} className="flex min-h-11 items-center gap-2">
              <input
                type="checkbox"
                name="modules"
                value={m.id}
                defaultChecked={marcados.has(m.id)}
              />
              <span>{m.name}</span>
            </label>
          ))}
        </div>
        {estado.campos?.modules ? (
          <p className="text-sm text-danger">{estado.campos.modules}</p>
        ) : null}
      </fieldset>
      {plano ? (
        <label className="flex min-h-11 items-center gap-2">
          <input type="checkbox" name="isActive" defaultChecked={plano.isActive} />
          <span>Disponível para venda (desativado, continua valendo para quem já tem)</span>
        </label>
      ) : null}
      <div>
        <Button type="submit" busy={gravando}>
          {plano ? "Salvar plano" : "Cadastrar plano"}
        </Button>
      </div>
    </form>
  );
}

// --- cobranca -----------------------------------------------------------------

export function FormCobranca({
  clientId,
  instalacoes,
  sugestao,
}: {
  readonly clientId: string;
  readonly instalacoes: readonly Instalacao[];
  readonly sugestao?: {
    readonly installationId: string;
    readonly descricao: string;
    readonly valor: string;
  };
}) {
  const [estado, acao, gravando] = useActionState(criarCobranca, ESTADO_INICIAL);
  return (
    <form action={acao} className="flex flex-col gap-3">
      <Aviso estado={estado} />
      <input type="hidden" name="clientId" value={clientId} />
      <div className="grid gap-3 sm:grid-cols-2">
        <Field
          label="Descrição"
          name="description"
          required
          defaultValue={sugestao?.descricao ?? ""}
          placeholder="Mensalidade de março"
          error={estado.campos?.description}
        />
        <Field label="Instalação" error={estado.campos?.installationId}>
          {(c) => (
            <select
              {...c}
              name="installationId"
              defaultValue={sugestao?.installationId ?? ""}
              className={SELECT}
            >
              <option value="">Nenhuma em especial</option>
              {instalacoes.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.code}
                  {i.label ? ` — ${i.label}` : ""}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field
          label="Valor (R$)"
          name="amount"
          inputMode="decimal"
          required
          defaultValue={sugestao ? String(Number(sugestao.valor)) : ""}
          error={estado.campos?.amount}
        />
        <Field
          label="Vencimento"
          name="dueDate"
          type="date"
          required
          defaultValue={hoje()}
          error={estado.campos?.dueDate}
        />
      </div>
      <div>
        <Button type="submit" busy={gravando}>
          Lançar cobrança
        </Button>
      </div>
    </form>
  );
}

type Acao = (anterior: EstadoDeFormulario, dados: FormData) => Promise<EstadoDeFormulario>;

function MiniForm({
  acao,
  id,
  children,
  botao,
  variante = "secondary",
}: {
  readonly acao: Acao;
  readonly id: string;
  readonly children?: React.ReactNode;
  readonly botao: string;
  readonly variante?: "secondary" | "danger" | "primary";
}) {
  const [estado, executar, gravando] = useActionState(acao, ESTADO_INICIAL);
  return (
    <form action={executar} className="flex flex-wrap items-end gap-2">
      <input type="hidden" name="id" value={id} />
      {children}
      <Button type="submit" size="sm" variant={variante} busy={gravando}>
        {botao}
      </Button>
      {estado.mensagem && !estado.ok ? (
        <span role="alert" className="text-sm text-danger">
          {estado.mensagem}
        </span>
      ) : null}
    </form>
  );
}

/** As acoes de uma cobranca, na propria linha. */
function AcoesDaCobranca({ c }: { readonly c: Cobranca }) {
  const [aberto, setAberto] = useState<"pagar" | "cancelar" | null>(null);
  if (c.status === "canceled") {
    return <span className="text-sm text-text-muted">{c.cancelReason}</span>;
  }
  if (c.status === "paid") {
    return (
      <div className="flex flex-col gap-1 text-sm">
        <span>
          {reais(c.paidAmount)} em {data(c.paidOn)} · {FORMA[c.paymentMethod ?? ""] ?? ""}
        </span>
        <MiniForm acao={desfazerPagamento} id={c.id} botao="Desfazer pagamento" />
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-2">
      <div className="flex gap-2">
        <Button size="sm" onClick={() => setAberto(aberto === "pagar" ? null : "pagar")}>
          Recebi
        </Button>
        <Button
          size="sm"
          variant="ghost"
          onClick={() => setAberto(aberto === "cancelar" ? null : "cancelar")}
        >
          Cancelar
        </Button>
      </div>
      {aberto === "pagar" ? (
        <MiniForm acao={pagarCobranca} id={c.id} botao="Confirmar pagamento" variante="primary">
          <input
            type="date"
            name="paidOn"
            required
            defaultValue={hoje()}
            aria-label="Data do pagamento"
            className="min-h-11 rounded-md border border-border-control bg-surface px-2"
          />
          <input
            name="paidAmount"
            required
            inputMode="decimal"
            defaultValue={String(Number(c.amount))}
            aria-label="Valor recebido"
            className="min-h-11 w-28 rounded-md border border-border-control bg-surface px-2"
          />
          <select
            name="paymentMethod"
            defaultValue="pix"
            aria-label="Forma de pagamento"
            className="min-h-11 rounded-md border border-border-control bg-surface px-2"
          >
            {Object.entries(FORMA).map(([id, rotulo]) => (
              <option key={id} value={id}>
                {rotulo}
              </option>
            ))}
          </select>
        </MiniForm>
      ) : null}
      {aberto === "cancelar" ? (
        <MiniForm
          acao={cancelarCobranca}
          id={c.id}
          botao="Confirmar cancelamento"
          variante="danger"
        >
          <input
            name="reason"
            required
            placeholder="Motivo"
            aria-label="Motivo do cancelamento"
            className="min-h-11 rounded-md border border-border-control bg-surface px-2"
          />
        </MiniForm>
      ) : null}
    </div>
  );
}

export function TabelaDeCobrancas({
  cobrancas,
  titulo = "Cobranças",
  mostrarCliente = true,
  podeMexer,
  vazio = "Nenhuma cobrança.",
}: {
  readonly cobrancas: readonly Cobranca[];
  readonly titulo?: string;
  readonly mostrarCliente?: boolean;
  readonly podeMexer: boolean;
  readonly vazio?: string;
}) {
  const colunas: Coluna<Cobranca>[] = [
    ...(mostrarCliente
      ? [
          {
            key: "cliente",
            header: "Cliente",
            celula: (c: Cobranca) => (
              <Link
                href={`/central/clientes/${c.clientId}`}
                className="font-medium hover:underline"
              >
                {c.clientName}
              </Link>
            ),
          },
        ]
      : []),
    {
      key: "descricao",
      header: "Descrição",
      celula: (c) => (
        <span>
          {c.description}
          {c.installationCode ? (
            <span className="block font-mono text-xs text-text-muted">{c.installationCode}</span>
          ) : null}
        </span>
      ),
    },
    { key: "vencimento", header: "Vencimento", celula: (c) => data(c.dueDate) },
    { key: "valor", header: "Valor", numerico: true, celula: (c) => reais(c.amount) },
    {
      key: "situacao",
      header: "Situação",
      celula: (c) => (
        <Badge tone={SITUACAO_DA_COBRANCA[c.status].tom}>
          {SITUACAO_DA_COBRANCA[c.status].rotulo}
        </Badge>
      ),
    },
    ...(podeMexer
      ? [{ key: "acoes", header: "", celula: (c: Cobranca) => <AcoesDaCobranca c={c} /> }]
      : []),
  ];
  return (
    <Tabela
      titulo={titulo}
      colunas={colunas}
      linhas={cobrancas}
      chave={(c) => c.id}
      vazio={vazio}
    />
  );
}

export { MODELO };
