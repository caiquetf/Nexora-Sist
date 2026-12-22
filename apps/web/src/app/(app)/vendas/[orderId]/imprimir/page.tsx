import Link from "next/link";
import type { Metadata } from "next";
import type { BranchSummary, CompanySummary } from "@nexora/contracts";
import { chamarApi } from "../../../../../lib/acoes";
import { exigirSessao } from "../../../../../lib/sessao-servidor";
import { SemAcesso } from "../../../../../shell/sem-acesso";
import { dinheiro, quantidadeLegivel } from "../../../pdv/tipos";
import { mensagemDeRecusa } from "../../recusa";
import { ROTULO_DA_FORMA, type VendaDetalhe } from "../../tipos";
import { BotaoImprimir } from "./botoes";
import { numeroDoWhatsApp, totalComDescontoDePagamento, validadeDe } from "./folha";

export const metadata: Metadata = { title: "Orçamento para imprimir · NEXORA" };

/**
 * A folha do orcamento: o que vai para o cliente, impresso ou em PDF. Dados
 * da loja, itens, total, como pagar e ate quando vale.
 *
 * A impressao e a do navegador - "Salvar como PDF" no mesmo dialogo, e no
 * celular o compartilhar manda direto para o WhatsApp. Gerar PDF no servidor
 * seria uma dependencia inteira para o que o sistema operacional ja faz.
 */
