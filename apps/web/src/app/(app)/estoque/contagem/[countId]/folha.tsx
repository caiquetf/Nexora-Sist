"use client";

import { useActionState } from "react";
import {
  Aviso,
  Badge,
  Button,
  Field,
  Tabela,
  useUltimaResposta,
  type Coluna,
} from "../../../../../ui";
import { ESTADO_INICIAL, type EstadoDeFormulario } from "../../../../../lib/formulario";
import { quantidadeLegivel, type ContagemDetalhe, type LinhaDaContagem } from "../../tipos";

type Acao = (anterior: EstadoDeFormulario, dados: FormData) => Promise<EstadoDeFormulario>;

interface ProdutoOpcao {
  readonly id: string;
  readonly sku: string;
  readonly name: string;
}

/**
 * A folha de contagem.
 *
 * O esperado aparece ao lado do contado, e nao apenas a diferenca: e o que
 * permite conferir de novo sem sair da tela, e o que responde, meses depois,
 * por que aquele produto foi ajustado.
 */
export function FolhaDeContagem({
  contagem,
  produtos,
  podeContar,
  anotar,
  fechar,
  cancelar,
}: {
  readonly contagem: ContagemDetalhe;
  readonly produtos: readonly ProdutoOpcao[];
  readonly podeContar: boolean;
  readonly anotar: Acao;
  readonly fechar: Acao;
  readonly cancelar: Acao;
}) {
  const [estadoAnotar, acaoAnotar, anotando] = useActionState(anotar, ESTADO_INICIAL);
  const [estadoFechar, acaoFechar, fechando] = useActionState(fechar, ESTADO_INICIAL);
  const [estadoCancelar, acaoCancelar, cancelando] = useActionState(cancelar, ESTADO_INICIAL);
  // Pela ordem em que ACONTECERAM: com ordem fixa, anotar depois de tentar
  // fechar deixaria na tela a mensagem do fechamento.
  const estado = useUltimaResposta(estadoAnotar, estadoFechar, estadoCancelar);

  const nomeDoProduto = new Map(produtos.map((p) => [p.id, `${p.sku} — ${p.name}`]));
  const aberta = contagem.status === "open";

  const colunas: readonly Coluna<LinhaDaContagem>[] = [
    {
      key: "produto",
      header: "Produto",
      celula: (l) => nomeDoProduto.get(l.productId) ?? l.productId,
    },
    {
      key: "expected",
      header: "Sistema",
      numerico: true,
      celula: (l) => quantidadeLegivel(l.expectedQuantity),
    },
    {
      key: "counted",
      header: "Contado",
      numerico: true,
      celula: (l) => quantidadeLegivel(l.countedQuantity),
    },
    {
      key: "difference",
      header: "Divergência",
      numerico: true,
      celula: (l) => {
        const diferenca = Number.parseFloat(l.difference);
        if (diferenca === 0) return <span className="text-text-muted">—</span>;
        return (
          <Badge tone={diferenca > 0 ? "info" : "warning"}>
            {diferenca > 0 ? "+" : ""}
            {quantidadeLegivel(l.difference)}
          </Badge>
        );
      },
    },
  ];

  return (
    <div className="flex flex-col gap-4">
      <Aviso estado={estado} />

      <div className="flex flex-wrap items-center gap-2">
        <Badge tone={aberta ? "info" : "neutral"}>
          {aberta ? "Aberta" : contagem.status === "closed" ? "Fechada" : "Cancelada"}
        </Badge>
        <span className="text-sm text-text-muted">
          {contagem.itens.length} item(ns), {contagem.divergentes} com divergência
        </span>
      </div>

      <Tabela
        titulo="Itens contados"
        colunas={colunas}
        linhas={contagem.itens}
        chave={(l) => l.id}
        vazio="Nenhum item anotado ainda."
      />

      {podeContar && aberta ? (
        <>
          <form
            action={acaoAnotar}
            className="flex flex-col gap-4 rounded-lg border border-border bg-surface p-4"
          >
            <h2 className="text-lg">Anotar contagem</h2>
            {/* Recontar o mesmo produto SUBSTITUI a anotacao: duas linhas
                divergentes do mesmo item gerariam dois ajustes, e o segundo
                desfaria parte do primeiro. */}
            <p className="text-sm text-text-muted">
              Contar o mesmo produto de novo substitui a anotação anterior.
            </p>
            <input type="hidden" name="countId" value={contagem.id} />

            <div className="grid gap-3 sm:grid-cols-3">
              <Field label="Produto" required error={estadoAnotar.campos?.productId}>
                {(controle) => (
                  <select
                    {...controle}
                    name="productId"
                    required
                    className="min-h-11 w-full rounded-md border border-border-control bg-surface px-3"
                  >
                    <option value="">Escolha</option>
                    {produtos.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.sku} — {p.name}
                      </option>
                    ))}
                  </select>
                )}
              </Field>
              <Field
                label="Contado"
                name="countedQuantity"
                required
                inputMode="decimal"
                hint="Zero é uma contagem legítima: não achei nenhum."
                error={estadoAnotar.campos?.countedQuantity}
              />
              <Field label="Observação" name="notes" error={estadoAnotar.campos?.notes} />
            </div>

            <div>
              <Button type="submit" busy={anotando}>
                Anotar
              </Button>
            </div>
          </form>

          <div className="flex flex-wrap gap-3 rounded-lg border border-border bg-surface p-4">
            <form action={acaoFechar}>
              <input type="hidden" name="countId" value={contagem.id} />
              <Button type="submit" busy={fechando}>
                Fechar e lançar os ajustes
              </Button>
            </form>
            <form action={acaoCancelar}>
              <input type="hidden" name="countId" value={contagem.id} />
              <Button type="submit" variant="ghost" busy={cancelando}>
                Cancelar contagem
              </Button>
            </form>
            <p className="w-full text-sm text-text-muted">
              Fechar lança um ajuste por divergência, com esta contagem como origem. Cancelar não
              lança nada — e a contagem fica no histórico, para quem perguntar depois.
            </p>
          </div>
        </>
      ) : null}
    </div>
  );
}
