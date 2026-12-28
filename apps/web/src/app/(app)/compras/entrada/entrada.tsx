"use client";

import Link from "next/link";
import { useRef, useState, useTransition, type FormEvent } from "react";
import { Button } from "../../../../ui";
import { comChave } from "../../../../lib/formulario";
import { incluirNaFila } from "../../produtos/etiquetas/acoes";
import type { ParaAFila } from "../../produtos/etiquetas/tipos";
import { custoDaCompra, markupDe, vendaPeloMarkup } from "../../produtos/precos";
import {
  buscarProdutosDaNota,
  lancarNota,
  reconhecerNfe,
  type CorpoDaNota,
  type ProdutoDaNota,
  type ResultadoDoLancamento,
} from "./acoes";
import { precoLiquido, reais, somar, totalDaLinha, totalDaNota } from "./contas";
import { NfeInvalida, lerNfe } from "./nfe";

interface Opcao {
  readonly id: string;
  readonly rotulo: string;
}

/** Uma linha da nota, ja ligada a um produto da loja. */
interface Linha {
  readonly chave: string;
  readonly produto: ProdutoDaNota;
  /** O codigo do produto na nota do fornecedor, quando veio do XML. */
  readonly codigoDoFornecedor: string;
  readonly descricaoDaNota: string;
  readonly quantidade: string;
  readonly preco: string;
  readonly desconto: string;
  /** O preco de venda: comeca no de hoje, e quem lanca pode mudar. */
  readonly venda: string;
  /** O markup digitado, enquanto e digitado; vazio = calcular da venda. */
  readonly markup: string | null;
}

/** Item do XML que ainda nao tem produto da loja. */
interface Pendente {
  readonly chave: string;
  readonly codigo: string;
  readonly ean: string | null;
  readonly descricao: string;
  readonly unidade: string;
  readonly quantidade: string;
  readonly preco: string;
  readonly desconto: string;
}

interface Cabecalho {
  supplierId: string;
  fornecedorDaNota: string;
  invoiceNumber: string;
  invoiceSeries: string;
  invoiceKey: string;
  receivedAt: string;
  branchId: string;
  warehouseId: string;
  freight: string;
  insurance: string;
  otherCosts: string;
  discount: string;
  generatePayable: boolean;
  paymentTerms: string;
  notes: string;
}

const CAMPO = "min-h-11 rounded-md border border-border-control bg-surface px-3";
const NUMERO = `${CAMPO} w-24 text-right tabular-nums`;

/** O custo que a ficha do produto vai calcular com o preco desta nota. */
function custoNovo(l: Linha): string {
  return custoDaCompra(
    precoLiquido(l.quantidade, l.preco, l.desconto),
    l.produto.costExtraPercent ?? "",
  );
}

function markupDaLinha(l: Linha): string {
  return l.markup ?? markupDe(custoNovo(l), l.venda);
}

/**
 * A entrada por nota, no jeito do sistema que a loja ja usa: os dados da nota
 * em cima, os itens embaixo com o preco anterior ao lado do atual, e o preco de
 * venda ajustado ali mesmo pelo markup.
 *
 * O XML da NF-e preenche tudo: o fornecedor pelo CNPJ, cada item pelo codigo
 * do fornecedor ja ligado numa nota anterior ou pelo codigo de barras. O que
 * nao for reconhecido fica PENDENTE, e a nota so confirma depois que cada um
 * for ligado a um produto - nunca por aproximacao de nome, porque dar entrada
 * no produto errado e estoque errado nos dois.
 */
