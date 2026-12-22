import Link from "next/link";
import type { Metadata } from "next";
import type { CompanySummary } from "@nexora/contracts";
import { chamarApi } from "../../../lib/acoes";
import { exigirSessao, pode } from "../../../lib/sessao-servidor";
import { SemAcesso } from "../../../shell/sem-acesso";
import { Badge } from "../../../ui";
import {
  abrirCaixa,
  consultarConta,
  consultarProduto,
  devolverParaCredito,
  fecharCaixa,
  fecharCupom,
  guardarEmEspera,
  listarEmEspera,
  listarOrcamentos,
  movimentarCaixa,
  prepararCaixa,
  puxarOrcamento,
  receberCrediario,
  retomarEmEspera,
} from "./acoes";
import { MonitorDoTurno } from "./monitor";
import { Balcao } from "./balcao";
import { buscarClientes, cartaoDoCliente } from "../vendas/fidelidade/acoes";
import {
  FormularioDeAbertura,
  FormularioDeFechamento,
  FormularioDeMovimento,
  PrimeiroCaixa,
} from "./gaveta";
import { mensagemDeRecusa } from "./recusa";
import { dinheiro, type SessaoDetalhe, type TerminalResumo, type VendaDoTurno } from "./tipos";

export const metadata: Metadata = { title: "Frente de caixa · NEXORA" };

/**
 * A frente de caixa.
 *
 * Uma tela só, e o terminal escolhido vai na URL. O operador do balcão não
 * navega: ele abre o turno, bipa, cobra e fecha — e cada passo a mais entre
 * essas quatro coisas é fila.
 *
 * Quando o terminal escolhido tem caixa aberto, a tela é o balcão. Quando não
 * tem, é o formulário de abertura. Nunca as duas.
 */
