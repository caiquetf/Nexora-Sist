"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useActionState, useTransition } from "react";
import { Aviso, Badge, Button, Field, Tabela, type Coluna } from "../../../../ui";
import { ESTADO_INICIAL, type EstadoDeFormulario } from "../../../../lib/formulario";
import {
  resumoDaRegra,
  type CartaoNaLista,
  type PaginaDeCartoes,
  type ProgramaDeFidelidade,
} from "./tipos";

type Acao = (anterior: EstadoDeFormulario, dados: FormData) => Promise<EstadoDeFormulario>;

export function RegraDoCartao({
  programa,
  moeda,
  definirPrograma,
}: {
  readonly programa: ProgramaDeFidelidade;
  readonly moeda: string;
  readonly definirPrograma: Acao;
}) {
  const [estado, acao, gravando] = useActionState(definirPrograma, ESTADO_INICIAL);
  return (
    <section className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-4">
      <h2 className="text-lg">A regra da loja</h2>
      <Aviso estado={estado} />
      <form action={acao} className="flex flex-col gap-3">
        <label className="flex min-h-11 items-center gap-2">
          <input type="checkbox" name="isActive" defaultChecked={programa.isActive} />
          <span>Cartão fidelidade ligado</span>
        </label>
        <div className="flex flex-wrap gap-3">
          <Field
            label="Um selo a cada (R$)"
            name="stepAmount"
            inputMode="decimal"
            required
            defaultValue={String(Number(programa.stepAmount))}
            hint="Na mesma compra. Use ponto: 100.00"
            error={estado.campos?.stepAmount}
          />
          <Field
            label="Selos para o prêmio"
            name="stampsForReward"
            inputMode="numeric"
            required
            defaultValue={String(programa.stampsForReward)}
            error={estado.campos?.stampsForReward}
          />
          <Field
            label="Valor do prêmio (R$)"
            name="rewardAmount"
            inputMode="decimal"
            required
            defaultValue={String(Number(programa.rewardAmount))}
            hint="Usado numa compra só; o que sobrar se perde."
            error={estado.campos?.rewardAmount}
          />
        </div>
        <div>
          <Button type="submit" busy={gravando}>
            Salvar
          </Button>
        </div>
      </form>
      <p className="text-sm text-text-muted">{resumoDaRegra(programa, moeda)}</p>
    </section>
  );
}

export function ListaDeCartoes({ pagina }: { readonly pagina: PaginaDeCartoes }) {
  const router = useRouter();
  const caminho = usePathname();
  const parametros = useSearchParams();
  const [carregando, iniciar] = useTransition();
  const meta = pagina.programa.stampsForReward;

  function irParaPagina(proxima: number): void {
    const busca = new URLSearchParams(parametros.toString());
    busca.set("page", String(proxima));
    iniciar(() => router.push(`${caminho}?${busca.toString()}`));
  }

  const colunas: readonly Coluna<CartaoNaLista>[] = [
    {
      key: "cliente",
      header: "Cliente",
      celula: (c) => (
        <Link href={`/parceiros/${c.customerId}`} className="font-medium hover:underline">
          {c.customerName}
        </Link>
      ),
    },
    {
      key: "selos",
      header: "Selos",
      numerico: true,
      celula: (c) => (
        <span className="flex items-center justify-end gap-2">
          {c.stamps >= meta ? <Badge tone="success">prêmio disponível</Badge> : null}
          <span aria-label={`${c.stamps} de ${meta} selos`}>
            {c.stamps} / {meta}
          </span>
        </span>
      ),
    },
  ];

  return (
    <Tabela
      titulo="Cartões com selo"
      colunas={colunas}
      linhas={pagina.items}
      chave={(c) => c.customerId}
      ocupado={carregando}
      vazio="Nenhum cliente com selo ainda. O selo nasce da venda para cliente identificado."
      paginacao={{
        page: pagina.page,
        pageSize: pagina.pageSize,
        total: pagina.total,
        aoMudarPagina: irParaPagina,
      }}
    />
  );
}
