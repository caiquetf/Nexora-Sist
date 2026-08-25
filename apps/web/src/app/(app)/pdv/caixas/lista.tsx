"use client";

import Link from "next/link";
import { Badge, Tabela, type Coluna } from "../../../../ui";
import { dinheiro, type SessaoResumo } from "../tipos";

/**
 * A lista de turnos, como componente de CLIENTE.
 *
 * Precisa ser: as colunas carregam funcoes `celula`, e funcao nao atravessa a
 * fronteira entre Server e Client Component - o React recusa serializa-la, e a
 * pagina inteira quebra em tempo de execucao. Foi o navegador que apontou isso,
 * e nenhum teste abaixo dele teria apontado.
 */
export function ListaDeCaixas({
  sessoes,
  moeda,
  filtrada,
}: {
  readonly sessoes: readonly SessaoResumo[];
  readonly moeda: string;
  readonly filtrada: boolean;
}) {
  const colunas: readonly Coluna<SessaoResumo>[] = [
    {
      key: "number",
      header: "Caixa",
      celula: (s) => (
        <Link href={`/pdv/caixas/${s.id}`} className="font-mono text-xs hover:underline">
          {s.number}
        </Link>
      ),
    },
    { key: "terminal", header: "Terminal", celula: (s) => s.terminalName ?? "—" },
    {
      key: "abertura",
      header: "Aberto em",
      celula: (s) => new Date(s.openedAt).toLocaleString("pt-BR"),
    },
    {
      key: "status",
      header: "Situação",
      celula: (s) =>
        s.status === "open" ? (
          <Badge tone="success">Aberto</Badge>
        ) : (
          <Badge tone="neutral">Fechado</Badge>
        ),
    },
    {
      key: "diferenca",
      header: "Diferença",
      numerico: true,
      celula: (s) => {
        // Aberto ainda nao tem diferenca: mostrar zero aqui diria "bateu" para
        // um turno que ninguem contou.
        if (s.differenceAmount === null) return <span className="text-text-muted">—</span>;
        const valor = Number.parseFloat(s.differenceAmount);
        return (
          <span className={valor === 0 ? "" : "font-semibold text-danger"}>
            {dinheiro(s.differenceAmount, moeda)}
          </span>
        );
      },
    },
  ];

  return (
    <Tabela
      titulo="Turnos de caixa da empresa"
      colunas={colunas}
      linhas={sessoes}
      chave={(s) => s.id}
      filtrada={filtrada}
      vazio="Nenhum caixa aberto até agora."
      vazioFiltrado="Nenhum caixa nesta situação."
    />
  );
}
