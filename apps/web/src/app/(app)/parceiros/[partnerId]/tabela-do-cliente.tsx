"use client";

import Link from "next/link";
import { useActionState } from "react";
import { Aviso, Button, Field } from "../../../../ui";
import { ESTADO_INICIAL, type EstadoDeFormulario } from "../../../../lib/formulario";
import { rotuloDoAjuste, type TabelaDePreco } from "../../tabelas-de-preco/tipos";

type Acao = (anterior: EstadoDeFormulario, dados: FormData) => Promise<EstadoDeFormulario>;

/**
 * A tabela de preco do cliente.
 *
 * Fora do formulario do cadastro de proposito: aquele e de quem cadastra
 * cliente (operador), e escolher a tabela de revenda e dar desconto - so quem
 * mexe em preco escolhe. Quem nao pode, ve qual e.
 */
export function TabelaDoCliente({
  partnerId,
  atual,
  tabelas,
  podeEscolher,
  definir,
}: {
  readonly partnerId: string;
  readonly atual: string | null;
  readonly tabelas: readonly TabelaDePreco[];
  readonly podeEscolher: boolean;
  readonly definir: Acao;
}) {
  const [estado, acao, gravando] = useActionState(definir, ESTADO_INICIAL);
  const daCliente = tabelas.find((t) => t.id === atual) ?? null;
  // Desativada so aparece se for a que o cliente ja tem: a lista precisa conter
  // o valor atual, senao o select aparece vazio e a gravacao seguinte apagaria
  // a tabela sem ninguem ter escolhido isso (CLAUDE.md, defeito 3).
  const opcoes = tabelas.filter((t) => t.isActive || t.id === atual);

  return (
    <section className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-4">
      <h2 className="text-lg">Tabela de preço</h2>
      <Aviso estado={estado} />
      <p className="text-sm text-text-muted">
        {daCliente
          ? `${daCliente.name}: ${rotuloDoAjuste(daCliente.adjustmentPercent).toLowerCase()}${
              daCliente.isActive ? "." : " — desativada, então vale o preço de venda."
            }`
          : "Sem tabela: compra pelo preço de venda do produto."}{" "}
        <Link href="/tabelas-de-preco" className="hover:underline">
          Ver tabelas
        </Link>
      </p>
      {podeEscolher ? (
        <form action={acao} className="flex flex-wrap items-end gap-3">
          <input type="hidden" name="partnerId" value={partnerId} />
          <Field label="Tabela">
            {(controle) => (
              <select
                {...controle}
                name="priceTableId"
                defaultValue={atual ?? ""}
                className="min-h-11 rounded-md border border-border-control bg-surface px-3"
              >
                <option value="">Preço de venda (sem tabela)</option>
                {opcoes.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                    {t.isActive ? "" : " (desativada)"}
                  </option>
                ))}
              </select>
            )}
          </Field>
          <Button type="submit" variant="secondary" busy={gravando}>
            Salvar tabela
          </Button>
        </form>
      ) : null}
    </section>
  );
}
