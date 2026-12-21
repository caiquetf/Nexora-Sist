"use client";

import Link from "next/link";
import { useActionState } from "react";
import { Aviso, Badge, Button, Field, useUltimaResposta } from "../../../ui";
import { ESTADO_INICIAL, type EstadoDeFormulario } from "../../../lib/formulario";
import type { Atributo, PacoteDeSegmento } from "../produtos/tipos";

type Acao = (anterior: EstadoDeFormulario, dados: FormData) => Promise<EstadoDeFormulario>;

/**
 * Os atributos com os valores, e o pacote do segmento.
 *
 * Valor nao se apaga daqui, so se desativa: o valor que algum produto usa e
 * parte do cadastro dele, e apaga-lo faria a peca perder a caracteristica sem
 * ninguem ter mexido nela.
 */
export function PainelDeAtributos({
  atributos,
  pacotes,
  podeGerenciar,
  criar,
  acrescentar,
  alterar,
  aplicar,
}: {
  readonly atributos: readonly Atributo[];
  readonly pacotes: readonly PacoteDeSegmento[];
  readonly podeGerenciar: boolean;
  readonly criar: Acao;
  readonly acrescentar: Acao;
  readonly alterar: Acao;
  readonly aplicar: Acao;
}) {
  const [estadoCriar, acaoCriar, criando] = useActionState(criar, ESTADO_INICIAL);
  const [estadoAcrescentar, acaoAcrescentar, acrescentando] = useActionState(
    acrescentar,
    ESTADO_INICIAL,
  );
  const [estadoAlterar, acaoAlterar, alterando] = useActionState(alterar, ESTADO_INICIAL);
  const [estadoAplicar, acaoAplicar, aplicando] = useActionState(aplicar, ESTADO_INICIAL);
  const ultimo = useUltimaResposta(estadoCriar, estadoAcrescentar, estadoAlterar, estadoAplicar);

  return (
    <div className="flex flex-col gap-6">
      <Aviso estado={ultimo} />

      {podeGerenciar && pacotes.length > 0 ? (
        <section className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-4">
          <h2 className="text-lg">Começar pelo pacote do segmento</h2>
          {pacotes.map((p) => (
            <form
              key={p.id}
              action={acaoAplicar}
              className="flex flex-wrap items-center justify-between gap-3"
            >
              <input type="hidden" name="packId" value={p.id} />
              <span className="flex flex-col">
                <span className="font-medium">{p.name}</span>
                <span className="text-sm text-text-muted">{p.description}</span>
                <span className="text-xs text-text-muted">
                  Pode aplicar de novo: só acrescenta o que falta, e não desfaz nada do que você
                  mudou.
                </span>
              </span>
              <Button type="submit" variant="secondary" busy={aplicando}>
                Aplicar
              </Button>
            </form>
          ))}
        </section>
      ) : null}

      {atributos.length === 0 ? (
        <p className="rounded-lg border border-border bg-surface p-4 text-sm text-text-muted">
          Nenhuma característica cadastrada ainda.
        </p>
      ) : null}

      {atributos.map((a) => (
        <section
          key={a.id}
          className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-4"
        >
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-lg">{a.name}</h2>
            {a.isActive ? null : <Badge tone="warning">desativada</Badge>}
            <span className="text-sm text-text-muted">
              {a.values.length} valor{a.values.length === 1 ? "" : "es"}
            </span>
          </div>

          {a.values.length === 0 ? (
            <p className="text-sm text-text-muted">Nenhum valor ainda.</p>
          ) : (
            <ul className="flex flex-wrap gap-2">
              {a.values.map((v) => (
                <li
                  key={v.id}
                  className="flex items-center gap-2 rounded-md border border-border px-2 py-1 text-sm"
                >
                  {/* O numero leva a lista filtrada: "quais pecas sao de Sao
                      Bento" e a pergunta seguinte de quem olha esta tela. */}
                  <span className={v.isActive ? "" : "text-text-muted line-through"}>
                    {v.value}
                  </span>
                  <Link
                    href={`/produtos?attributeValueId=${v.id}`}
                    className="text-xs text-text-muted hover:underline"
                  >
                    {v.productCount} produto{v.productCount === 1 ? "" : "s"}
                  </Link>
                  {podeGerenciar ? (
                    <form action={acaoAlterar}>
                      <input type="hidden" name="attributeId" value={a.id} />
                      <input type="hidden" name="valueId" value={v.id} />
                      <input type="hidden" name="isActive" value={v.isActive ? "false" : "true"} />
                      <Button type="submit" size="sm" variant="ghost" busy={alterando}>
                        {v.isActive ? "Desativar" : "Reativar"}
                      </Button>
                    </form>
                  ) : null}
                </li>
              ))}
            </ul>
          )}

          {podeGerenciar ? (
            <form action={acaoAcrescentar} className="flex flex-wrap items-end gap-2">
              <input type="hidden" name="attributeId" value={a.id} />
              <Field label={`Novo valor em ${a.name}`} name="value" required />
              <Button type="submit" variant="secondary" busy={acrescentando}>
                Acrescentar
              </Button>
            </form>
          ) : null}
        </section>
      ))}

      {podeGerenciar ? (
        <section className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-4">
          <h2 className="text-lg">Nova característica</h2>
          <form action={acaoCriar} className="flex flex-col gap-3">
            <Field
              label="Nome"
              name="name"
              required
              hint="Por exemplo: Tradição, Cor, Coleção."
              error={estadoCriar.campos?.name}
            />
            <Field label="Valores, um por linha" error={estadoCriar.campos?.values}>
              {(controle) => (
                <textarea
                  {...controle}
                  name="values"
                  rows={4}
                  className="w-full rounded-md border border-border-control bg-surface p-3"
                />
              )}
            </Field>
            <div>
              <Button type="submit" busy={criando}>
                Criar
              </Button>
            </div>
          </form>
        </section>
      ) : null}
    </div>
  );
}
