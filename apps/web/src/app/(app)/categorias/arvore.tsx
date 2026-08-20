"use client";

import { useActionState } from "react";
import { Aviso, Badge, Button, Field, useUltimaResposta } from "../../../ui";
import { ESTADO_INICIAL, type EstadoDeFormulario } from "../../../lib/formulario";
import { caminhoDaCategoria, type CategoriaNaArvore, type UnidadeResumo } from "../produtos/tipos";

type Acao = (anterior: EstadoDeFormulario, dados: FormData) => Promise<EstadoDeFormulario>;

/**
 * A arvore de categorias e as unidades de medida.
 *
 * Os dois cadastros de apoio do produto na mesma tela: sao a mesma conversa -
 * "como eu organizo" e "como eu meco" - e nenhum dos dois tem volume que peca
 * tela propria.
 *
 * A arvore vem inteira do servidor e e desenhada por INDENTACAO, e nao por
 * componente recursivo com estado de aberto/fechado: uma arvore de categorias
 * de loja tem dezenas de nos, cabe na tela, e esconder metade dela atras de um
 * clique so acrescenta trabalho a quem esta procurando onde por o produto.
 */
export function ArvoreDeCategorias({
  categorias,
  unidades,
  podeGerenciar,
  criar,
  mover,
  remover,
  criarUnidade,
}: {
  readonly categorias: readonly CategoriaNaArvore[];
  readonly unidades: readonly UnidadeResumo[];
  readonly podeGerenciar: boolean;
  readonly criar: Acao;
  readonly mover: Acao;
  readonly remover: Acao;
  readonly criarUnidade: Acao;
}) {
  const [estadoCriar, acaoCriar, criando] = useActionState(criar, ESTADO_INICIAL);
  const [estadoMover, acaoMover, moving] = useActionState(mover, ESTADO_INICIAL);
  const [estadoRemover, acaoRemover, removendo] = useActionState(remover, ESTADO_INICIAL);
  const [estadoUnidade, acaoUnidade, criandoUnidade] = useActionState(criarUnidade, ESTADO_INICIAL);

  // Pela ordem em que ACONTECERAM, e nao por uma ordem fixa entre as acoes:
  // com a ordem fixa, criar uma categoria depois de remover outra deixava na
  // tela a mensagem da remocao - a tela contava um fato antigo como se fosse a
  // resposta do que a pessoa acabara de fazer.
  const ultimo = useUltimaResposta(estadoCriar, estadoMover, estadoRemover, estadoUnidade);

  return (
    <div className="flex flex-col gap-6">
      <Aviso estado={ultimo} />

      <section className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-4">
        <h2 className="text-lg">Categorias</h2>

        {categorias.length === 0 ? (
          <p className="text-sm text-text-muted">
            Nenhuma categoria ainda. Categoria é opcional: o produto pode ficar sem uma.
          </p>
        ) : (
          <ul className="flex flex-col">
            {categorias.map((c) => (
              <li
                key={c.id}
                className="flex flex-wrap items-center gap-2 border-b border-border py-2 last:border-0"
              >
                {/* A indentacao mostra a hierarquia. `paddingLeft` calculado, e
                    nao classe: a profundidade vem do dado e vai ate 10. */}
                <span style={{ paddingLeft: `${c.depth * 1.25}rem` }} className="font-medium">
                  {c.depth > 0 ? <span className="text-text-muted">└ </span> : null}
                  {c.name}
                </span>
                <Badge tone={c.productCount > 0 ? "info" : "neutral"}>
                  {c.productCount} produto{c.productCount === 1 ? "" : "s"}
                </Badge>

                {podeGerenciar ? (
                  <span className="ml-auto flex flex-wrap items-center gap-2">
                    <form action={acaoMover} className="flex flex-wrap items-center gap-1">
                      <input type="hidden" name="categoryId" value={c.id} />
                      <label className="sr-only" htmlFor={`pai-${c.id}`}>
                        Mover {c.name} para
                      </label>
                      <select
                        id={`pai-${c.id}`}
                        name="parentId"
                        defaultValue={c.parentId ?? ""}
                        className="min-h-9 rounded-md border border-border-control bg-surface px-2 text-sm"
                      >
                        <option value="">— raiz —</option>
                        {categorias
                          // A propria categoria e a subarvore dela ficam de fora:
                          // mover para dentro de si produziria um ciclo, e a API
                          // recusaria depois do clique.
                          .filter((op) => op.id !== c.id && !op.path.includes(`/${c.id}/`))
                          .map((op) => (
                            <option key={op.id} value={op.id}>
                              {caminhoDaCategoria(op, categorias)}
                            </option>
                          ))}
                      </select>
                      <Button type="submit" size="sm" variant="secondary" busy={moving}>
                        Mover
                      </Button>
                    </form>

                    <form action={acaoRemover}>
                      <input type="hidden" name="categoryId" value={c.id} />
                      <Button type="submit" size="sm" variant="ghost" busy={removendo}>
                        Apagar
                      </Button>
                    </form>
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
        )}

        {podeGerenciar ? (
          <form
            action={acaoCriar}
            className="flex flex-wrap items-end gap-3 border-t border-border pt-3"
          >
            <Field
              label="Nova categoria"
              name="name"
              required
              error={estadoCriar.campos?.name}
              className="w-56"
            />
            <Field label="Dentro de" error={estadoCriar.campos?.parentId}>
              {(controle) => (
                <select
                  {...controle}
                  name="parentId"
                  className="min-h-11 rounded-md border border-border-control bg-surface px-3"
                >
                  <option value="">— raiz —</option>
                  {categorias.map((c) => (
                    <option key={c.id} value={c.id}>
                      {caminhoDaCategoria(c, categorias)}
                    </option>
                  ))}
                </select>
              )}
            </Field>
            <Button type="submit" busy={criando}>
              Criar categoria
            </Button>
          </form>
        ) : null}
      </section>

      <section className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-4">
        <h2 className="text-lg">Unidades de medida</h2>
        <p className="text-sm text-text-muted">
          As casas decimais valem a regra: peça vendida em UN não tem meia peça, carne em KG tem
          três casas.
        </p>

        {unidades.length === 0 ? (
          <p className="text-sm text-text-muted">
            Nenhuma unidade ainda. Sem ao menos uma não é possível cadastrar produto.
          </p>
        ) : (
          <ul className="flex flex-wrap gap-2">
            {unidades.map((u) => (
              <li key={u.id}>
                <Badge tone={u.isActive ? "neutral" : "warning"}>
                  <span className="font-mono">{u.code}</span> — {u.name} ({u.decimals} casas)
                </Badge>
              </li>
            ))}
          </ul>
        )}

        {podeGerenciar ? (
          <form
            action={acaoUnidade}
            className="flex flex-wrap items-end gap-3 border-t border-border pt-3"
          >
            <Field
              label="Sigla"
              name="code"
              mono
              required
              maxLength={6}
              error={estadoUnidade.campos?.code}
              className="w-24"
            />
            <Field
              label="Nome"
              name="name"
              required
              error={estadoUnidade.campos?.name}
              className="w-56"
            />
            <Field
              label="Casas decimais"
              name="decimals"
              type="number"
              min={0}
              max={6}
              defaultValue="0"
              error={estadoUnidade.campos?.decimals}
              className="w-32"
            />
            <Button type="submit" busy={criandoUnidade}>
              Criar unidade
            </Button>
          </form>
        ) : null}
      </section>
    </div>
  );
}
