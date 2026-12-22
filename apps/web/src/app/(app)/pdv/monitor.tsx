import { dinheiro, ROTULO_DA_FORMA, type SessaoDetalhe, type VendaDoTurno } from "./tipos";

/** A ordem das formas no resumo: a do sistema que a loja ja usa. */
const ORDEM_DAS_FORMAS = ["cash", "pix", "debit", "credit", "voucher", "other"];

/**
 * Centavos inteiros, so para SOMAR o que a tela exibe por forma.
 *
 * O esperado na gaveta NAO sai daqui: vem da conferencia que a API apura com
 * `decimal6`. Esta soma e a decomposicao por forma, que a conferencia nao
 * traz - e um total de exibicao, nao um numero que alguem assina.
 */
function centavos(valor: string): number {
  const n = Number.parseFloat(valor);
  return Number.isFinite(n) ? Math.round(n * 100) : 0;
}

function hora(iso: string): string {
  return new Date(iso).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
}

/**
 * O monitor do turno: tudo o que entrou no caixa desde a abertura.
 *
 * O dinheiro aparece LIQUIDO do troco: o cliente deu 50 numa compra de 30, e
 * na gaveta ficaram 30. Somar o valor entregue faria o dinheiro do monitor
 * discordar da gaveta exatamente no valor do troco do dia.
 */
export function MonitorDoTurno({
  sessao,
  terminal,
  vendas,
  moeda,
  erro,
}: {
  readonly sessao: SessaoDetalhe;
  readonly terminal: string;
  readonly vendas: readonly VendaDoTurno[];
  readonly moeda: string;
  /** A lista de vendas nao veio; o resumo da conferencia ainda vale. */
  readonly erro?: string | null;
}) {
  const porForma = new Map<string, number>();
  for (const v of vendas) {
    for (const f of v.formas) {
      const liquido = centavos(f.amount) - centavos(f.changeAmount);
      porForma.set(f.method, (porForma.get(f.method) ?? 0) + liquido);
    }
  }
  const formas = [...porForma.keys()].sort(
    (a, b) => ORDEM_DAS_FORMAS.indexOf(a) - ORDEM_DAS_FORMAS.indexOf(b),
  );
  const totalVendido = [...porForma.values()].reduce((s, v) => s + v, 0);
  const c = sessao.conferencia;

  return (
    <div className="flex flex-col gap-4">
      <dl className="grid gap-x-6 gap-y-2 rounded-lg border border-border p-3 text-sm sm:grid-cols-2">
        <div className="flex justify-between gap-3">
          <dt className="text-text-muted">Caixa</dt>
          <dd className="font-medium">
            {sessao.number} · {terminal}
          </dd>
        </div>
        <div className="flex justify-between gap-3">
          <dt className="text-text-muted">Aberto em</dt>
          <dd>{new Date(sessao.openedAt).toLocaleString("pt-BR")}</dd>
        </div>
        <div className="flex justify-between gap-3">
          <dt className="text-text-muted">Troco inicial</dt>
          <dd className="tabular-nums">{dinheiro(sessao.openingAmount, moeda)}</dd>
        </div>
        <div className="flex justify-between gap-3">
          <dt className="text-text-muted">Vendas</dt>
          <dd className="tabular-nums">{vendas.length}</dd>
        </div>
      </dl>

      <section aria-label="Entradas por forma de pagamento">
        <h3 className="mb-2 font-semibold">Entradas</h3>
        {formas.length === 0 ? (
          <p className="text-sm text-text-muted">Nenhuma venda neste caixa ainda.</p>
        ) : (
          <dl className="divide-y divide-border rounded-lg border border-border text-sm">
            {formas.map((f) => (
              <div key={f} className="flex justify-between gap-3 px-3 py-2">
                <dt>{ROTULO_DA_FORMA[f] ?? f}</dt>
                <dd className="tabular-nums">
                  {dinheiro(((porForma.get(f) ?? 0) / 100).toFixed(2), moeda)}
                </dd>
              </div>
            ))}
            <div className="flex justify-between gap-3 px-3 py-2 font-semibold">
              <dt>Total vendido</dt>
              <dd className="tabular-nums">{dinheiro((totalVendido / 100).toFixed(2), moeda)}</dd>
            </div>
          </dl>
        )}
      </section>

      <section aria-label="Gaveta">
        <h3 className="mb-2 font-semibold">Gaveta</h3>
        <dl className="divide-y divide-border rounded-lg border border-border text-sm">
          <div className="flex justify-between gap-3 px-3 py-2">
            <dt>Suprimentos</dt>
            <dd className="tabular-nums">{dinheiro(c.suprimentos, moeda)}</dd>
          </div>
          <div className="flex justify-between gap-3 px-3 py-2">
            <dt>Sangrias</dt>
            <dd className="tabular-nums">{dinheiro(c.sangrias, moeda)}</dd>
          </div>
          <div className="flex justify-between gap-3 px-3 py-2 font-semibold">
            <dt>Esperado na gaveta agora</dt>
            <dd className="tabular-nums">{dinheiro(c.esperado, moeda)}</dd>
          </div>
        </dl>
      </section>

      <section aria-label="Vendas do caixa">
        <h3 className="mb-2 font-semibold">Vendas</h3>
        {erro ? (
          <p role="alert" className="rounded-md border border-danger p-3 text-sm">
            Não foi possível listar as vendas: {erro}
          </p>
        ) : vendas.length === 0 ? (
          <p className="text-sm text-text-muted">Nenhuma venda neste caixa ainda.</p>
        ) : (
          <div className="overflow-x-auto rounded-lg border border-border">
            <table className="w-full text-sm">
              <thead className="bg-background text-left text-text-muted">
                <tr>
                  <th className="px-3 py-2 font-medium">Hora</th>
                  <th className="px-3 py-2 font-medium">Venda</th>
                  <th className="px-3 py-2 font-medium">Cliente</th>
                  <th className="px-3 py-2 font-medium">Pagamento</th>
                  <th className="px-3 py-2 text-right font-medium">Total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {[...vendas].reverse().map((v) => (
                  <tr key={v.saleId}>
                    <td className="px-3 py-2 tabular-nums">{hora(v.occurredAt)}</td>
                    <td className="px-3 py-2 font-mono">
                      {v.numero ?? <span className="text-text-muted">(sem número)</span>}
                    </td>
                    <td className="px-3 py-2">{v.cliente ?? "—"}</td>
                    <td className="px-3 py-2">
                      {v.formas.map((f) => ROTULO_DA_FORMA[f.method] ?? f.method).join(" + ")}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">
                      {dinheiro(v.total, moeda)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
