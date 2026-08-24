"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useTransition } from "react";
import { Badge, Tabela, type BadgeTone, type Coluna } from "../../../ui";
import { quantidadeLegivel, type LinhaDeSaldo } from "./tipos";

/**
 * O saldo, como a operacao le.
 *
 * A coluna que importa nao e a quantidade sozinha: e a quantidade CONTRA o
 * minimo. "Tem 5" nao diz nada; "tem 5 e o minimo e 10" e uma decisao de
 * compra.
 */
export function ListaDeSaldos({
  saldos,
  vazio,
  moeda,
  total,
  page,
  pageSize,
}: {
  readonly saldos: readonly LinhaDeSaldo[];
  readonly vazio: string;
  readonly moeda: string;
  readonly total: number;
  readonly page: number;
  readonly pageSize: number;
}) {
  const router = useRouter();
  const caminho = usePathname();
  const parametros = useSearchParams();
  const [carregando, iniciar] = useTransition();

  // A pagina vai na URL: o deposito de um cliente grande nao cabe numa resposta,
  // e a navegacao precisa sobreviver a um recarregar e a um link colado.
  function irParaPagina(proxima: number): void {
    const busca = new URLSearchParams(parametros.toString());
    busca.set("page", String(proxima));
    iniciar(() => router.push(`${caminho}?${busca.toString()}`));
  }

  const colunas: readonly Coluna<LinhaDeSaldo>[] = [
    {
      key: "sku",
      header: "Código",
      // Monoespacado: e o campo que se confere caractere a caractere.
      celula: (l) => <span className="font-mono text-xs">{l.sku}</span>,
    },
    {
      key: "product",
      header: "Produto",
      celula: (l) => (
        <span className="flex flex-col">
          <Link href={`/estoque/produto/${l.productId}`} className="font-medium hover:underline">
            {l.productName}
          </Link>
          <span className="text-xs text-text-muted">{l.warehouseName}</span>
        </span>
      ),
    },
    {
      key: "quantity",
      header: "Saldo",
      numerico: true,
      celula: (l) => (
        <span className="flex items-baseline justify-end gap-1">
          <span>{quantidadeLegivel(l.quantity)}</span>
          <span className="text-xs text-text-muted">{l.unitCode}</span>
        </span>
      ),
    },
    {
      key: "minimum",
      header: "Mínimo",
      numerico: true,
      celula: (l) => (l.minimum ? quantidadeLegivel(l.minimum) : "—"),
    },
    {
      key: "situacao",
      header: "Situação",
      celula: (l) => {
        const situacao = situacaoDoSaldo(l);
        return <Badge tone={situacao.tom}>{situacao.rotulo}</Badge>;
      },
    },
    {
      key: "averageCost",
      header: "Custo médio",
      numerico: true,
      celula: (l) => moedaLegivel(l.averageCost, moeda),
    },
  ];

  return (
    <Tabela
      titulo="Saldo em estoque"
      colunas={colunas}
      linhas={saldos}
      chave={(l) => `${l.warehouseId}:${l.productId}`}
      vazio={vazio}
      ocupado={carregando}
      paginacao={{ page, pageSize, total, aoMudarPagina: irParaPagina }}
    />
  );
}

/**
 * Abaixo do minimo, acima do maximo, negativo ou normal.
 *
 * Negativo aparece como aviso proprio, e nao como "abaixo do minimo": os dois
 * pedem acoes diferentes. Negativo e lancamento faltando - procura-se a compra
 * que ninguem deu entrada. Abaixo do minimo e reposicao - compra-se mais.
 */
function situacaoDoSaldo(linha: LinhaDeSaldo): { rotulo: string; tom: BadgeTone } {
  const quantidade = Number.parseFloat(linha.quantity);
  if (quantidade < 0) return { rotulo: "Negativo", tom: "danger" };
  if (linha.minimum !== null && quantidade < Number.parseFloat(linha.minimum)) {
    return { rotulo: "Abaixo do mínimo", tom: "warning" };
  }
  if (linha.maximum !== null && quantidade > Number.parseFloat(linha.maximum)) {
    return { rotulo: "Acima do máximo", tom: "neutral" };
  }
  return { rotulo: "Normal", tom: "success" };
}

/** Formatado no SERVIDOR do navegador, com a moeda da empresa - nunca "BRL" fixo. */
function moedaLegivel(valor: string, moeda: string): string {
  const numero = Number.parseFloat(valor);
  if (!Number.isFinite(numero)) return "—";
  return new Intl.NumberFormat("pt-BR", { style: "currency", currency: moeda }).format(numero);
}