export function EntradaPorNota({
  fornecedores,
  depositos,
  filiais,
  hoje,
  podeMudarVenda,
  podeEtiquetar = false,
}: {
  readonly fornecedores: readonly Opcao[];
  readonly depositos: readonly Opcao[];
  readonly filiais: readonly Opcao[];
  readonly hoje: string;
  readonly podeMudarVenda: boolean;
  /** Pode mandar os itens para a fila de etiquetas (registry.product.manage). */
  readonly podeEtiquetar?: boolean;
}) {
  const vazio = (): Cabecalho => ({
    supplierId: "",
    fornecedorDaNota: "",
    invoiceNumber: "",
    invoiceSeries: "",
    invoiceKey: "",
    receivedAt: hoje,
    branchId: filiais[0]?.id ?? "",
    warehouseId: depositos[0]?.id ?? "",
    freight: "",
    insurance: "",
    otherCosts: "",
    discount: "",
    generatePayable: false,
    paymentTerms: "",
    notes: "",
  });
  const [cab, setCab] = useState<Cabecalho>(vazio);
  const [linhas, setLinhas] = useState<readonly Linha[]>([]);
  const [etiquetas, setEtiquetas] = useState<{ ok: boolean; texto: string } | null>(null);
  const [etiquetando, etiquetar] = useTransition();
  const [pendentes, setPendentes] = useState<readonly Pendente[]>([]);
  const [opcoesDeFornecedor, setOpcoesDeFornecedor] = useState(fornecedores);
  const [mensagem, setMensagem] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [resultado, setResultado] = useState<Extract<ResultadoDoLancamento, { ok: true }> | null>(
    null,
  );
  const arquivo = useRef<HTMLInputElement>(null);

  const muda = <K extends keyof Cabecalho>(campo: K, valor: Cabecalho[K]) =>
    setCab((c) => ({ ...c, [campo]: valor }));
  const mudaLinha = (chave: string, campos: Partial<Linha>) =>
    setLinhas((ls) => ls.map((l) => (l.chave === chave ? { ...l, ...campos } : l)));

  const novaLinha = (produto: ProdutoDaNota, daNota?: Pendente): Linha =>
    comChave({
      produto,
      codigoDoFornecedor: daNota?.codigo ?? "",
      descricaoDaNota: daNota?.descricao ?? "",
      quantidade: daNota?.quantidade ?? "1",
      preco: daNota?.preco ?? produto.purchasePrice ?? "",
      desconto: daNota?.desconto ?? "",
      venda: produto.salePrice ?? "",
      markup: null,
    });

  async function importar(file: File) {
    setErro(null);
    setMensagem(null);
    let nota;
    try {
      nota = lerNfe(await file.text());
    } catch (e) {
      setErro(e instanceof NfeInvalida ? e.message : "Não consegui ler o arquivo.");
      return;
    }
    const reconhecido = await reconhecerNfe(
      nota.emitente.documento,
      nota.itens.map((i) => ({ codigo: i.codigo, ean: i.ean })),
    );
    const novas: Linha[] = [];
    const semProduto: Pendente[] = [];
    nota.itens.forEach((i, n) => {
      const p: Pendente = comChave({
        codigo: i.codigo,
        ean: i.ean,
        descricao: i.descricao,
        unidade: i.unidade,
        quantidade: i.quantidade,
        preco: i.precoUnitario,
        desconto: i.desconto === "0" ? "" : i.desconto,
      });
      const produto = reconhecido.produtos[n];
      if (produto) novas.push(novaLinha(produto, p));
      else semProduto.push(p);
    });
    if (
      reconhecido.fornecedorId &&
      !opcoesDeFornecedor.some((f) => f.id === reconhecido.fornecedorId)
    ) {
      setOpcoesDeFornecedor((o) => [
        { id: reconhecido.fornecedorId!, rotulo: nota.emitente.nome },
        ...o,
      ]);
    }
    setCab((c) => ({
      ...c,
      supplierId: reconhecido.fornecedorId ?? "",
      fornecedorDaNota: `${nota.emitente.nome} — ${nota.emitente.documento}`,
      invoiceNumber: nota.numero,
      invoiceSeries: nota.serie ?? "",
      invoiceKey: nota.chave ?? "",
      receivedAt: nota.emissao ?? c.receivedAt,
      freight: nota.frete === "0" ? "" : nota.frete,
      insurance: nota.seguro === "0" ? "" : nota.seguro,
      otherCosts: nota.outras === "0" ? "" : nota.outras,
      // O desconto de cada item ja vai na linha; o do rodape e o que sobra.
      discount: "",
    }));
    setLinhas(novas);
    setPendentes(semProduto);
    setMensagem(
      `Nota ${nota.numero} lida: ${nota.itens.length} itens, ${novas.length} reconhecidos` +
        (semProduto.length ? `, ${semProduto.length} para ligar a um produto.` : ".") +
        (reconhecido.fornecedorId
          ? ""
          : " O fornecedor não foi encontrado pelo CNPJ: escolha na lista ou cadastre-o."),
    );
  }

  const produtos = somar(linhas.map((l) => totalDaLinha(l.quantidade, l.preco, l.desconto)));
  const total = totalDaNota(produtos, {
    frete: cab.freight,
    seguro: cab.insurance,
    outras: cab.otherCosts,
    desconto: cab.discount,
  });
  const pecas = somar(linhas.map((l) => l.quantidade));

  async function confirmar(e: FormEvent) {
    e.preventDefault();
    setErro(null);
    if (!cab.supplierId) return setErro("Escolha o fornecedor.");
    if (pendentes.length > 0) {
      return setErro("Ligue cada item pendente a um produto antes de confirmar.");
    }
    if (linhas.length === 0) return setErro("Inclua ao menos um item.");
    setEnviando(true);
    const corpo: CorpoDaNota = {
      branchId: cab.branchId,
      supplierId: cab.supplierId,
      warehouseId: cab.warehouseId,
      invoiceNumber: cab.invoiceNumber,
      invoiceSeries: cab.invoiceSeries,
      invoiceKey: cab.invoiceKey,
      receivedAt: cab.receivedAt,
      freight: cab.freight,
      insurance: cab.insurance,
      otherCosts: cab.otherCosts,
      discount: cab.discount,
      generatePayable: cab.generatePayable,
      paymentTerms: cab.generatePayable ? cab.paymentTerms : "",
      notes: cab.notes,
      items: linhas.map((l) => ({
        productId: l.produto.id,
        quantity: l.quantidade.trim(),
        unitPrice: l.preco.trim(),
        discount: l.desconto.trim(),
        supplierCode: l.codigoDoFornecedor,
        // So o que mudou: mandar a venda de hoje de volta pediria a permissao
        // de editar produto a quem so quer dar entrada na nota.
        salePrice:
          podeMudarVenda && l.venda.trim() && l.venda.trim() !== (l.produto.salePrice ?? "")
            ? l.venda.trim()
            : "",
      })),
    };
    const r = await lancarNota(corpo);
    setEnviando(false);
    if (r.ok) {
      setResultado(r);
      return;
    }
    const detalhes = Object.values(r.campos ?? {});
    setErro(detalhes.length ? `${r.mensagem} ${detalhes.join(" ")}` : r.mensagem);
  }

  if (resultado) {
    return (
      <section
        role="status"
        className="flex flex-col gap-3 rounded-lg border border-success bg-surface p-4"
      >
        <h2 className="text-lg text-success">Entrada lançada.</h2>
        <p>
          Recebimento <strong className="font-mono">{resultado.recebimento}</strong>: a mercadoria
          entrou no estoque e os preços dos produtos foram atualizados.
        </p>
        {resultado.avisos.map((a) => (
          <p key={a} role="alert" className="text-warning">
            {a}
          </p>
        ))}
        {etiquetas ? (
          <p role={etiquetas.ok ? "status" : "alert"} className={etiquetas.ok ? "" : "text-danger"}>
            {etiquetas.texto}{" "}
            {etiquetas.ok ? (
              <Link href="/produtos/etiquetas" className="font-semibold underline">
                Ir para Etiquetas
              </Link>
            ) : null}
          </p>
        ) : null}
        <div className="flex flex-wrap gap-2">
          {podeEtiquetar && !etiquetas?.ok ? (
            <Button
              type="button"
              variant="secondary"
              disabled={etiquetando}
              busy={etiquetando}
              onClick={() =>
                etiquetar(async () => {
                  const itens = paraAFila(linhas);
                  const r = await incluirNaFila(itens);
                  const total = itens.reduce((n, i) => n + i.quantity, 0);
                  setEtiquetas(
                    r.ok
                      ? { ok: true, texto: `${total} etiqueta${total > 1 ? "s" : ""} na fila.` }
                      : { ok: false, texto: r.mensagem },
                  );
                })
              }
            >
              Mandar para etiquetas
            </Button>
          ) : null}
          <Button
            type="button"
            onClick={() => {
              setEtiquetas(null);
              setResultado(null);
              setLinhas([]);
              setPendentes([]);
              setMensagem(null);
              setCab(vazio());
            }}
          >
            Lançar outra nota
          </Button>
          <Link
            href={`/compras/${resultado.orderId}`}
            className="inline-flex min-h-11 items-center rounded-md border border-border-control px-4 font-semibold hover:bg-background"
          >
            Ver a compra
          </Link>
        </div>
      </section>
    );
  }

  return (
    <form onSubmit={confirmar} className="flex flex-col gap-5">
      <section className="flex flex-col gap-4 rounded-lg border border-border bg-surface p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg">Dados da nota</h2>
          <div>
            <input
              ref={arquivo}
              type="file"
              accept=".xml,text/xml,application/xml"
              aria-label="Arquivo XML da nota"
              className="sr-only"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void importar(f);
                e.target.value = "";
              }}
            />
            <Button type="button" variant="secondary" onClick={() => arquivo.current?.click()}>
              Importar XML da nota
            </Button>
          </div>
        </div>
        {mensagem ? (
          <p role="status" className="text-sm">
            {mensagem}
          </p>
        ) : null}

        <div className="grid gap-3 sm:grid-cols-[2fr_1fr_1fr_1fr]">
          <div className="flex flex-col gap-1.5">
            {/* A dica fora do rotulo: dentro dele, o nome do campo para quem usa
                leitor de tela viraria "Fornecedor Na nota: ...". */}
            <label className="flex flex-col gap-1.5 text-sm font-medium">
              Fornecedor
              <select
                required
                value={cab.supplierId}
                onChange={(e) => muda("supplierId", e.target.value)}
                className={CAMPO}
              >
                <option value="">— escolha —</option>
                {opcoesDeFornecedor.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.rotulo}
                  </option>
                ))}
              </select>
            </label>
            {cab.fornecedorDaNota ? (
              <span className="text-xs text-text-muted">Na nota: {cab.fornecedorDaNota}</span>
            ) : null}
          </div>
          <label className="flex flex-col gap-1.5 text-sm font-medium">
            Número da nota
            <input
              required
              value={cab.invoiceNumber}
              onChange={(e) => muda("invoiceNumber", e.target.value)}
              className={CAMPO}
            />
          </label>
          <label className="flex flex-col gap-1.5 text-sm font-medium">
            Série
            <input
              value={cab.invoiceSeries}
              onChange={(e) => muda("invoiceSeries", e.target.value)}
              className={CAMPO}
            />
          </label>
          <label className="flex flex-col gap-1.5 text-sm font-medium">
            Data
            <input
              type="date"
              required
              value={cab.receivedAt}
              onChange={(e) => muda("receivedAt", e.target.value)}
              className={CAMPO}
            />
          </label>
        </div>

        <div className="grid gap-3 sm:grid-cols-4">
          {(
            [
              ["freight", "Frete"],
              ["insurance", "Seguro"],
              ["otherCosts", "Outras despesas (IPI, ST)"],
              ["discount", "Desconto da nota"],
            ] as const
          ).map(([campo, rotulo]) => (
            <label key={campo} className="flex flex-col gap-1.5 text-sm font-medium">
              {rotulo}
              <input
                inputMode="decimal"
                placeholder="0.00"
                value={cab[campo]}
                onChange={(e) => muda(campo, e.target.value.replace(",", "."))}
                className={CAMPO}
              />
            </label>
          ))}
        </div>

        {filiais.length > 1 || depositos.length > 1 ? (
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="flex flex-col gap-1.5 text-sm font-medium">
              Filial
              <select
                value={cab.branchId}
                onChange={(e) => muda("branchId", e.target.value)}
                className={CAMPO}
              >
                {filiais.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.rotulo}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1.5 text-sm font-medium">
              Depósito
              <select
                value={cab.warehouseId}
                onChange={(e) => muda("warehouseId", e.target.value)}
                className={CAMPO}
              >
                {depositos.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.rotulo}
                  </option>
                ))}
              </select>
            </label>
          </div>
        ) : null}
        {cab.invoiceKey ? (
          <p className="text-xs text-text-muted">
            Chave de acesso: <span className="font-mono">{cab.invoiceKey}</span>
          </p>
        ) : null}
      </section>

      {pendentes.length > 0 ? (
        <section
          aria-label="Itens para ligar a um produto"
          className="flex flex-col gap-3 rounded-lg border border-warning bg-surface p-4"
        >
          <h2 className="text-lg">Itens da nota sem produto ({pendentes.length})</h2>
          <p className="text-sm text-text-muted">
            Procure o produto da loja de cada item. Ligado uma vez, a próxima nota deste fornecedor
            já chega reconhecida. Se o produto ainda não existe,{" "}
            <Link
              href="/produtos/novo"
              target="_blank"
              className="font-semibold text-primary underline"
            >
              cadastre-o numa nova aba
            </Link>{" "}
            e procure de novo aqui.
          </p>
          {pendentes.map((p) => (
            <PendenteDaNota
              key={p.chave}
              pendente={p}
              aoLigar={(produto) => {
                setPendentes((ps) => ps.filter((x) => x.chave !== p.chave));
                setLinhas((ls) => [...ls, novaLinha(produto, p)]);
              }}
            />
          ))}
        </section>
      ) : null}

      <section className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-4">
        <h2 className="text-lg">Produtos da nota</h2>
        <IncluirItem aoEscolher={(produto) => setLinhas((ls) => [...ls, novaLinha(produto)])} />

        {linhas.length === 0 ? (
          <p className="text-sm text-text-muted">
            Nenhum item ainda. Importe o XML ou inclua acima.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[60rem] text-sm">
              <thead>
                <tr className="border-b border-border text-left text-text-muted">
                  <th className="py-2 pr-2">Produto</th>
                  <th className="px-2">Qtde</th>
                  <th className="px-2">Vl. unitário</th>
                  <th className="px-2">Desconto</th>
                  <th className="px-2 text-right">Total</th>
                  <th className="px-2">Compra / custo</th>
                  <th className="px-2">Markup %</th>
                  <th className="px-2">Venda</th>
                  <th className="pl-2">
                    <span className="sr-only">Remover</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {linhas.map((l) => {
                  const custo = custoNovo(l);
                  const nome = l.produto.name;
                  return (
                    <tr
                      key={l.chave}
                      aria-label={nome}
                      className="border-b border-border align-top"
                    >
                      <td className="py-2 pr-2">
                        <div className="font-medium">{nome}</div>
                        <div className="font-mono text-xs text-text-muted">
                          {l.produto.sku}
                          {l.codigoDoFornecedor ? ` · fornecedor ${l.codigoDoFornecedor}` : ""}
                        </div>
                        {l.descricaoDaNota && l.descricaoDaNota !== nome ? (
                          <div className="text-xs text-text-muted">
                            Na nota: {l.descricaoDaNota}
                          </div>
                        ) : null}
                      </td>
                      <td className="px-2 py-2">
                        <input
                          aria-label={`Quantidade de ${nome}`}
                          inputMode="decimal"
                          value={l.quantidade}
                          onChange={(e) =>
                            mudaLinha(l.chave, { quantidade: e.target.value.replace(",", ".") })
                          }
                          className={NUMERO}
                        />
                        <div className="text-xs text-text-muted">{l.produto.unitCode}</div>
                      </td>
                      <td className="px-2 py-2">
                        <input
                          aria-label={`Preço unitário de ${nome}`}
                          inputMode="decimal"
                          value={l.preco}
                          onChange={(e) =>
                            mudaLinha(l.chave, {
                              preco: e.target.value.replace(",", "."),
                              markup: null,
                            })
                          }
                          className={NUMERO}
                        />
                      </td>
                      <td className="px-2 py-2">
                        <input
                          aria-label={`Desconto de ${nome}`}
                          inputMode="decimal"
                          value={l.desconto}
                          onChange={(e) =>
                            mudaLinha(l.chave, {
                              desconto: e.target.value.replace(",", "."),
                              markup: null,
                            })
                          }
                          className={NUMERO}
                        />
                      </td>
                      <td className="px-2 py-2 text-right tabular-nums">
                        {reais(totalDaLinha(l.quantidade, l.preco, l.desconto))}
                      </td>
                      <td className="px-2 py-2 text-xs">
                        <div>
                          Anterior: {reais(l.produto.purchasePrice ?? "")} /{" "}
                          {reais(l.produto.costPrice ?? "")}
                        </div>
                        <div className="font-semibold">
                          Atual: {reais(precoLiquido(l.quantidade, l.preco, l.desconto))} /{" "}
                          {reais(custo)}
                        </div>
                      </td>
                      <td className="px-2 py-2">
                        <input
                          aria-label={`Markup de ${nome}`}
                          inputMode="decimal"
                          disabled={!podeMudarVenda || custo === ""}
                          value={markupDaLinha(l)}
                          onChange={(e) => {
                            const m = e.target.value.replace(",", ".");
                            const venda = vendaPeloMarkup(custo, m);
                            mudaLinha(l.chave, { markup: m, ...(venda ? { venda } : {}) });
                          }}
                          onBlur={() => mudaLinha(l.chave, { markup: null })}
                          className={NUMERO}
                        />
                        <div className="text-xs text-text-muted">
                          antes{" "}
                          {markupDe(l.produto.costPrice ?? "", l.produto.salePrice ?? "") || "—"}
                        </div>
                      </td>
                      <td className="px-2 py-2">
                        <input
                          aria-label={`Preço de venda de ${nome}`}
                          inputMode="decimal"
                          disabled={!podeMudarVenda}
                          value={l.venda}
                          onChange={(e) =>
                            mudaLinha(l.chave, {
                              venda: e.target.value.replace(",", "."),
                              markup: null,
                            })
                          }
                          className={NUMERO}
                        />
                        <div className="text-xs text-text-muted">
                          antes {reais(l.produto.salePrice ?? "")}
                        </div>
                      </td>
                      <td className="py-2 pl-2">
                        <button
                          type="button"
                          aria-label={`Remover ${nome}`}
                          onClick={() => setLinhas((ls) => ls.filter((x) => x.chave !== l.chave))}
                          className="min-h-11 rounded-md px-3 text-danger hover:bg-background"
                        >
                          ✕
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="flex flex-col gap-4 rounded-lg border border-border bg-surface p-4">
        <dl className="grid grid-cols-3 gap-3 text-center" aria-label="Totais da nota">
          <div>
            <dt className="text-xs text-text-muted">Peças da nota</dt>
            <dd className="text-xl tabular-nums">{Number(pecas).toLocaleString("pt-BR")}</dd>
          </div>
          <div>
            <dt className="text-xs text-text-muted">Total dos produtos</dt>
            <dd className="text-xl tabular-nums">{reais(produtos)}</dd>
          </div>
          <div>
            <dt className="text-xs text-text-muted">Total da nota</dt>
            <dd className="text-xl font-semibold tabular-nums">{reais(total)}</dd>
          </div>
        </dl>

        <div className="flex flex-wrap items-end gap-4">
          <label className="flex min-h-11 items-center gap-2 text-sm font-medium">
            <input
              type="checkbox"
              checked={cab.generatePayable}
              onChange={(e) => muda("generatePayable", e.target.checked)}
              className="h-5 w-5"
            />
            Lançar no contas a pagar
          </label>
          {cab.generatePayable ? (
            <label className="flex flex-col gap-1.5 text-sm font-medium">
              Prazo (dias)
              <input
                placeholder="30/60/90 — em branco, à vista"
                value={cab.paymentTerms}
                onChange={(e) => muda("paymentTerms", e.target.value)}
                className={`${CAMPO} w-64`}
              />
            </label>
          ) : null}
          <label className="flex flex-1 flex-col gap-1.5 text-sm font-medium">
            Observações
            <input
              value={cab.notes}
              onChange={(e) => muda("notes", e.target.value)}
              className={CAMPO}
            />
          </label>
        </div>

        {erro ? (
          <p role="alert" className="text-danger">
            {erro}
          </p>
        ) : null}
        <div className="flex justify-end">
          <Button type="submit" disabled={enviando}>
            {enviando ? "Lançando…" : "Confirmar entrada"}
          </Button>
        </div>
      </section>
    </form>
  );
}

/** Busca por codigo, codigo de barras ou nome, e devolve o escolhido. */
function BuscaDeProduto({
  rotulo,
  aoEscolher,
  inicial = "",
}: {
  readonly rotulo: string;
  readonly aoEscolher: (p: ProdutoDaNota) => void;
  readonly inicial?: string;
}) {
  const [termo, setTermo] = useState(inicial);
  const [achados, setAchados] = useState<readonly ProdutoDaNota[] | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [buscando, setBuscando] = useState(false);

  async function buscar() {
    setBuscando(true);
    setAviso(null);
    const r = await buscarProdutosDaNota(termo);
    setBuscando(false);
    if (!r.ok) {
      setAchados(null);
      setAviso(r.mensagem);
      return;
    }
    // Um acerto so - o leitor bipou o codigo de barras: entra direto.
    if (r.produtos.length === 1) {
      aoEscolher(r.produtos[0]!);
      setTermo("");
      setAchados(null);
      return;
    }
    setAchados(r.produtos);
    if (r.produtos.length === 0) setAviso(`Nenhum produto com "${termo.trim()}".`);
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap gap-2">
        <input
          aria-label={rotulo}
          placeholder="Código, código de barras ou nome"
          value={termo}
          onChange={(e) => setTermo(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              void buscar();
            }
          }}
          className={`${CAMPO} min-w-64 flex-1`}
        />
        <Button type="button" variant="secondary" disabled={buscando} onClick={() => void buscar()}>
          Procurar
        </Button>
      </div>
      {aviso ? <p className="text-sm text-text-muted">{aviso}</p> : null}
      {achados && achados.length > 0 ? (
        <ul
          aria-label="Produtos encontrados"
          className="flex flex-col divide-y divide-border rounded-md border border-border"
        >
          {achados.map((p) => (
            <li key={p.id}>
              <button
                type="button"
                onClick={() => {
                  aoEscolher(p);
                  setTermo("");
                  setAchados(null);
                }}
                className="flex min-h-11 w-full items-center justify-between gap-3 px-3 text-left hover:bg-background"
              >
                <span>
                  {p.name} <span className="font-mono text-xs text-text-muted">{p.sku}</span>
                </span>
                <span className="text-sm tabular-nums text-text-muted">
                  {reais(p.salePrice ?? "")}
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function IncluirItem({ aoEscolher }: { readonly aoEscolher: (p: ProdutoDaNota) => void }) {
  return <BuscaDeProduto rotulo="Incluir item" aoEscolher={aoEscolher} />;
}

function PendenteDaNota({
  pendente,
  aoLigar,
}: {
  readonly pendente: Pendente;
  readonly aoLigar: (p: ProdutoDaNota) => void;
}) {
  return (
    <div
      aria-label={`Pendente: ${pendente.descricao}`}
      className="flex flex-col gap-2 rounded-md border border-border p-3"
    >
      <div className="text-sm">
        <strong>{pendente.descricao}</strong>{" "}
        <span className="font-mono text-xs text-text-muted">
          cód. {pendente.codigo}
          {pendente.ean ? ` · EAN ${pendente.ean}` : ""}
        </span>
        <div className="text-text-muted">
          {pendente.quantidade} {pendente.unidade} × {reais(pendente.preco)}
        </div>
      </div>
      <BuscaDeProduto rotulo={`Produto da loja para ${pendente.descricao}`} aoEscolher={aoLigar} />
    </div>
  );
}

/**
 * Uma etiqueta por unidade que chegou, como no sistema anterior. Quantidade
 * fracionada (2,5 m de fita) vira a unidade inteira de cima, e nunca zero: o
 * rolo inteiro precisa de etiqueta. A fila soma o mesmo produto repetido.
 */
export function paraAFila(linhas: readonly Pick<Linha, "produto" | "quantidade">[]): ParaAFila[] {
  return linhas.flatMap((l) => {
    const q = Number(l.quantidade);
    if (!Number.isFinite(q) || q <= 0) return [];
    // Sem modelo: vale o tipo de etiqueta da ficha de cada produto.
    return [{ productId: l.produto.id, quantity: Math.min(999, Math.ceil(q)) }];
  });
}
