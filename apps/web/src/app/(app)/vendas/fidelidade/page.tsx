import type { Metadata } from "next";
import type { CompanySummary } from "@nexora/contracts";
import { chamarApi } from "../../../../lib/acoes";
import { exigirSessao, pode } from "../../../../lib/sessao-servidor";
import { SemAcesso } from "../../../../shell/sem-acesso";
import { mensagemDeRecusa } from "../recusa";
import { definirPrograma } from "./acoes";
import { ListaDeCartoes, RegraDoCartao } from "./painel";
import { resumoDaRegra } from "./tipos";
import type { PaginaDeCartoes } from "./tipos";

export const metadata: Metadata = { title: "Cartão fidelidade · NEXORA" };

/**
 * O cartao fidelidade: a regra da loja e quem esta perto do premio.
 *
 * Nao ha botao de "dar selo": o selo nasce da venda concluida para cliente
 * identificado, e o premio e usado no caixa. Selo de cortesia, sem venda, seria
 * o cartao de papel de volta.
 */
export default async function FidelidadePage({
  searchParams,
}: {
  readonly searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const bruto = Array.isArray(params.page) ? params.page[0] : params.page;
  const page = Math.max(1, Number.parseInt(bruto ?? "1", 10) || 1);

  const [sessao, cartoes, empresa] = await Promise.all([
    exigirSessao(),
    chamarApi<PaginaDeCartoes>(`/sales/loyalty/cards?page=${page}`),
    chamarApi<CompanySummary>("/companies/current"),
  ]);

  if (!cartoes.ok) {
    return (
      <SemAcesso
        titulo="Cartão fidelidade"
        mensagem={mensagemDeRecusa(
          cartoes.error.code,
          cartoes.error.message,
          "o cartão fidelidade",
        )}
        traceId={cartoes.error.traceId}
      />
    );
  }
  const moeda = empresa.ok ? empresa.data.baseCurrency : "BRL";
  const programa = cartoes.data.programa;

  return (
    <div className="flex flex-col gap-4">
      <header className="flex flex-col gap-1">
        <h1 className="text-2xl">Cartão fidelidade</h1>
        <p className="text-sm text-text-muted">
          {programa.isActive
            ? resumoDaRegra(programa, moeda)
            : "Desligado: as vendas não dão selo, e o caixa não oferece prêmio."}{" "}
          Compra com desconto de pagamento (Pix ou dinheiro) não ganha selo: o cliente escolhe um
          dos dois.
        </p>
      </header>

      {pode(sessao, "sales.loyalty.manage") ? (
        <RegraDoCartao programa={programa} moeda={moeda} definirPrograma={definirPrograma} />
      ) : null}

      <ListaDeCartoes pagina={cartoes.data} />
    </div>
  );
}
