"use client";

import { useActionState } from "react";
import { Aviso, Button, Field } from "../../../../ui";
import { ESTADO_INICIAL, type EstadoDeFormulario } from "../../../../lib/formulario";
import { ROTULO_DO_MOTIVO, type Situacao } from "../tipos";

/**
 * A lista de motivos, tipada aqui.
 *
 * `Object.entries` sobre um `Readonly<Record<...>>` reexportado perde o tipo do
 * valor e devolve `unknown`, que o JSX recusa. Derivar a lista uma vez, com
 * tipo, e melhor do que espalhar `as string` por cada uso.
 */
const MOTIVOS: readonly { readonly valor: string; readonly rotulo: string }[] = Object.entries(
  ROTULO_DO_MOTIVO as Readonly<Record<string, string>>,
).map(([valor, rotulo]) => ({ valor, rotulo }));

type Acao = (anterior: EstadoDeFormulario, dados: FormData) => Promise<EstadoDeFormulario>;

export interface ClienteDoCadastro {
  readonly id: string;
  readonly nome: string;
}

/**
 * O que se pode fazer com o pedido, e o que NAO se pode.
 *
 * A tela nao protege nada - a API tem os proprios guards -, mas ela nao pode
 * discordar deles: oferecer um botao que a API recusa faz o operador descobrir
 * a regra por uma mensagem de erro, com o cliente esperando.
 */
export function AcoesDoPedido({
  orderId,
  situacao,
  podeDecidir,
  clientes,
  clienteSugerido,
  aceitar,
  recusar,
  cancelar,
}: {
  readonly orderId: string;
  readonly situacao: Situacao;
  readonly podeDecidir: boolean;
  readonly clientes: readonly ClienteDoCadastro[];
  readonly clienteSugerido: string | null;
  readonly aceitar: Acao;
  readonly recusar: Acao;
  readonly cancelar: Acao;
}) {
  const [aceite, aceitarPedido, aceitando] = useActionState(aceitar, ESTADO_INICIAL);
  const [recusa, recusarPedido, recusando] = useActionState(recusar, ESTADO_INICIAL);
  const [cancelamento, cancelarPedido, cancelando] = useActionState(cancelar, ESTADO_INICIAL);

  const decidivel = situacao === "recebido";

  if (!decidivel) {
    return (
      <section className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-4">
        <h2 className="text-lg">O que fazer agora</h2>
        {situacao === "aceito" ? (
          <p className="text-sm text-text-muted">
            Este pedido virou venda. Para desfazê-lo, use a <strong>devolução</strong> no módulo de
            Vendas — assim o estoque volta e o título é estornado. Desfazer aqui deixaria a venda
            órfã no faturamento.
          </p>
        ) : (
          <p className="text-sm text-text-muted">
            Este pedido está encerrado e não reabre. A mercadoria dele já voltou para a vitrine.
          </p>
        )}
      </section>
    );
  }

  if (!podeDecidir) {
    return (
      <section className="rounded-lg border border-border bg-surface p-4">
        <h2 className="text-lg">O que fazer agora</h2>
        <p className="mt-2 text-sm text-text-muted">
          Você não tem permissão para aceitar ou recusar pedidos da loja.
        </p>
      </section>
    );
  }

  return (
    <section className="flex flex-col gap-4 rounded-lg border border-border bg-surface p-4">
      <h2 className="text-lg">O que fazer agora</h2>

      {/* Este pedido esta SEGURANDO ESTOQUE enquanto espera. Sem esta frase, um
          pedido esquecido parece inofensivo - e ele esta tirando mercadoria da
          vitrine sem virar venda. */}
      <p className="rounded-md border-l-4 border-warning bg-background p-3 text-sm">
        Enquanto este pedido aguarda, a mercadoria dele fica reservada e{" "}
        <strong>sai da vitrine</strong>. Aceitar cria a venda e baixa o estoque; recusar devolve a
        mercadoria ao anúncio.
      </p>

      <Aviso estado={aceite} />
      <Aviso estado={recusa} />
      <Aviso estado={cancelamento} />

      <form action={aceitarPedido} className="flex flex-col gap-3 border-t border-border pt-4">
        <input type="hidden" name="orderId" value={orderId} />
        <Field
          label="Cliente do cadastro"
          hint="A venda sai no nome deste cliente. Quem compra pelo site não vira cadastro automaticamente."
          error={aceite.campos?.customerId}
          required
        >
          {(props) => (
            <select
              {...props}
              name="customerId"
              // A LISTA PRECISA CONTER O VALOR QUE O DOCUMENTO JA TEM.
              // Um `defaultValue` que nao casa com nenhuma opcao deixa o campo
              // vazio, e com `required` o formulario nao envia - sem dizer o
              // que falta (CLAUDE.md, defeito 3, variante de Compras).
              defaultValue={
                clienteSugerido && clientes.some((c) => c.id === clienteSugerido)
                  ? clienteSugerido
                  : ""
              }
              className="min-h-11 w-full rounded-md border border-border-control bg-surface px-3"
            >
              <option value="">Escolha o cliente…</option>
              {clientes.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.nome}
                </option>
              ))}
            </select>
          )}
        </Field>
        <div>
          <Button type="submit" busy={aceitando}>
            Aceitar e criar a venda
          </Button>
        </div>
      </form>

      <form action={recusarPedido} className="flex flex-col gap-3 border-t border-border pt-4">
        <input type="hidden" name="orderId" value={orderId} />
        <Field
          label="Motivo da recusa"
          hint="Fechado de propósito: é o que faz 'por que estamos recusando tanto?' ter resposta."
          error={recusa.campos?.motivo}
          required
        >
          {(props) => (
            <select
              {...props}
              name="motivo"
              defaultValue=""
              className="min-h-11 w-full rounded-md border border-border-control bg-surface px-3"
            >
              <option value="">Escolha o motivo…</option>
              {MOTIVOS.map(({ valor, rotulo }) => (
                <option key={valor} value={valor}>
                  {rotulo}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field label="Observação (opcional)">
          {(props) => (
            <input
              {...props}
              name="observacao"
              type="text"
              maxLength={500}
              className="min-h-11 w-full rounded-md border border-border-control bg-surface px-3"
            />
          )}
        </Field>
        <div>
          <Button type="submit" variant="secondary" busy={recusando}>
            Recusar o pedido
          </Button>
        </div>
      </form>

      <form action={cancelarPedido} className="flex flex-col gap-3 border-t border-border pt-4">
        <input type="hidden" name="orderId" value={orderId} />
        {/* Cancelar e recusar terminam no mesmo lugar e sao coisas diferentes:
            quem cancelou foi o CLIENTE, quem recusou foi a empresa. Num
            marketplace as duas contam em indicadores diferentes, e uma delas
            pune a conta. */}
        <p className="text-sm text-text-muted">
          Use <strong>cancelar</strong> quando quem desistiu foi o cliente ou o canal — não quando a
          decisão de não atender foi nossa.
        </p>
        <Field label="Observação (opcional)">
          {(props) => (
            <input
              {...props}
              name="observacao"
              type="text"
              maxLength={500}
              className="min-h-11 w-full rounded-md border border-border-control bg-surface px-3"
            />
          )}
        </Field>
        <div>
          <Button type="submit" variant="ghost" busy={cancelando}>
            Cancelar (o cliente desistiu)
          </Button>
        </div>
      </form>
    </section>
  );
}