export default async function ImprimirOrcamentoPage({
  params,
}: {
  readonly params: Promise<{ orderId: string }>;
}) {
  const { orderId } = await params;
  await exigirSessao();
  const venda = await chamarApi<VendaDetalhe>(`/sales/orders/${orderId}`);
  if (!venda.ok) {
    return (
      <SemAcesso
        titulo="Orçamento"
        mensagem={mensagemDeRecusa(venda.error.code, venda.error.message, "as vendas")}
        traceId={venda.error.traceId}
      />
    );
  }
  const v = venda.data;
  const [empresa, filiais, cliente, regra] = await Promise.all([
    chamarApi<CompanySummary>("/companies/current"),
    chamarApi<BranchSummary[]>("/companies/current/branches"),
    chamarApi<{ phone: string | null; legalName: string }>(`/registry/partners/${v.customerId}`),
    chamarApi<{ paymentDiscountPercent: string; paymentDiscountMethods: string[] }>(
      "/sales/discount-policy/me",
    ),
  ]);
  const moeda = empresa.ok ? empresa.data.baseCurrency : "BRL";
  const loja = empresa.ok ? (empresa.data.tradeName ?? empresa.data.legalName) : "";
  const filial = filiais.ok ? filiais.data.find((f) => f.id === v.branchId) : undefined;
  const telefone = cliente.ok ? cliente.data.phone : null;
  const numero = v.quoteNumber ?? v.orderNumber ?? "";
  const validade = validadeDe(v.issuedAt);
  // O desconto de pagamento so aparece no orcamento SEM desconto combinado:
  // no caixa os dois nao somam, e a folha nao pode prometer o que o caixa nega.
  const temDescontoCombinado =
    Number(v.discount) > 0 || v.items.some((i) => Number(i.discount) > 0);
  const pagamento =
    regra.ok && Number(regra.data.paymentDiscountPercent) > 0 && !temDescontoCombinado
      ? {
          percentual: regra.data.paymentDiscountPercent,
          formas: regra.data.paymentDiscountMethods
            .map((f) => ROTULO_DA_FORMA[f] ?? f)
            .join(" ou "),
          valor: totalComDescontoDePagamento(v.total, regra.data.paymentDiscountPercent),
        }
      : null;
  const endereco = filial
    ? [
        [filial.street, filial.number].filter(Boolean).join(", "),
        filial.district,
        [filial.city, filial.state].filter(Boolean).join("/"),
      ]
        .filter(Boolean)
        .join(" · ")
    : "";

  const whatsapp = numeroDoWhatsApp(telefone);
  const texto = [
    `Olá, ${v.customerName}! Segue o orçamento ${numero}${loja ? ` da ${loja}` : ""}:`,
    ...v.items.map(
      (i) =>
        `• ${quantidadeLegivel(i.quantity)} ${i.unitCode} ${i.description} — ${dinheiro(i.total, moeda)}`,
    ),
    `Total: ${dinheiro(v.total, moeda)}`,
    ...(pagamento ? [`No ${pagamento.formas}: cerca de ${dinheiro(pagamento.valor, moeda)}`] : []),
    `Válido até ${validade.toLocaleDateString("pt-BR")}.`,
  ].join("\n");

  return (
    <div className="flex flex-col gap-4">
      <div className="nao-imprimir flex flex-wrap items-center gap-2">
        <BotaoImprimir />
        {whatsapp ? (
          <a
            href={`https://wa.me/${whatsapp}?text=${encodeURIComponent(texto)}`}
            target="_blank"
            rel="noreferrer"
            className="inline-flex min-h-11 items-center rounded-md border border-border px-4 text-sm hover:bg-background"
          >
            Enviar pelo WhatsApp
          </a>
        ) : (
          <span className="text-sm text-text-muted">
            Sem telefone válido no cadastro: o envio pelo WhatsApp não aparece.
          </span>
        )}
        <Link href={`/vendas/${v.id}`} className="min-h-11 self-center text-sm hover:underline">
          Ver na ficha
        </Link>
      </div>
      {v.status !== "quote" ? (
        <p className="nao-imprimir rounded-md border border-border bg-background p-3 text-sm">
          Este documento não está mais em aberto como orçamento: confira na ficha antes de enviar.
        </p>
      ) : null}

      <article
        className="cupom-para-impressao mx-auto w-full max-w-3xl rounded-lg border border-border bg-surface p-6 text-sm"
        aria-label={`Orçamento ${numero}`}
      >
        <header className="flex flex-wrap justify-between gap-4 border-b border-border pb-4">
          <div>
            <p className="text-xl font-bold">{loja}</p>
            {empresa.ok ? <p>CNPJ {formatarCnpj(empresa.data.document)}</p> : null}
            {endereco ? <p>{endereco}</p> : null}
            {filial?.phone ? <p>Telefone: {filial.phone}</p> : null}
          </div>
          <div className="text-right">
            <p className="text-lg font-semibold">Orçamento {numero}</p>
            <p>Emitido em {new Date(v.issuedAt).toLocaleDateString("pt-BR")}</p>
            <p>Válido até {validade.toLocaleDateString("pt-BR")}</p>
          </div>
        </header>

        <section className="border-b border-border py-3">
          <p>
            <strong>Cliente:</strong> {v.customerName}
            {telefone ? ` · ${telefone}` : ""}
          </p>
        </section>

        <table className="mt-3 w-full">
          <thead className="text-left">
            <tr className="border-b border-border">
              <th className="py-2">Produto</th>
              <th className="py-2 text-right">Qtd.</th>
              <th className="py-2 text-right">Preço</th>
              <th className="py-2 text-right">Total</th>
            </tr>
          </thead>
          <tbody>
            {v.items.map((i) => (
              <tr key={i.id} className="border-b border-border">
                <td className="py-2">
                  {i.description}
                  {Number(i.discount) > 0 ? (
                    <span className="block text-xs">desconto − {dinheiro(i.discount, moeda)}</span>
                  ) : null}
                </td>
                <td className="py-2 text-right tabular-nums">
                  {quantidadeLegivel(i.quantity)} {i.unitCode}
                </td>
                <td className="py-2 text-right tabular-nums">{dinheiro(i.unitPrice, moeda)}</td>
                <td className="py-2 text-right tabular-nums">{dinheiro(i.total, moeda)}</td>
              </tr>
            ))}
          </tbody>
        </table>

        <dl className="mt-3 ml-auto flex w-full max-w-xs flex-col gap-1">
          {Number(v.discount) > 0 ? (
            <div className="flex justify-between">
              <dt>Desconto</dt>
              <dd>− {dinheiro(v.discount, moeda)}</dd>
            </div>
          ) : null}
          <div className="flex justify-between text-lg font-bold">
            <dt>Total</dt>
            <dd>{dinheiro(v.total, moeda)}</dd>
          </div>
        </dl>

        <section className="mt-4 border-t border-border pt-3" aria-label="Formas de pagamento">
          <p className="font-semibold">Formas de pagamento</p>
          <ul className="mt-1 list-disc pl-5">
            {pagamento ? (
              <li>
                No {pagamento.formas}: {pagamento.percentual.replace(/\.?0+$/, "")}% de desconto —
                cerca de <strong>{dinheiro(pagamento.valor, moeda)}</strong>
              </li>
            ) : null}
            <li>
              No cartão de débito ou de crédito: <strong>{dinheiro(v.total, moeda)}</strong>
            </li>
          </ul>
          <p className="mt-2 text-xs">
            Valores conferidos no caixa no dia da compra. Alguns produtos podem ter limite de
            desconto.
          </p>
        </section>

        {v.notes ? (
          <section className="mt-3 border-t border-border pt-3">
            <p className="font-semibold">Observação</p>
            <p className="whitespace-pre-line">{v.notes}</p>
          </section>
        ) : null}
      </article>
    </div>
  );
}

function formatarCnpj(documento: string): string {
  const d = documento.replace(/[^0-9A-Za-z]/g, "");
  if (d.length !== 14) return documento;
  return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`;
}
