import Link from "next/link";
import type { Metadata } from "next";
import type { CompanySummary } from "@nexora/contracts";
import { chamarApi } from "../../../lib/acoes";
import { exigirSessao, pode } from "../../../lib/sessao-servidor";
import { SemAcesso } from "../../../shell/sem-acesso";
import { listasQueFalharam } from "../../../lib/listas";
import { ListasIncompletas } from "../../../shell/listas-incompletas";
import { Badge } from "../../../ui";
import { Lancamento } from "./lancamento";
import { ListaDeSaldos } from "./lista";
import { lancarMovimento, transferir } from "./acoes";
import { mensagemDeRecusa } from "./recusa";
import type { DepositoResumo, PaginaDeSaldos } from "./tipos";

export const metadata: Metadata = { title: "Estoque · NEXORA" };

interface ProdutoResumo {
  readonly id: string;
  readonly sku: string;
  readonly name: string;
}

export default async function EstoquePage({
  searchParams,
}: {
  readonly searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const deposito = primeiro(params.warehouseId) ?? "";
  const page = Math.max(1, Number.parseInt(primeiro(params.page) ?? "1", 10) || 1);

  // Sem deposito escolhido, a tela abre no ALERTA - "o que preciso comprar" -,
  // e nao no estoque inteiro. Numa instalacao com varios depositos, a lista
  // completa e uma consulta que ninguem pediu.
  const consulta = `${deposito ? `?warehouseId=${deposito}` : "?belowMinimum=true"}&page=${page}`;

  const [sessao, saldos, depositos, produtos, empresa] = await Promise.all([
    exigirSessao(),
    chamarApi<PaginaDeSaldos>(`/inventory/balances${consulta}`),
    chamarApi<DepositoResumo[]>("/inventory/warehouses"),
    chamarApi<{ items: ProdutoResumo[] }>("/registry/products?pageSize=200"),
    chamarApi<CompanySummary>("/companies/current"),
  ]);

  if (!saldos.ok) {
    return (
      <SemAcesso
        titulo="Estoque"
        mensagem={mensagemDeRecusa(saldos.error.code, saldos.error.message, "o estoque")}
        traceId={saldos.error.traceId}
      />
    );
  }

  const podeLancar = pode(sessao, "inventory.move.create");
  const podeGerenciar = pode(sessao, "inventory.warehouse.manage");
  const podeContar = pode(sessao, "inventory.move.adjust");
  const listaDeDepositos = depositos.ok ? depositos.data : [];

  return (
    <div className="flex flex-col gap-4">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl">Estoque</h1>
        <div className="flex flex-wrap gap-2">
          {podeContar ? (
            <Link
              href="/estoque/contagem"
              className="inline-flex min-h-11 items-center rounded-md border border-border-control px-4 font-semibold hover:bg-background"
            >
              Inventário
            </Link>
          ) : null}
          {podeGerenciar ? (
            <Link
              href="/estoque/depositos"
              className="inline-flex min-h-11 items-center rounded-md border border-border-control px-4 font-semibold hover:bg-background"
            >
              Depósitos
            </Link>
          ) : null}
        </div>
      </header>

      <ListasIncompletas
        falhas={listasQueFalharam({
          "a lista de depósitos": depositos,
          "a lista de produtos": produtos,
        })}
      />

      {/* O filtro vai na URL, e funciona sem JavaScript: a rede da loja cai e o
          operador continua tendo cliente na frente dele. */}
      <form className="flex flex-wrap items-end gap-3 rounded-lg border border-border bg-surface p-3">
        <label className="flex min-w-0 flex-col gap-1 text-sm">
          <span className="text-text-muted">Depósito</span>
          <select
            name="warehouseId"
            defaultValue={deposito}
            className="min-h-11 w-full min-w-0 rounded-md border border-border-control bg-surface px-3 sm:w-64"
          >
            <option value="">Só o que está abaixo do mínimo</option>
            {listaDeDepositos.map((d) => (
              <option key={d.id} value={d.id}>
                {d.code} — {d.name}
              </option>
            ))}
          </select>
        </label>
        <button
          type="submit"
          className="inline-flex min-h-11 items-center rounded-md border border-border-control px-4 font-semibold hover:bg-background"
        >
          Ver
        </button>
        {deposito ? (
          <Link href="/estoque" className="min-h-11 self-center text-sm hover:underline">
            Limpar
          </Link>
        ) : null}
      </form>

      {listaDeDepositos.length === 0 ? (
        <p className="rounded-lg border border-border bg-surface p-4 text-sm text-text-muted">
          Nenhum depósito cadastrado ainda. Sem depósito não há onde guardar saldo —{" "}
          {podeGerenciar ? (
            <Link href="/estoque/depositos" className="underline">
              crie o primeiro
            </Link>
          ) : (
            "peça a quem administra o estoque para criar o primeiro"
          )}
          .
        </p>
      ) : null}

      <ListaDeSaldos
        saldos={saldos.data.items}
        total={saldos.data.total}
        page={saldos.data.page}
        pageSize={saldos.data.pageSize}
        moeda={empresa.ok ? empresa.data.baseCurrency : "BRL"}
        vazio={
          deposito
            ? "Nenhum produto com saldo neste depósito ainda."
            : "Nada abaixo do mínimo. Escolha um depósito para ver o estoque inteiro."
        }
      />

      {saldos.data.items.some((l) => Number.parseFloat(l.quantity) < 0) ? (
        <p className="text-sm text-text-muted">
          <Badge tone="danger">Negativo</Badge> quase sempre é lançamento faltando — procure a
          entrada que não foi dada, e não o produto na prateleira.
        </p>
      ) : null}

      {podeLancar && listaDeDepositos.length > 0 ? (
        <Lancamento
          depositos={listaDeDepositos}
          produtos={produtos.ok ? produtos.data.items : []}
          lancar={lancarMovimento}
          transferir={transferir}
        />
      ) : null}
    </div>
  );
}

function primeiro(valor: string | string[] | undefined): string | undefined {
  return Array.isArray(valor) ? valor[0] : valor;
}
