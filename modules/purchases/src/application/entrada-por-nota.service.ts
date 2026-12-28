import { ConflictException, Inject, Injectable, Logger } from "@nestjs/common";
import { DATABASE } from "@nexora/api-kit";
import {
  dividirDecimais,
  multiplicarDecimais,
  paraInteiro,
  paraTexto,
  withTenantTransaction,
  type Database,
} from "@nexora/core";
import { and, eq, inArray, ne, sql } from "drizzle-orm";
import { uuidv7 } from "uuidv7";
import { purchaseOrders, purchaseReceipts, purchaseSupplierItems } from "../schema/purchases.js";
import { ComprasService, type Ator, type CompraDetalhe } from "./compras.service.js";
import { CATALOGO_PARA_COMPRA, type CatalogoParaCompra, type PrecoDaEntrada } from "./ports.js";

export interface ItemDaNota {
  readonly productId: string;
  readonly quantity: string;
  readonly unitPrice: string;
  readonly discount?: string | null;
  /** O codigo do produto na nota do fornecedor, para o proximo XML reconhecer. */
  readonly supplierCode?: string | null;
  /** O novo preco de venda, quando quem lanca decidiu muda-lo ali mesmo. */
  readonly salePrice?: string | null;
}

export interface EntradaPorNota {
  readonly branchId: string;
  readonly supplierId: string;
  readonly warehouseId: string;
  readonly invoiceNumber: string;
  readonly invoiceSeries?: string | null;
  readonly invoiceKey?: string | null;
  readonly receivedAt: string;
  readonly freight?: string | null;
  readonly insurance?: string | null;
  readonly otherCosts?: string | null;
  readonly discount?: string | null;
  readonly generatePayable: boolean;
  readonly paymentTerms?: string | null;
  readonly notes?: string | null;
  readonly items: readonly ItemDaNota[];
}

export interface ResultadoDaEntrada {
  readonly compra: CompraDetalhe;
  /** O que deu certo pela metade: a mercadoria entrou, e algo depois nao. */
  readonly avisos: readonly string[];
}

/** "NF 1234/1": como o numero aparece no recebimento e na conta a pagar. */
export function documentoDaNota(numero: string, serie?: string | null): string {
  const s = (serie ?? "").trim();
  return `NF ${numero.trim()}${s ? `/${s}` : ""}`;
}

/** O preco unitario liquido do desconto do item, em seis casas. */
export function precoLiquido(item: ItemDaNota): string {
  const desconto = item.discount ?? "0";
  if (paraInteiro(desconto) === 0n) return item.unitPrice;
  const bruto = multiplicarDecimais(item.unitPrice, item.quantity);
  const liquido = paraInteiro(bruto) - paraInteiro(desconto);
  return dividirDecimais(paraTexto(liquido < 0n ? 0n : liquido), item.quantity);
}

/**
 * A entrada por nota: a nota do fornecedor lancada de uma vez.
 *
 * E uma compra que nasce e e recebida inteira, pelos MESMOS metodos do pedido -
 * criar, virar pedido, receber. Nao ha uma segunda gravacao de compra aqui: um
 * caminho que gravasse por conta propria teria as proprias conferencias, e um
 * caminho de escrita que confere e outro que nao confere e como nao conferir.
 *
 * Sao tres transacoes, e nao uma, porque cada metodo abre a sua. Se o
 * recebimento for recusado, o pedido criado e cancelado com o motivo, e fica no
 * historico em vez de sumir: um documento que existiu nao se apaga.
 */
