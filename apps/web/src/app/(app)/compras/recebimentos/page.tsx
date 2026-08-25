import Link from "next/link";
import type { Metadata } from "next";
import { chamarApi } from "../../../../lib/acoes";
import { exigirSessao, pode } from "../../../../lib/sessao-servidor";
import { SemAcesso } from "../../../../shell/sem-acesso";
import { mensagemDeRecusa } from "../recusa";

export const metadata: Metadata = { title: "Recebimentos pendentes · NEXORA" };

interface Pendente {
  readonly id: string;
  readonly receiptNumber: string;
  readonly orderId: string;
}

/**
 * Os recebimentos que ficaram sem entrar no estoque.
 *
 * Esta tela existe porque a entrada acontece FORA da transacao que grava o
 * recebimento: se ela for recusada - deposito desativado no meio do caminho,
 * rede -, a remessa fica registrada e a mercadoria nao entra. Sem uma lista
 * propria, essa pendencia so seria descoberta por quem abrisse a ficha do
 * pedido certo, por acaso.
 *
 * Vazia e o estado NORMAL, e a tela diz isso: uma lista vazia sem explicacao
 * faz quem chega procurar o que quebrou.
 */
export default async function RecebimentosPendentesPage() {
  const [sessao, pendentes] = await Promise.all([
    exigirSessao(),
    chamarApi<Pendente[]>("/purchases/receipts/pending"),
  ]);

  if (!pendentes.ok) {
    return (
      <SemAcesso
        titulo="Recebimentos pendentes"
        mensagem={mensagemDeRecusa(
          pendentes.error.code,
          pendentes.error.message,
          "os recebimentos",
        )}
        traceId={pendentes.error.traceId}
      />
    );
  }

  const lista = pendentes.data;

  return (
    <div className="flex flex-col gap-4">
      <header>
        <h1 className="text-2xl">Recebimentos pendentes</h1>
        <p className="text-sm text-text-muted">
          Remessas registradas cuja mercadoria não chegou a entrar no estoque. Abra o pedido e use
          “Aplicar no estoque”.
        </p>
      </header>

      {lista.length === 0 ? (
        <p className="rounded-lg border border-border bg-surface p-4 text-sm text-text-muted">
          Nenhuma pendência. Toda mercadoria recebida entrou no estoque — que é o estado normal.
        </p>
      ) : (
        <ul className="flex flex-col gap-2">
          {lista.map((p) => (
            <li
              key={p.id}
              className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-warning bg-surface p-4"
            >
              <span className="font-mono text-sm">{p.receiptNumber}</span>
              <Link
                href={`/compras/${p.orderId}`}
                className="min-h-11 self-center text-sm font-semibold hover:underline"
              >
                {pode(sessao, "purchases.receipt.create")
                  ? "Abrir o pedido e aplicar"
                  : "Abrir o pedido"}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
