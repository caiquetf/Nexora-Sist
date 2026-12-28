"use client";

import Link from "next/link";
import { useActionState, useState } from "react";
import { Aviso, Badge, Button, Field } from "../../../ui";
import { ESTADO_INICIAL, comChave, type EstadoDeFormulario } from "../../../lib/formulario";
import { CamposDePreco } from "./campos-de-preco";
import {
  ORIGENS,
  caminhoDaCategoria,
  type Atributo,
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
  modelo,
  copia,
  categorias,
  unidades,
  atributos = [],
  acao,
}: {
  readonly produto?: ProdutoDetalhe;
  /**
   * Nova variacao: a ficha nasce copiada deste produto, menos codigo e codigo
   * de barras, e ligada ao principal da familia dele.
   */
  readonly modelo?: ProdutoDetalhe;
  /**
   * Copia: produto novo e independente (nao entra na familia do copiado), com a
   * ficha inteira igual. Codigo, codigo de barras e os codigos de barras das
   * unidades alternativas ficam em branco - sao o que nao pode repetir.
   */
  readonly copia?: ProdutoDetalhe;
  readonly categorias: readonly CategoriaNaArvore[];
  readonly unidades: readonly UnidadeResumo[];
  readonly atributos?: readonly Atributo[];
  readonly acao: (anterior: EstadoDeFormulario, dados: FormData) => Promise<EstadoDeFormulario>;
}) {
  const [estado, enviar, enviando] = useActionState(acao, ESTADO_INICIAL);
  const edicao = produto !== undefined;
  // O que preenche os campos: o proprio produto na edicao, o modelo na nova
  // variacao. Codigo e codigo de barras nunca vem do modelo - sao o que
  // distingue uma variacao da outra, e copia-los so geraria a recusa por
  // codigo repetido no fim do formulario.
  const base = produto ?? modelo ?? copia;
  const principal = produto ? produto.variantOf : modelo ? (modelo.variantOf ?? modelo.id) : null;
  const valorAtual = (attributeId: string) =>
    base?.attributes.find((a) => a.attributeId === attributeId)?.value ?? "";
  // Atributo desativado so aparece se o produto ja tem valor nele: sumir com
  // ele da ficha apagaria o valor na proxima gravacao, sem ninguem pedir.
  const atributosNaFicha = atributos.filter((a) => a.isActive || valorAtual(a.id) !== "");
  // `comChave` e nao o indice: a linha e campo NAO controlado, e com
  // `key={indice}` remover a do meio deixa na tela o que a pessoa digitou na
  // linha seguinte - e o servico substitui a lista inteira, entao a unidade
  // apagada nao e a que ela removeu. Ver lib/formulario.ts.
  const [alternativas, definirAlternativas] = useState<
    readonly (UnidadeDoProduto & { readonly chave: string })[]
  >(() => (base?.units ?? []).map((u) => comChave(produto ? u : { ...u, barcode: null })));

  return (
    <form action={enviar} className="flex flex-col gap-6">
      <Aviso estado={estado} />
      {edicao ? <input type="hidden" name="productId" value={produto.id} /> : null}
      {/* Enviado sempre, inclusive vazio na edicao: o vazio diz "nao e
          variacao", e omitir o campo deixaria o vinculo como estava. */}
      <input type="hidden" name="variantOf" value={principal ?? ""} />
      {modelo ? (
        <p className="rounded-md border border-border bg-background p-3 text-sm">
          Nova variação de <strong>{modelo.name}</strong>. Mude o que distingue esta variação (o
          tamanho, por exemplo) e o preço; o código é gerado sozinho.
        </p>
      ) : null}

      <section className="flex flex-col gap-4 rounded-lg border border-border bg-surface p-4">
        <h2 className="text-lg">Identificação</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label="Código (SKU)"
            name="sku"
            mono
            // Na criacao, em branco o sistema numera (o proximo numero da
            // loja). Na edicao continua obrigatorio: vazio apagaria o codigo.
            required={produto !== undefined}
            defaultValue={produto?.sku ?? ""}
            hint={
              produto
                ? "Único nesta empresa. É por ele que a importação reconhece o produto."
                : "Deixe em branco e o sistema numera sozinho."
            }
            error={estado.campos?.sku}
          />
          <Field
            label="Código de barras"
            name="barcode"
            mono
            defaultValue={produto?.barcode ?? ""}
            hint={
              produto
                ? "GTIN-8, 12, 13 ou 14. O dígito verificador é conferido."
                : "O de fábrica, se tiver. Em branco, o sistema gera o da loja (1000000…)."
            }
            error={estado.campos?.barcode}
          />
        </div>
        <div className="grid gap-4 sm:grid-cols-[2fr_1fr]">
          <Field
            label="Nome"
            name="name"
            required
            defaultValue={base?.name ?? ""}
            error={estado.campos?.name}
          />
          <Field
            label="Nome na etiqueta"
            name="labelName"
            maxLength={30}
            defaultValue={base?.labelName ?? ""}
            hint="Abreviado, até 30 letras. Em branco, sai o nome."
            error={estado.campos?.labelName}
          />
        </div>
        <div className="grid gap-4 sm:grid-cols-[2fr_1fr]">
          <span className="hidden sm:block" />
          <Field
            label="Tipo de etiqueta"
            error={estado.campos?.labelModel}
            hint="A de roupa sai com o tamanho (característica Tamanho)."
          >
            {(controle) => (
              <select
                {...controle}
                name="labelModel"
                defaultValue={base?.labelModel ?? "produto"}
                className="min-h-11 w-full rounded-md border border-border-control bg-surface px-3"
              >
                <option value="produto">Produto</option>
                <option value="roupa">Roupa (com tamanho)</option>
              </select>
            )}
          </Field>
        </div>
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Tipo" error={estado.campos?.kind}>
            {(controle) => (
              <select
                {...controle}
                name="kind"
                defaultValue={base?.kind ?? "product"}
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
                defaultValue={base?.categoryId ?? ""}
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
                defaultValue={base?.unitId ?? unidadePadrao(unidades)}
                className="min-h-11 w-full rounded-md border border-border-control bg-surface px-3"
              >
                {unidadesDaEscolha(unidades, base?.unitId).map((u) => (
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
              defaultValue={base?.description ?? ""}
              className="w-full rounded-md border border-border-control bg-surface p-3"
            />
          )}
        </Field>
      </section>

      {atributosNaFicha.length > 0 ? (
        <section className="flex flex-col gap-4 rounded-lg border border-border bg-surface p-4">
          <h2 className="text-lg">Características</h2>
          <p className="text-sm text-text-muted">
            Escolha da lista ou digite um valor novo: ele passa a valer para os outros produtos
            também. Em branco, o produto fica sem aquela característica.
          </p>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {atributosNaFicha.map((a, i) => (
              <div key={a.id}>
                <input type="hidden" name="attributes.attributeId" value={a.id} />
                {/* Lista de sugestoes, e nao `<select>`: o santo que ainda nao
                    esta cadastrado entra aqui mesmo, sem largar a ficha pela
                    metade para cadastra-lo noutra tela. */}
                <Field
                  label={a.name}
                  name="attributes.value"
                  list={`atributo-${a.id}`}
                  defaultValue={valorAtual(a.id)}
                  error={estado.campos?.[`attributes.${i}.value`]}
                />
                <datalist id={`atributo-${a.id}`}>
                  {a.values
                    .filter((v) => v.isActive)
                    .map((v) => (
                      <option key={v.id} value={v.value} />
                    ))}
                </datalist>
              </div>
            ))}
          </div>
        </section>
      ) : null}

      <section className="flex flex-col gap-4 rounded-lg border border-border bg-surface p-4">
        <h2 className="text-lg">Preços</h2>
        <CamposDePreco
          purchasePrice={base?.purchasePrice}
          costExtraPercent={base?.costExtraPercent}
          costPrice={base?.costPrice}
          salePrice={base?.salePrice}
          erros={estado.campos}
        />
        {/* O teto do produto vale para todos, dono inclusive: o cigarro e a
            vela de sete dias tem margem de centavos, e o limite da pessoa nao
            sabe disso. */}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Desconto máximo neste produto">
            {(controle) => (
              <select
                {...controle}
                name="maxDiscountKind"
                defaultValue={
                  base?.maxDiscountPercent ? "percent" : base?.maxDiscountAmount ? "amount" : ""
                }
                className="min-h-11 w-full rounded-md border border-border-control bg-surface px-3"
              >
                <option value="">Sem limite próprio (vale o da pessoa)</option>
                <option value="percent">Em percentual</option>
                <option value="amount">Em reais por unidade</option>
              </select>
            )}
          </Field>
          <Field
            label="Valor do desconto máximo"
            name="maxDiscountValue"
            inputMode="decimal"
            defaultValue={base?.maxDiscountPercent ?? base?.maxDiscountAmount ?? ""}
            hint="Ex.: 10 (%) ou 15.00 (R$ por unidade). Use ponto."
            error={estado.campos?.maxDiscountPercent ?? estado.campos?.maxDiscountAmount}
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
            defaultValue={base?.ncm ?? ""}
            hint="8 dígitos"
            error={estado.campos?.ncm}
          />
          <Field
            label="CEST"
            name="cest"
            mono
            maxLength={9}
            defaultValue={base?.cest ?? ""}
            hint="7 dígitos"
            error={estado.campos?.cest}
          />
          <Field label="Origem" error={estado.campos?.taxOrigin}>
            {(controle) => (
              <select
                {...controle}
                name="taxOrigin"
                defaultValue={base?.taxOrigin ?? ""}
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
            defaultValue={base?.netWeight ?? ""}
          />
          <Field
            label="Peso bruto (kg)"
            name="grossWeight"
            inputMode="decimal"
            defaultValue={base?.grossWeight ?? ""}
          />
          <Field
            label="Largura (cm)"
            name="width"
            inputMode="decimal"
            defaultValue={base?.width ?? ""}
          />
          <Field
            label="Altura (cm)"
            name="height"
            inputMode="decimal"
            defaultValue={base?.height ?? ""}
          />
          <Field
            label="Profundidade (cm)"
            name="depthCm"
            inputMode="decimal"
            defaultValue={base?.depthCm ?? ""}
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

      {edicao ? <FamiliaDeVariacoes produto={produto} /> : null}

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

/**
 * As variacoes da mesma peca: "Imagem Aparecida" em 20, 30 e 40 cm.
 *
 * Cada uma e um produto inteiro - codigo, preco e saldo proprios -, e e assim
 * que Estoque, Vendas e PDV as tratam. Aqui so se mostra que sao a mesma peca
 * e se oferece o atalho para cadastrar mais uma ja preenchida.
 */
function FamiliaDeVariacoes({ produto }: { readonly produto: ProdutoDetalhe }) {
  return (
    <section className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg">Variações</h2>
        <Link
          href={`/produtos/novo?de=${produto.id}`}
          className="inline-flex min-h-9 items-center rounded-md border border-border-control px-3 text-sm font-semibold hover:bg-background"
        >
          Nova variação
        </Link>
      </div>
      {produto.variants.length === 0 ? (
        <p className="text-sm text-text-muted">
          Este produto não tem variações. Use &quot;Nova variação&quot; para cadastrar a mesma peça
          em outro tamanho ou acabamento, com código, preço e estoque próprios.
        </p>
      ) : (
        <ul className="flex flex-col">
          {produto.variants.map((v) => (
            <li
              key={v.id}
              className="flex flex-wrap items-center gap-2 border-b border-border py-2 last:border-0"
            >
              <span className="font-mono text-xs">{v.sku}</span>
              {v.id === produto.id ? (
                <span className="font-medium">{v.name}</span>
              ) : (
                <Link href={`/produtos/${v.id}`} className="font-medium hover:underline">
                  {v.name}
                </Link>
              )}
              {v.isMain ? <Badge tone="info">principal</Badge> : null}
              {v.id === produto.id ? <Badge tone="neutral">esta</Badge> : null}
              {v.isActive ? null : <Badge tone="warning">inativo</Badge>}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/**
 * A unidade que o produto novo ja traz marcada: "UN", que a loja usa em quase
 * tudo. A lista vem em ordem de codigo, e sem isto a primeira seria "CM" - e
 * a vela entraria vendida por centimetro sem ninguem reparar.
 */
function unidadePadrao(unidades: readonly UnidadeResumo[]): string {
  const ativas = unidades.filter((u) => u.isActive);
  return (ativas.find((u) => u.code.toUpperCase() === "UN") ?? ativas[0])?.id ?? "";
}

/**
 * As unidades oferecidas: as ativas, e a que o produto JA tem mesmo que
 * desativada. A loja recebe dezesseis prontas e desliga as que nao usa; sem
 * a segunda metade, o produto antigo numa unidade desligada abriria com o
 * campo vazio e, obrigatorio, travaria o salvar sem dizer o que falta.
 */
function unidadesDaEscolha(
  unidades: readonly UnidadeResumo[],
  atual: string | undefined,
): readonly UnidadeResumo[] {
  return unidades.filter((u) => u.isActive || u.id === atual);
}