@Injectable()
export class EntradaPorNotaService {
  private readonly log = new Logger("EntradaPorNota");

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly compras: ComprasService,
    @Inject(CATALOGO_PARA_COMPRA) private readonly catalogo: CatalogoParaCompra,
  ) {}

  async lancar(ator: Ator, entrada: EntradaPorNota): Promise<ResultadoDaEntrada> {
    const documento = documentoDaNota(entrada.invoiceNumber, entrada.invoiceSeries);
    await this.recusarRepetida(ator, entrada, documento);

    const compra = await this.compras.criar(ator, {
      branchId: entrada.branchId,
      supplierId: entrada.supplierId,
      warehouseId: entrada.warehouseId,
      paymentTerms: entrada.generatePayable ? (entrada.paymentTerms ?? null) : null,
      generatePayable: entrada.generatePayable,
      freight: entrada.freight ?? null,
      insurance: entrada.insurance ?? null,
      otherCosts: entrada.otherCosts ?? null,
      discount: entrada.discount ?? null,
      notes: entrada.notes ?? null,
      items: entrada.items.map((i) => ({
        productId: i.productId,
        quantity: i.quantity,
        unitPrice: i.unitPrice,
        discount: i.discount ?? null,
      })),
    });

    let recebida: CompraDetalhe;
    try {
      const pedido = await this.compras.mudarEstado(ator, compra.id, "ordered", documento);
      // Cada item inteiro, pelo preco que ja esta no pedido - que e o da nota.
      recebida = await this.compras.receber(ator, compra.id, {
        warehouseId: entrada.warehouseId,
        supplierDocument: documento,
        invoiceKey: entrada.invoiceKey ?? null,
        receivedAt: entrada.receivedAt,
        freight: entrada.freight ?? null,
        insurance: entrada.insurance ?? null,
        otherCosts: entrada.otherCosts ?? null,
        discount: entrada.discount ?? null,
        notes: entrada.notes ?? null,
        items: pedido.items.map((i) => ({
          orderItemId: i.id,
          quantity: i.quantity,
          unitPrice: i.unitPrice,
        })),
      });
    } catch (erro) {
      await this.compras
        .mudarEstado(ator, compra.id, "cancelled", `Entrada da ${documento} não concluída`)
        .catch((e: unknown) =>
          this.log.error(
            `Compra ${compra.id} da ${documento} ficou sem cancelar: ${
              e instanceof Error ? e.message : String(e)
            }`,
          ),
        );
      if (ehChaveRepetida(erro)) {
        throw new ConflictException("Esta nota (a mesma chave de acesso) já foi lançada.");
      }
      throw erro;
    }

    // Daqui para baixo a mercadoria ja entrou. O que falhar vira aviso, e nao
    // erro: responder erro faria quem lanca tentar de novo - e a nota entraria
    // duas vezes.
    const avisos: string[] = [];
    if (recebida.recebimentos.some((r) => r.estoquePendente)) {
      avisos.push(
        "A nota foi registrada, mas a mercadoria não entrou no estoque. Abra a compra e use \u201cAplicar no estoque\u201d.",
      );
    }
    await this.lembrarCodigos(ator, entrada).catch((e: unknown) => {
      this.log.error(`Codigos do fornecedor da ${documento}: ${String(e)}`);
      avisos.push("Os códigos do fornecedor não foram guardados para a próxima nota.");
    });
    await this.catalogo
      .atualizarPrecosDaEntrada(ator, precosDaNota(entrada))
      .catch((e: unknown) => {
        this.log.error(`Precos da ${documento}: ${String(e)}`);
        avisos.push(
          "A mercadoria entrou, mas os preços dos produtos não foram atualizados. Confira na ficha de cada um.",
        );
      });

    return { compra: recebida, avisos };
  }

  /**
   * O produto da loja ligado a cada codigo do fornecedor, para o XML chegar
   * com os itens ja reconhecidos.
   */
  async produtosDosCodigos(
    ator: Ator,
    supplierId: string,
    codigos: readonly string[],
  ): Promise<Record<string, string>> {
    const limpos = [...new Set(codigos.map((c) => c.trim()).filter((c) => c.length > 0))];
    if (limpos.length === 0) return {};
    const linhas = await withTenantTransaction(
      this.db,
      ator.companyId,
      (tx) =>
        tx
          .select({
            code: purchaseSupplierItems.supplierCode,
            productId: purchaseSupplierItems.productId,
          })
          .from(purchaseSupplierItems)
          .where(
            and(
              eq(purchaseSupplierItems.companyId, ator.companyId),
              eq(purchaseSupplierItems.supplierId, supplierId),
              inArray(purchaseSupplierItems.supplierCode, limpos),
            ),
          ),
      ator.userId,
    );
    return Object.fromEntries(linhas.map((l) => [l.code, l.productId]));
  }

  /**
   * A mesma nota lancada de novo, recusada antes de gravar.
   *
   * A chave de acesso tem indice unico, e e ele a barreira. O numero digitado a
   * mao nao tem - o mesmo fornecedor pode repetir numero em series diferentes,
   * e uma nota cancelada pode ser relancada -, e por isso a conferencia aqui
   * olha so as compras que nao foram canceladas. Dois cliques simultaneos no
   * mesmo numero digitado passam por ela; a tela desliga o botao no envio.
   */
  private async recusarRepetida(ator: Ator, entrada: EntradaPorNota, documento: string) {
    const ja = await withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const condicao = entrada.invoiceKey
          ? eq(purchaseReceipts.invoiceKey, entrada.invoiceKey)
          : and(
              eq(purchaseReceipts.supplierDocument, documento),
              eq(purchaseOrders.supplierId, entrada.supplierId),
              ne(purchaseOrders.status, "cancelled"),
            );
        const [linha] = await tx
          .select({ numero: purchaseReceipts.receiptNumber })
          .from(purchaseReceipts)
          .innerJoin(
            purchaseOrders,
            and(
              eq(purchaseOrders.companyId, purchaseReceipts.companyId),
              eq(purchaseOrders.id, purchaseReceipts.orderId),
            ),
          )
          .where(and(eq(purchaseReceipts.companyId, ator.companyId), condicao))
          .limit(1);
        return linha ?? null;
      },
      ator.userId,
    );
    if (ja) {
      throw new ConflictException(
        `A ${documento} deste fornecedor já foi lançada (recebimento ${ja.numero}).`,
      );
    }
  }

  private async lembrarCodigos(ator: Ator, entrada: EntradaPorNota): Promise<void> {
    const porCodigo = new Map<string, string>();
    for (const i of entrada.items) {
      const codigo = (i.supplierCode ?? "").trim();
      if (codigo) porCodigo.set(codigo, i.productId);
    }
    if (porCodigo.size === 0) return;
    await withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        for (const [codigo, productId] of porCodigo) {
          await tx
            .insert(purchaseSupplierItems)
            .values({
              id: uuidv7(),
              companyId: ator.companyId,
              supplierId: entrada.supplierId,
              supplierCode: codigo,
              productId,
              createdBy: ator.userId,
              updatedBy: ator.userId,
            })
            .onConflictDoUpdate({
              target: [
                purchaseSupplierItems.companyId,
                purchaseSupplierItems.supplierId,
                purchaseSupplierItems.supplierCode,
              ],
              set: { productId, updatedBy: ator.userId, updatedAt: sql`now()` },
            });
        }
      },
      ator.userId,
    );
  }
}

/**
 * Um preco por produto. O mesmo produto em duas linhas da nota fica com o da
 * ultima - e a ordem em que a nota foi lida, a mesma que quem lanca ve.
 */
export function precosDaNota(entrada: EntradaPorNota): readonly PrecoDaEntrada[] {
  const porProduto = new Map<string, PrecoDaEntrada>();
  for (const i of entrada.items) {
    const anterior = porProduto.get(i.productId);
    porProduto.set(i.productId, {
      productId: i.productId,
      purchasePrice: precoLiquido(i),
      salePrice: i.salePrice ?? anterior?.salePrice ?? null,
    });
  }
  return [...porProduto.values()];
}

function ehChaveRepetida(erro: unknown): boolean {
  const e = erro as {
    code?: string;
    constraint?: string;
    cause?: { code?: string; constraint?: string };
  };
  const alvo = e?.cause ?? e;
  return alvo?.code === "23505" && alvo?.constraint === "uq_purchase_receipt_chave";
}
