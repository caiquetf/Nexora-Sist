import Link from "next/link";
import type { Metadata } from "next";
import { chamarApi } from "../../../../lib/acoes";
import { exigirSessao, pode } from "../../../../lib/sessao-servidor";
import { SemAcesso } from "../../../../shell/sem-acesso";
import { listasQueFalharam } from "../../../../lib/listas";
import { ListasIncompletas } from "../../../../shell/listas-incompletas";
import { abrirContagem } from "../acoes";
import { mensagemDeRecusa } from "../recusa";
import type { ContagemResumo, DepositoResumo } from "../tipos";
import { PainelDeContagens } from "./painel";

export const metadata: Metadata = { title: "Inventário · NEXORA" };

export default async function ContagemPage() {
  const [sessao, contagens, depositos] = await Promise.all([
    exigirSessao(),
    chamarApi<ContagemResumo[]>("/inventory/counts"),
    chamarApi<DepositoResumo[]>("/inventory/warehouses"),
  ]);

  if (!contagens.ok) {
    return (
      <SemAcesso
        titulo="Inventário"
        mensagem={mensagemDeRecusa(contagens.error.code, contagens.error.message, "o inventário")}
        traceId={contagens.error.traceId}
      />
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl">Inventário</h1>
          <p className="text-sm text-text-muted">
            Contar é comparar o que o sistema diz com o que está na prateleira. Fechar a contagem
            lança um ajuste por divergência — o saldo continua sendo a soma dos movimentos.
          </p>
        </div>
        <Link href="/estoque" className="min-h-11 self-center text-sm hover:underline">
          Voltar ao estoque
        </Link>
      </header>

      <ListasIncompletas
        falhas={listasQueFalharam({
          "a lista de depósitos": depositos,
        })}
      />

      <PainelDeContagens
        contagens={contagens.data}
        depositos={depositos.ok ? depositos.data : []}
        podeContar={pode(sessao, "inventory.move.adjust")}
        abrir={abrirContagem}
      />
    </div>
  );
}
