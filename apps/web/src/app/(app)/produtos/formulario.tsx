"use client";

import Link from "next/link";
import { useActionState, useState } from "react";
import { Aviso, Button, Field } from "../../../ui";
import { ESTADO_INICIAL, comChave, type EstadoDeFormulario } from "../../../lib/formulario";
import {
  ORIGENS,
  caminhoDaCategoria,
  type CategoriaNaArvore,
  type ProdutoDetalhe,
  type UnidadeDoProduto,
  type UnidadeResumo,
} from "./tipos";

/**
 * Ficha do produto.
 *
 * Os campos fiscais aparecem desde ja, e nao na Fase 11: descobrir la que o NCM
 * nunca foi coletado significaria revisitar o cadastro inteiro do cliente - e
 * NCM errado e multa, nao aviso.
 */
export function FormularioDeProduto({
  produto,
  categorias,
  unidades,
  acao,
}: {
  readonly produto?: ProdutoDetalhe;
  readonly categorias: readonly CategoriaNaArvore[];
  readonly unidades: readonly UnidadeResumo[];
  readonly acao: (anterior: EstadoDeFormulario, dados: FormData) => Promise<EstadoDeFormulario>;
}) {
  const [estado, enviar, enviando] = useActionState(acao, ESTADO_INICIAL);
  const edicao = produto !== undefined;
  // `comChave` e nao o indice: a linha e campo NAO controlado, e com
  // `key={indice}` remover a do meio deixa na tela o que a pessoa digitou na
  // linha seguinte - e o servico substitui a lista inteira, entao a unidade
  // apagada nao e a que ela removeu. Ver lib/formulario.ts.
  const [alternativas, definirAlternativas] = useState<
    readonly (UnidadeDoProduto & { readonly chave: string })[]
  >(() => (produto?.units ?? []).map((u) => comChave(u)));

  return (
    <form action={enviar} className="flex flex-col gap-6">
      <Aviso estado={estado} />
      {edicao ? <input type="hidden" name="productId" value={produto.id} /> : null}

      <section className="flex flex-col gap-4 rounded-lg border border-border bg-surface p-4">
        <h2 className="text-lg">Identificação</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label="Código (SKU)"
            name="sku"
            mono
            required
            defaultValue={produto?.sku ?? ""}
            hint="Único nesta empresa. É por ele que a importação reconhece o produto."
            error={estado.campos?.sku}
          />
          <Field
            label="Código de barras"
            name="barcode"
            mono
            defaultValue={produto?.barcode ?? ""}
            hint="GTIN-8, 12, 13 ou 14. O dígito verificador é conferido."
            error={estado.campos?.barcode}
          />
        </div>
        <Field
          label="Nome"
          name="name"
          required
          defaultValue={produto?.name ?? ""}
          error={estado.campos?.name}
        />
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Tipo" error={estado.campos?.kind}>
            {(controle) => (
              <select
                {...controle}
                name="kind"
                defaultValue={produto?.kind ?? "product"}
                className="min-h-11 w-full rounded-md border border-border-control bg-surface px-3"
              >
                <option value="product">Produto</option>
                <option value="service">Serviço</option>
              </select>
            )}
          </Field>
          <Field label="Categoria" error={estado.campos?.categoryId}>
            {(controle) => (
              <select
                {...controle}
                name="categoryId"
                defaultValue={produto?.categoryId ?? ""}
                className="min-h-11 w-full rounded-md border border-border-control bg-surface px-3"
              >
                <option value="">Sem categoria</option>
                {categorias.map((c) => (
                  <option key={c.id} value={c.id}>
                    {caminhoDaCategoria(c, categorias)}
                  </option>
                ))}
              </select>
            )}
          </Field>
          <Field label="Unidade" required error={estado.campos?.unitId}>
            {(controle) => (
              <select
                {...controle}
                name="unitId"
                defaultValue={produto?.unitId ?? unidades[0]?.id ?? ""}
                className="min-h-11 w-full rounded-md border border-border-control bg-surface px-3"
              >
                {unidades.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.code} — {u.name}
                  </option>
                ))}
              </select>
            )}
          </Field>
        </div>
        <Field label="Descrição" error={estado.campos?.description}>
          {(controle) => (
            <textarea
              {...controle}
              name="description"
              rows={3}
              defaultValue={produto?.description ?? ""}
              className="w-full rounded-md border border-border-control bg-surface p-3"
            />
          )}
        </Field>
      </section>

      <section className="flex flex-col gap-4 rounded-lg border border-border bg-surface p-4">
        <h2 className="text-lg">Preços</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          {/* Ponto, e nao virgula: o valor viaja como decimal exato ate o banco,
              e converter formato aqui abriria espaco para "1.234,56" virar
              1,234. A dica diz isso antes de a pessoa digitar. */}
          <Field
            label="Preço de custo"
            name="costPrice"
            inputMode="decimal"
            defaultValue={produto?.costPrice ?? ""}
            hint="Use ponto: 19.90"
            error={estado.campos?.costPrice}
          />
          <Field
            label="Preço de venda"
            name="salePrice"
            inputMode="decimal"
            defaultValue={produto?.salePrice ?? ""}
            hint="Use ponto: 19.90"
            error={estado.campos?.salePrice}
          />
        </div>
      </section>

      <section className="flex flex-col gap-4 rounded-lg border border-border bg-surface p-4">
        <h2 className="text-lg">Fiscal</h2>
        <p className="text-sm text-text-muted">
          Preenchido agora e usado quando o módulo fiscal entrar. NCM errado é multa, não aviso.
        </p>
        <div className="grid gap-4 sm:grid-cols-3">
          <Field
            label="NCM"
            name="ncm"
            mono
            maxLength={10}
            defaultValue={produto?.ncm ?? ""}
            hint="8 dígitos"
            error={estado.campos?.ncm}
          />
          <Field
            label="CEST"
            name="cest"
            mono
            maxLength={9}
            defaultValue={produto?.cest ?? ""}
            hint="7 dígitos"
            error={estado.campos?.cest}
          />
          <Field label="Origem" error={estado.campos?.taxOrigin}>
            {(controle) => (
              <select
                {...controle}
                name="taxOrigin"
                defaultValue={produto?.taxOrigin ?? ""}
                className="min-h-11 w-full rounded-md border border-border-control bg-surface px-3"
              >
                <option value="">Não informada</option>
                {ORIGENS.map((o) => (
                  <option key={o.valor} value={o.valor}>
                    {o.rotulo}
                  </option>
                ))}
              </select>
            )}
          </Field>
        </div>
      </section>

      <section className="flex flex-col gap-4 rounded-lg border border-border bg-surface p-4">
        <h2 className="text-lg">Peso e dimensões</h2>
        <p className="text-sm text-text-muted">
          Em quilo e em centímetro. Entram no frete e na nota.
        </p>
        <div className="grid gap-4 sm:grid-cols-5">
          <Field
            label="Peso líquido (kg)"
            name="netWeight"
            inputMode="decimal"
            defaultValue={produto?.netWeight ?? ""}
          />
          <Field
            label="Peso bruto (kg)"
            name="grossWeight"
            inputMode="decimal"
            defaultValue={produto?.grossWeight ?? ""}
          />
          <Field
            label="Largura (cm)"
            name="width"
            inputMode="decimal"
            defaultValue={produto?.width ?? ""}
          />
          <Field
            label="Altura (cm)"
            name="height"
            inputMode="decimal"
            defaultValue={produto?.height ?? ""}
          />
          <Field
            label="Profundidade (cm)"
            name="depthCm"
            inputMode="decimal"
            defaultValue={produto?.depthCm ?? ""}
          />
        </div>
      </section>

      <section className="flex flex-col gap-4 rounded-lg border border-border bg-surface p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg">Outras unidades</h2>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() =>
              definirAlternativas([
                ...alternativas,
                comChave({ unitId: "", factor: "", barcode: null }),
              ])
            }
          >
            Adicionar unidade
          </Button>
        </div>
        {/* Por produto, e nao global: "caixa" nao tem quantidade fixa - a de
            refrigerante tem 12 e a de cerveja tem 24. */}
        <p className="text-sm text-text-muted">
          Quantas unidades base cabem em uma desta. Caixa com 12: fator 12.
        </p>

        {alternativas.length === 0 ? (
          <p className="text-sm text-text-muted">Este produto é vendido só na unidade base.</p>
        ) : null}

        {alternativas.map((u, i) => (
          <fieldset
            key={u.chave}
            className="grid gap-3 rounded-md border border-border p-3 sm:grid-cols-4"
          >
            <legend className="px-1 text-sm text-text-muted">Unidade {i + 1}</legend>
            <Field label="Unidade" error={estado.campos?.[`units.${i}.unitId`]}>
              {(controle) => (
                <select
                  {...controle}
                  name="units.unitId"
                  defaultValue={u.unitId}
                  className="min-h-11 w-full rounded-md border border-border-control bg-surface px-3"
                >
                  <option value="">Escolha</option>
                  {unidades.map((op) => (
                    <option key={op.id} value={op.id}>
                      {op.code} — {op.name}
                    </option>
                  ))}
                </select>
              )}
            </Field>
            <Field
              label="Fator"
              name="units.factor"
              inputMode="decimal"
              defaultValue={u.factor}
              error={estado.campos?.[`units.${i}.factor`]}
            />
            <Field
              label="Código de barras"
              name="units.barcode"
              mono
              defaultValue={u.barcode ?? ""}
              error={estado.campos?.[`units.${i}.barcode`]}
            />
            <div className="flex items-end">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => definirAlternativas(alternativas.filter((_, j) => j !== i))}
              >
                Remover
              </Button>
            </div>
          </fieldset>
        ))}
      </section>

      {edicao ? (
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            name="isActive"
            defaultChecked={produto.isActive}
            className="size-4 rounded-sm border border-border-control accent-primary"
          />
          Ativo
        </label>
      ) : null}

      <div className="flex flex-wrap gap-3">
        <Button type="submit" busy={enviando}>
          {edicao ? "Salvar" : "Cadastrar"}
        </Button>
        <Link
          href="/produtos"
          className="inline-flex min-h-11 items-center rounded-md border border-border-control px-4 hover:bg-background"
        >
          Cancelar
        </Link>
      </div>
    </form>
  );
}