export default async function PdvPage({
  searchParams,
}: {
  readonly searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const escolhido = primeiro(params.terminal) ?? "";

  const [sessao, terminais, empresa, regra] = await Promise.all([
    exigirSessao(),
    chamarApi<readonly TerminalResumo[]>("/pos/terminals"),
    chamarApi<CompanySummary>("/companies/current"),
    chamarApi<{ paymentDiscountPercent: string; paymentDiscountMethods: string[] }>(
      "/sales/discount-policy/me",
    ),
  ]);
  // Sem a regra (ou sem acesso a ela), o caixa nao oferece o desconto: e o
  // lado seguro, e a API decide de qualquer forma.
  const descontoDePagamento =
    regra.ok && Number(regra.data.paymentDiscountPercent) > 0
      ? { percentual: regra.data.paymentDiscountPercent, formas: regra.data.paymentDiscountMethods }
      : null;

  if (!terminais.ok) {
    return (
      <SemAcesso
        titulo="Frente de caixa"
        mensagem={mensagemDeRecusa(terminais.error.code, terminais.error.message, "o PDV")}
        traceId={terminais.error.traceId}
      />
    );
  }

  const moeda = empresa.ok ? empresa.data.baseCurrency : "BRL";
  const ativos = terminais.data.filter((t) => t.isActive);
  // O terminal da URL, ou o único ativo. Com dois ou mais, ninguém escolhe por
  // quem opera: abrir o caixa errado é um turno inteiro no lugar errado.
  const terminal =
    ativos.find((t) => t.id === escolhido) ?? (ativos.length === 1 ? ativos[0] : undefined);

  if (ativos.length === 0) {
    // Quem pode configurar o PDV abre o primeiro caixa dali mesmo; quem nao
    // pode recebe o recado de para quem pedir, em vez de um formulario que a
    // API recusaria.
    if (!pode(sessao, "pos.terminal.manage")) {
      return (
        <SemAcesso
          titulo="Frente de caixa"
          mensagem="Esta loja ainda não tem um caixa. Peça a quem administra o sistema para abrir o primeiro."
        />
      );
    }
    return (
      <div className="flex flex-col gap-4">
        <h1 className="text-xl font-semibold">Frente de caixa</h1>
        <PrimeiroCaixa acao={prepararCaixa} />
      </div>
    );
  }

  const aberta = terminal?.sessaoAberta
    ? await chamarApi<SessaoDetalhe>(`/pos/sessions/${terminal.sessaoAberta}`)
    : null;

  // Sangria, suprimento e fechamento saem da tela da venda: abrem numa janela
  // (F9, F10) quando alguem pede. Juntos na mesma tela, eram metade do que o
  // operador via enquanto bipava - e nada disso e usado a cada venda.
  const podeVender = pode(sessao, "pos.sale.register");
  const podeReceberCrediario = pode(sessao, "pos.account.receive");
  const gaveta =
    aberta?.ok && (pode(sessao, "pos.cash.supply") || pode(sessao, "pos.cash.withdraw")) ? (
      <FormularioDeMovimento
        sessionId={aberta.data.id}
        acao={movimentarCaixa}
        podeSangrar={pode(sessao, "pos.cash.withdraw")}
        naJanela={podeVender}
      />
    ) : null;
  // O monitor le as vendas do turno a cada render da tela - que ja acontece a
  // cada venda, pela revalidacao. Sao poucas linhas por turno numa loja, e
  // buscar so ao abrir a janela poria uma espera onde o operador quer olhar.
  const vendasDoTurno =
    aberta?.ok && pode(sessao, "pos.session.view")
      ? await chamarApi<VendaDoTurno[]>(`/pos/sessions/${aberta.data.id}/sales`)
      : null;
  const monitor =
    aberta?.ok && vendasDoTurno ? (
      <MonitorDoTurno
        sessao={aberta.data}
        terminal={terminal?.name ?? ""}
        vendas={vendasDoTurno.ok ? vendasDoTurno.data : []}
        moeda={moeda}
        erro={vendasDoTurno.ok ? null : vendasDoTurno.error.message}
      />
    ) : null;
  const fechamento =
    aberta?.ok && pode(sessao, "pos.session.close") ? (
      <FormularioDeFechamento
        sessao={aberta.data}
        moeda={moeda}
        acao={fecharCaixa}
        naJanela={podeVender}
      />
    ) : null;

  return (
    <div className="flex flex-col gap-3">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-semibold">Frente de caixa</h1>
        <Link href="/pdv/caixas" className="min-h-11 self-center text-sm hover:underline">
          Caixas e conferências
        </Link>
      </header>

      {ativos.length > 1 ? (
        <nav
          aria-label="Terminais"
          className="flex flex-wrap gap-2 rounded-lg border border-border bg-surface p-3"
        >
          {ativos.map((t) => (
            <Link
              key={t.id}
              href={`/pdv?terminal=${t.id}`}
              aria-current={t.id === terminal?.id ? "page" : undefined}
              className={`inline-flex min-h-11 items-center gap-2 rounded-md border px-3 ${
                t.id === terminal?.id
                  ? "border-primary font-semibold"
                  : "border-border-control hover:bg-background"
              }`}
            >
              <span className="font-mono text-xs">{t.code}</span>
              <span>{t.name}</span>
              {t.sessaoAberta ? <Badge tone="success">aberto</Badge> : null}
            </Link>
          ))}
        </nav>
      ) : null}

      {!terminal ? (
        <p className="rounded-lg border border-border bg-surface p-4">
          Escolha o terminal para começar.
        </p>
      ) : !terminal.sessaoAberta ? (
        <FormularioDeAbertura terminalId={terminal.id} acao={abrirCaixa} />
      ) : !aberta?.ok ? (
        <SemAcesso
          titulo={terminal.name}
          mensagem={mensagemDeRecusa(
            aberta?.error.code ?? "",
            aberta?.error.message ?? "Não foi possível ler o caixa aberto.",
            "este caixa",
          )}
          {...(aberta?.error.traceId ? { traceId: aberta.error.traceId } : {})}
        />
      ) : (
        <>
          {/* Uma linha so, discreta: o caixa da tela e a venda, nao o turno. */}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-text-muted">
            <h2 className="text-base font-semibold text-text">
              Caixa {aberta.data.number} · {terminal.name}
            </h2>
            <span>Aberto às {new Date(aberta.data.openedAt).toLocaleString("pt-BR")}</span>
            <span>Esperado na gaveta: {dinheiro(aberta.data.conferencia.esperado, moeda)}</span>
          </div>

          {podeVender ? (
            <Balcao
              sessionId={aberta.data.id}
              moeda={moeda}
              consultarProduto={consultarProduto}
              fecharCupom={fecharCupom}
              descontoDePagamento={descontoDePagamento}
              buscarClientes={buscarClientes}
              consultarCartao={cartaoDoCliente}
              {...(gaveta ? { gaveta } : {})}
              {...(fechamento ? { fechamento } : {})}
              {...(monitor ? { monitor } : {})}
              orcamentos={{ listar: listarOrcamentos, puxar: puxarOrcamento }}
              conta={{
                consultar: consultarConta,
                devolverParaCredito,
                ...(podeReceberCrediario ? { receber: receberCrediario } : {}),
              }}
              espera={{
                terminalId: terminal.id,
                listar: listarEmEspera,
                guardar: guardarEmEspera,
                retomar: retomarEmEspera,
              }}
            />
          ) : (
            <>
              <p className="rounded-lg border border-border bg-surface p-4">
                Você não tem permissão para registrar vendas neste caixa.
              </p>
              <div className="grid gap-4 lg:grid-cols-2">
                {gaveta}
                {fechamento}
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}

function primeiro(valor: string | string[] | undefined): string | undefined {
  return Array.isArray(valor) ? valor[0] : valor;
}
