import Link from "next/link";
import type { Metadata } from "next";
import type { CompanySummary } from "@nexora/contracts";
import { chamarApi } from "../../../lib/acoes";
import { exigirSessao, pode } from "../../../lib/sessao-servidor";
import { SemAcesso } from "../../../shell/sem-acesso";
import { Badge } from "../../../ui";
import { abrirCaixa, consultarProduto, fecharCaixa, fecharCupom, movimentarCaixa } from "./acoes";
import { Balcao } from "./balcao";
import { buscarClientes, cartaoDoCliente } from "../vendas/fidelidade/acoes";
import { FormularioDeAbertura, FormularioDeFechamento, FormularioDeMovimento } from "./gaveta";
import { mensagemDeRecusa } from "./recusa";
import { dinheiro, type SessaoDetalhe, type TerminalResumo } from "./tipos";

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
    return (
      <SemAcesso
        titulo="Frente de caixa"
        mensagem="Nenhum terminal ativo nesta empresa. Quem administra o PDV pode cadastrar um em Terminais."
      />
    );
  }

  const aberta = terminal?.sessaoAberta
    ? await chamarApi<SessaoDetalhe>(`/pos/sessions/${terminal.sessaoAberta}`)
    : null;

  return (
    <div className="flex flex-col gap-4">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl">Frente de caixa</h1>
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
          <section className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-border bg-surface p-4">
            <div>
              <h2 className="text-lg">
                Caixa {aberta.data.number} · {terminal.name}
              </h2>
              <p className="text-sm text-text-muted">
                Aberto às {new Date(aberta.data.openedAt).toLocaleString("pt-BR")} com{" "}
                {dinheiro(aberta.data.openingAmount, moeda)} de fundo de troco.
              </p>
            </div>
            <dl className="text-right">
              <dt className="text-sm text-text-muted">Esperado na gaveta</dt>
              <dd className="text-xl">{dinheiro(aberta.data.conferencia.esperado, moeda)}</dd>
            </dl>
          </section>

          {pode(sessao, "pos.sale.register") ? (
            <Balcao
              sessionId={aberta.data.id}
              moeda={moeda}
              consultarProduto={consultarProduto}
              fecharCupom={fecharCupom}
              descontoDePagamento={descontoDePagamento}
              buscarClientes={buscarClientes}
              consultarCartao={cartaoDoCliente}
            />
          ) : (
            <p className="rounded-lg border border-border bg-surface p-4">
              Você não tem permissão para registrar vendas neste caixa.
            </p>
          )}

          <div className="grid gap-4 lg:grid-cols-2">
            {pode(sessao, "pos.cash.supply") || pode(sessao, "pos.cash.withdraw") ? (
              <FormularioDeMovimento
                sessionId={aberta.data.id}
                acao={movimentarCaixa}
                podeSangrar={pode(sessao, "pos.cash.withdraw")}
              />
            ) : null}
            {pode(sessao, "pos.session.close") ? (
              <FormularioDeFechamento sessao={aberta.data} moeda={moeda} acao={fecharCaixa} />
            ) : null}
          </div>
        </>
      )}
    </div>
  );
}

function primeiro(valor: string | string[] | undefined): string | undefined {
  return Array.isArray(valor) ? valor[0] : valor;
}
