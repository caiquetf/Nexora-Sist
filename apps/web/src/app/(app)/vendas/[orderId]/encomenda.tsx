"use client";

import { useActionState } from "react";
import { Aviso, Badge, Button, Field, Tabela, type Coluna } from "../../../../ui";
import { ESTADO_INICIAL, type EstadoDeFormulario } from "../../../../lib/formulario";
import {
  ROTULO_DA_FORMA,
  dataLegivel,
  dinheiro,
  type SinalDaVenda,
  type VendaDetalhe,
} from "../tipos";

type Acao = (anterior: EstadoDeFormulario, dados: FormData) => Promise<EstadoDeFormulario>;

/**
 * A encomenda: data prometida, sinal recebido e o que falta pagar.
 *
 * O que a tela oferece segue o estado, e o banco confere de novo: sinal so no
 * pedido confirmado, devolucao no confirmado ou no cancelado. Esconder o botao
 * e conforto; a regra mora no gatilho (migration sales:0005).
 */
export function PainelDaEncomenda({
  venda,
  moeda,
  podeReceber,
  podeDevolver,
  podeMudarData,
  lancar,
  definirData,
}: {
  readonly venda: VendaDetalhe;
  readonly moeda: string;
  readonly podeReceber: boolean;
  readonly podeDevolver: boolean;
  readonly podeMudarData: boolean;
  readonly lancar: Acao;
  readonly definirData: Acao;
}) {
  const [estadoSinal, acaoSinal, lancando] = useActionState(lancar, ESTADO_INICIAL);
  const [estadoData, acaoData, gravando] = useActionState(definirData, ESTADO_INICIAL);

  const aberta = venda.status === "quote" || venda.status === "confirmed";
  const recebe = venda.status === "confirmed" && podeReceber;
  const temSinal = Number.parseFloat(venda.depositTotal) > 0;
  const devolve =
    (venda.status === "confirmed" || venda.status === "cancelled") && temSinal && podeDevolver;

  // Sem sinal, sem data, e sem como ter nenhum dos dois: nao ha o que mostrar.
  if (!temSinal && venda.sinais.length === 0 && !venda.expectedDate && !aberta) return null;

  const colunas: readonly Coluna<SinalDaVenda>[] = [
    {
      key: "quando",
      header: "Quando",
      celula: (s) => new Date(s.receivedAt).toLocaleString("pt-BR"),
    },
    {
      key: "tipo",
      header: "Tipo",
      celula: (s) =>
        s.kind === "deposit" ? (
          <Badge tone="success">Sinal</Badge>
        ) : (
          <Badge tone="warning">Devolução</Badge>
        ),
    },
    { key: "forma", header: "Forma", celula: (s) => ROTULO_DA_FORMA[s.method] ?? s.method },
    {
      key: "valor",
      header: "Valor",
      numerico: true,
      celula: (s) => dinheiro(s.kind === "refund" ? `-${s.amount}` : s.amount, moeda),
    },
  ];

  return (
    <section className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-4">
      <h2 className="text-lg">Encomenda</h2>
      <Aviso estado={estadoSinal.ok === false || estadoSinal.mensagem ? estadoSinal : estadoData} />

      <div className="grid gap-2 text-sm sm:grid-cols-3">
        <div className="flex flex-col">
          <span className="text-text-muted">Prometido para</span>
          <strong>{venda.expectedDate ? dataLegivel(venda.expectedDate) : "sem data"}</strong>
        </div>
        <div className="flex flex-col">
          <span className="text-text-muted">Sinal recebido</span>
          <strong className="nx-numeric">{dinheiro(venda.depositTotal, moeda)}</strong>
        </div>
        <div className="flex flex-col">
          <span className="text-text-muted">Falta pagar</span>
          <strong className="nx-numeric">{dinheiro(venda.saldoAPagar, moeda)}</strong>
        </div>
      </div>

      {venda.status === "cancelled" && temSinal ? (
        // Cancelado com sinal: a loja decide se devolve. O aviso existe para a
        // decisao ser tomada, e nao esquecida.
        <p role="status" className="text-sm text-text-muted">
          Pedido cancelado com sinal retido. Se a loja for devolver, registre a devolução abaixo.
        </p>
      ) : null}

      {venda.sinais.length > 0 ? (
        <Tabela
          titulo="Sinais da encomenda"
          colunas={colunas}
          linhas={venda.sinais}
          chave={(s) => s.id}
          vazio="Nenhum sinal."
        />
      ) : null}

      {aberta && podeMudarData ? (
        <form action={acaoData} className="flex flex-wrap items-end gap-3">
          <input type="hidden" name="orderId" value={venda.id} />
          <Field
            label="Mudar a data prometida"
            name="expectedDate"
            type="date"
            defaultValue={venda.expectedDate ?? ""}
            error={estadoData.campos?.expectedDate}
          />
          <Button type="submit" variant="secondary" busy={gravando}>
            Salvar data
          </Button>
        </form>
      ) : null}

      {venda.status === "quote" ? (
        <p className="text-sm text-text-muted">
          Para receber o sinal, confirme o pedido: orçamento ainda não é compromisso.
        </p>
      ) : null}

      {recebe || devolve ? (
        <form action={acaoSinal} className="flex flex-wrap items-end gap-3">
          <input type="hidden" name="orderId" value={venda.id} />
          {recebe && devolve ? (
            <Field label="Operação">
              {(controle) => (
                <select
                  {...controle}
                  name="kind"
                  className="min-h-11 rounded-md border border-border-control bg-surface px-3"
                >
                  <option value="deposit">Receber sinal</option>
                  <option value="refund">Devolver sinal</option>
                </select>
              )}
            </Field>
          ) : (
            <input type="hidden" name="kind" value={recebe ? "deposit" : "refund"} />
          )}
          <Field
            label="Valor"
            name="amount"
            required
            inputMode="decimal"
            hint="Use ponto: 50.00"
            error={estadoSinal.campos?.amount}
          />
          <Field label="Forma" error={estadoSinal.campos?.method}>
            {(controle) => (
              <select
                {...controle}
                name="method"
                required
                defaultValue="pix"
                className="min-h-11 rounded-md border border-border-control bg-surface px-3"
              >
                {Object.entries(ROTULO_DA_FORMA).map(([valor, rotulo]) => (
                  <option key={valor} value={valor}>
                    {rotulo}
                  </option>
                ))}
              </select>
            )}
          </Field>
          <Button type="submit" busy={lancando}>
            {recebe && !devolve ? "Receber sinal" : recebe ? "Lançar" : "Devolver sinal"}
          </Button>
        </form>
      ) : null}
    </section>
  );
}
