"use client";

import { useActionState, useState } from "react";
import { Aviso, Button, Field } from "../../../ui";
import { ESTADO_INICIAL, type EstadoDeFormulario } from "../../../lib/formulario";
import type { DepositoResumo } from "./tipos";

type Acao = (anterior: EstadoDeFormulario, dados: FormData) => Promise<EstadoDeFormulario>;

interface ProdutoOpcao {
  readonly id: string;
  readonly sku: string;
  readonly name: string;
}

/**
 * Lancar entrada, saida ou transferencia.
 *
 * As tres num formulario so, com o tipo mudando os campos: quem trabalha no
 * deposito faz as tres o dia inteiro, e obrigar a escolher entre tres telas
 * antes de saber qual delas serve custa mais do que economiza.
 *
 * O custo unitario aparece SO na entrada, porque so ela o usa: a saida consome
 * o custo medio. Um campo visivel que o sistema ignora e pior do que campo
 * nenhum - a pessoa preenche e acredita que foi considerado.
 */
export function Lancamento({
  depositos,
  produtos,
  lancar,
  transferir,
}: {
  readonly depositos: readonly DepositoResumo[];
  readonly produtos: readonly ProdutoOpcao[];
  readonly lancar: Acao;
  readonly transferir: Acao;
}) {
  const [tipo, definirTipo] = useState("in");
  const ehTransferencia = tipo === "transfer";
  const [estadoMovimento, acaoMovimento, lancando] = useActionState(lancar, ESTADO_INICIAL);
  const [estadoTransferencia, acaoTransferencia, transferindo] = useActionState(
    transferir,
    ESTADO_INICIAL,
  );

  const estado = ehTransferencia ? estadoTransferencia : estadoMovimento;
  const ativos = depositos.filter((d) => d.isActive);

  return (
    <form
      action={ehTransferencia ? acaoTransferencia : acaoMovimento}
      className="flex flex-col gap-4 rounded-lg border border-border bg-surface p-4"
      // A chave troca com o tipo: o formulario e desmontado e remontado, e os
      // campos de um tipo nao ficam pendurados no outro com valor antigo.
      key={ehTransferencia ? "transferencia" : "movimento"}
    >
      <h2 className="text-lg">Lançar movimento</h2>
      <Aviso estado={estado} />

      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Tipo">
          {(controle) => (
            <select
              {...controle}
              value={tipo}
              onChange={(e) => definirTipo(e.target.value)}
              className="min-h-11 w-full rounded-md border border-border-control bg-surface px-3"
            >
              <option value="in">Entrada</option>
              <option value="out">Saída</option>
              <option value="transfer">Transferência entre depósitos</option>
            </select>
          )}
        </Field>

        {/* CODIGO digitado, e nao uma lista com o catalogo inteiro: numa
            instalacao com 200 mil produtos, uma lista com os 200 primeiros
            esconde o resto e a pessoa conclui que o produto nao existe. E no
            deposito o caminho natural e o mesmo - bipar o codigo de barras.
            As sugestoes ajudam quem tem catalogo pequeno, sem impedir o resto. */}
        <Field
          label="Produto"
          name="productCode"
          required
          mono
          list="produtos-conhecidos"
          hint="Código do produto ou código de barras."
          error={estado.campos?.productCode ?? estado.campos?.productId}
        />
      </div>

      {ehTransferencia ? (
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="De" required error={estado.campos?.origemId}>
            {(controle) => <SeletorDeDeposito {...controle} name="origemId" depositos={ativos} />}
          </Field>
          <Field label="Para" required error={estado.campos?.destinoId}>
            {(controle) => <SeletorDeDeposito {...controle} name="destinoId" depositos={ativos} />}
          </Field>
        </div>
      ) : (
        <>
          <input type="hidden" name="kind" value={tipo} />
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Depósito" required error={estado.campos?.warehouseId}>
              {(controle) => (
                <SeletorDeDeposito {...controle} name="warehouseId" depositos={ativos} />
              )}
            </Field>
            {tipo === "in" ? (
              <Field
                label="Custo unitário"
                name="unitCost"
                inputMode="decimal"
                hint="Entra na média ponderada. Em branco, a média não muda."
                error={estado.campos?.unitCost}
              />
            ) : null}
          </div>
        </>
      )}

      <datalist id="produtos-conhecidos">
        {produtos.map((p) => (
          <option key={p.id} value={p.sku}>
            {p.name}
          </option>
        ))}
      </datalist>

      <div className="grid gap-3 sm:grid-cols-2">
        <Field
          label="Quantidade"
          name="quantity"
          required
          inputMode="decimal"
          error={estado.campos?.quantity}
        />
        <Field label="Observação" name="notes" error={estado.campos?.notes} />
      </div>

      <div>
        <Button type="submit" busy={lancando || transferindo}>
          {ehTransferencia ? "Transferir" : "Lançar"}
        </Button>
      </div>
    </form>
  );
}

function SeletorDeDeposito({
  depositos,
  name,
  ...controle
}: {
  readonly depositos: readonly DepositoResumo[];
  readonly name: string;
} & Record<string, unknown>) {
  return (
    <select
      {...controle}
      name={name}
      required
      className="min-h-11 w-full rounded-md border border-border-control bg-surface px-3"
    >
      <option value="">Escolha</option>
      {depositos.map((d) => (
        <option key={d.id} value={d.id}>
          {d.code} — {d.name}
        </option>
      ))}
    </select>
  );
}
