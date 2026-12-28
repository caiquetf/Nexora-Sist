import { BadRequestException, Inject, Injectable, Logger, NotFoundException } from "@nestjs/common";
import { DATABASE } from "@nexora/api-kit";
import {
  ScopedDb,
  allocateNumber,
  branches,
  paraInteiro,
  paraTexto,
  recordAudit,
  withTenantTransaction,
  type Database,
  type Executor,
} from "@nexora/core";
import { and, count, desc, eq, inArray, sql } from "drizzle-orm";
import { uuidv7 } from "uuidv7";
import {
  ESTADOS_QUE_RECEBEM,
  aceitaEdicao,
  aceitaRecebimento,
  destinosManuais,
  ehEstadoDeRecebimento,
  podeIrPara,
  type EstadoDaCompra,
} from "../domain/estado.js";
import { custoDeAquisicao, somarDecimais, totalDaCompra, totalDoItem } from "../domain/custo.js";
import { parcelasDaCondicao, somarDias } from "../domain/parcelas.js";
import {
  purchaseOrderEvents,
  purchaseOrderItems,
  purchaseOrders,
  purchaseReceiptItems,
  purchaseReceipts,
} from "../schema/purchases.js";
import {
  CATALOGO_PARA_COMPRA,
  ESTOQUE_PARA_COMPRA,
  FINANCEIRO_DA_COMPRA,
  type CatalogoParaCompra,
  type EstoqueParaCompra,
  type FinanceiroDaCompra,
} from "./ports.js";

export interface Ator {
  readonly companyId: string;
  readonly userId: string;
  readonly ipAddress?: string;
  readonly userAgent?: string;
}

export interface ItemDaCompra {
  readonly productId: string;
  readonly quantity: string;
  /** Em branco, usa o ultimo custo conhecido do produto. */
  readonly unitPrice?: string | null;
  readonly discount?: string | null;
}

export interface EntradaDeCompra {
  readonly branchId: string;
  readonly supplierId: string;
  readonly warehouseId?: string | null;
  readonly buyerId?: string | null;
  readonly paymentTerms?: string | null;
  /** Falso na nota ja paga: o recebimento nao emite conta a pagar. Padrao, verdadeiro. */
  readonly generatePayable?: boolean;
  readonly expectedAt?: string | null;
  readonly discount?: string | null;
  readonly freight?: string | null;
  readonly insurance?: string | null;
  readonly otherCosts?: string | null;
  readonly notes?: string | null;
  readonly items: readonly ItemDaCompra[];
}

export interface LinhaRecebida {
  readonly orderItemId: string;
  readonly quantity: string;
  /**
   * O preco da NOTA, quando ele difere do negociado.
   *
   * Em branco usa o preco do pedido. Existe porque a nota do fornecedor manda:
   * ela e o documento que gera o passivo, e recusar a diferenca obrigaria a
   * cancelar o pedido e refaze-lo para receber uma mercadoria que ja esta na
   * porta.
   */
  readonly unitPrice?: string | null;
}

export interface EntradaDeRecebimento {
  readonly warehouseId: string;
  readonly supplierDocument?: string | null;
  /** Chave de acesso da NF-e; unica por empresa, e o banco recusa a repetida. */
  readonly invoiceKey?: string | null;
  readonly receivedAt?: string | null;
  readonly freight?: string | null;
  readonly insurance?: string | null;
  readonly otherCosts?: string | null;
  readonly discount?: string | null;
  readonly notes?: string | null;
  readonly items: readonly LinhaRecebida[];
}

export interface LinhaDaCompra {
  readonly id: string;
  readonly productId: string;
  readonly description: string;
  readonly unitCode: string;
  readonly quantity: string;
  readonly unitPrice: string;
  readonly discount: string;
  readonly total: string;
  readonly receivedQuantity: string;
  /** `quantity - receivedQuantity`. O que ainda cabe numa remessa. */
  readonly pendingQuantity: string;
}

export interface CompraResumo {
  readonly id: string;
  readonly quoteNumber: string | null;
  readonly orderNumber: string | null;
  readonly supplierId: string;
  readonly supplierName?: string;
  readonly status: EstadoDaCompra;
  readonly total: string;
  readonly issuedAt: Date;
  readonly expectedAt: string | null;
}

export interface RecebimentoResumo {
  readonly id: string;
  readonly receiptNumber: string;
  readonly supplierDocument: string | null;
  readonly receivedAt: Date;
  readonly warehouseId: string;
  readonly itemsTotal: string;
  readonly freight: string;
  readonly insurance: string;
  readonly otherCosts: string;
  readonly discount: string;
  readonly total: string;
  /** Registrado e ainda nao aplicado ao estoque: cabe retomar. */
  readonly estoquePendente: boolean;
  readonly items: readonly {
    readonly orderItemId: string;
    readonly productId: string;
    readonly quantity: string;
    readonly unitCost: string;
    readonly totalCost: string;
  }[];
}

export interface CompraDetalhe extends CompraResumo {
  readonly branchId: string;
  readonly buyerId: string | null;
  readonly warehouseId: string | null;
  readonly paymentTerms: string | null;
  readonly itemsTotal: string;
  readonly discount: string;
  readonly freight: string;
  readonly insurance: string;
  readonly otherCosts: string;
  readonly notes: string | null;
  readonly items: readonly LinhaDaCompra[];
  readonly eventos: readonly {
    readonly fromStatus: string | null;
    readonly toStatus: string;
    readonly reason: string | null;
    readonly occurredAt: Date;
  }[];
  readonly recebimentos: readonly RecebimentoResumo[];
  /** Para onde uma PESSOA pode levar este documento a partir daqui. */
  readonly proximos: readonly EstadoDaCompra[];
  /** O documento ainda aceita uma remessa? */
  readonly aceitaRecebimento: boolean;
}

export interface PaginaDeCompras {
  readonly items: readonly CompraResumo[];
  readonly page: number;
  readonly pageSize: number;
  readonly total: number;
}

/**
 * Cotacao, pedido e recebimento.
 *
 * O documento e um so ate o pedido; o recebimento e um fato NOVO, com data,
 * nota e custo proprios. Duas coisas neste servico nao sao decisao dele:
 *
 *   - quanto ja chegou de cada item, e em que estado isso deixa o pedido: quem
 *     mantem e o gatilho do banco, recalculando do zero (migration 0001);
 *   - o custo de aquisicao: quem calcula e `domain/custo.ts`, que nao conhece
 *     banco nem HTTP e por isso pode ser exercitado com valores sorteados.
 *
 * O que sobra para o servico e a ORDEM em que as coisas acontecem - e ela e o
 * que separa uma falha visivel de uma silenciosa.
 */
@Injectable()
export class ComprasService {
  private readonly log = new Logger("ComprasService");

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(CATALOGO_PARA_COMPRA) private readonly catalogo: CatalogoParaCompra,
    @Inject(ESTOQUE_PARA_COMPRA) private readonly estoque: EstoqueParaCompra,
    @Inject(FINANCEIRO_DA_COMPRA) private readonly financeiro: FinanceiroDaCompra,
  ) {}

  /** Cria a cotacao. Nasce como consulta ao fornecedor: nao compromete nada. */
  async criar(ator: Ator, entrada: EntradaDeCompra): Promise<CompraDetalhe> {
    const preparado = await this.prepararDocumento(ator, entrada);

    const id = await withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const escopo = new ScopedDb(tx, { companyId: ator.companyId, userId: ator.userId });
        await this.exigirFilial(tx, ator, entrada.branchId);

        // O numero da COTACAO sai aqui; o de pedido so quando ela virar pedido.
        // Ver a nota sobre as duas numeracoes na migration.
        const numero = await allocateNumber(tx, {
          companyId: ator.companyId,
          branchId: entrada.branchId,
          series: "purchase_quote",
          prefix: "COT",
        });

        const novo = uuidv7();
        await escopo.insertInto(purchaseOrders, {
          id: novo,
          branchId: entrada.branchId,
          quoteNumber: numero.formatted,
          supplierId: entrada.supplierId,
          buyerId: entrada.buyerId ?? ator.userId,
          status: "quote",
          warehouseId: entrada.warehouseId ?? null,
          paymentTerms: entrada.paymentTerms ?? null,
          generatePayable: entrada.generatePayable ?? true,
          expectedAt: entrada.expectedAt ?? null,
          itemsTotal: preparado.totais.itemsTotal,
          discount: preparado.totais.discount,
          freight: preparado.totais.freight,
          insurance: preparado.totais.insurance,
          otherCosts: preparado.totais.otherCosts,
          total: preparado.totais.total,
          notes: entrada.notes ?? null,
          issuedAt: new Date(),
          createdBy: ator.userId,
        });

        await this.gravarItens(escopo, novo, preparado.linhas, ator);
        await this.registrarEvento(escopo, novo, null, "quote", null, ator);
        await recordAudit(tx, {
          companyId: ator.companyId,
          userId: ator.userId,
          action: "purchases.order.create",
          entityType: "purchase_order",
          entityId: novo,
          after: {
            numero: numero.formatted,
            total: preparado.totais.total,
            itens: preparado.linhas.length,
          },
          ...(ator.ipAddress ? { ipAddress: ator.ipAddress } : {}),
        });

        return novo;
      },
      ator.userId,
    );

    return this.detalhe(ator, id);
  }

  /** O documento so aceita edicao enquanto e cotacao. */
  async atualizar(ator: Ator, id: string, entrada: EntradaDeCompra): Promise<CompraDetalhe> {
    // As MESMAS conferencias de `criar`. Um caminho de escrita que confere e
    // outro que nao confere e como nao conferir: basta usar o segundo.
    const preparado = await this.prepararDocumento(ator, entrada);

    await withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const escopo = new ScopedDb(tx, { companyId: ator.companyId, userId: ator.userId });
        const pedido = await this.exigirPedido(tx, ator, id, true);
        await this.exigirFilial(tx, ator, entrada.branchId);

        if (!aceitaEdicao(pedido.status as EstadoDaCompra)) {
          // Editar um pedido emitido mudaria o que o fornecedor recebeu; editar
          // um recebido mudaria o que ja entrou no galpao.
          throw new BadRequestException(
            "Só uma cotação aceita edição. Cancele e emita um novo documento.",
          );
        }

        await escopo.update(
          purchaseOrders,
          {
            updatedBy: ator.userId,
            branchId: entrada.branchId,
            supplierId: entrada.supplierId,
            warehouseId: entrada.warehouseId ?? null,
            buyerId: entrada.buyerId ?? pedido.buyerId,
            paymentTerms: entrada.paymentTerms ?? null,
            expectedAt: entrada.expectedAt ?? null,
            notes: entrada.notes ?? null,
            itemsTotal: preparado.totais.itemsTotal,
            discount: preparado.totais.discount,
            freight: preparado.totais.freight,
            insurance: preparado.totais.insurance,
            otherCosts: preparado.totais.otherCosts,
            total: preparado.totais.total,
          },
          eq(purchaseOrders.id, id),
        );

        // A lista inteira e substituida: um PATCH por item exigiria id estavel
        // de cada linha na tela e um protocolo de diferenca, e substituir e o
        // que a tela realmente faz. Seguro aqui porque so a cotacao edita - e
        // uma cotacao nao tem recebimento apontando para os itens dela.
        await tx
          .delete(purchaseOrderItems)
          .where(
            and(
              eq(purchaseOrderItems.companyId, ator.companyId),
              eq(purchaseOrderItems.orderId, id),
            ),
          );
        await this.gravarItens(escopo, id, preparado.linhas, ator);

        await recordAudit(tx, {
          companyId: ator.companyId,
          userId: ator.userId,
          action: "purchases.order.update",
          entityType: "purchase_order",
          entityId: id,
          before: { total: pedido.total, itemsTotal: pedido.itemsTotal },
          after: { total: preparado.totais.total, itemsTotal: preparado.totais.itemsTotal },
          ...(ator.ipAddress ? { ipAddress: ator.ipAddress } : {}),
        });
      },
      ator.userId,
    );

    return this.detalhe(ator, id);
  }

  /**
   * Move o documento para o proximo estado.
   *
   * So os destinos MANUAIS passam por aqui: `partially_received` e `received`
   * sao consequencia aritmetica do que chegou, e quem os aplica e o gatilho.
   * Aceita-los aqui deixaria a API marcar "recebido" sem mercadoria nenhuma ter
   * entrado - e o estoque discordaria do pedido para sempre.
   */
  async mudarEstado(
    ator: Ator,
    id: string,
    destino: EstadoDaCompra,
    motivo?: string | null,
  ): Promise<CompraDetalhe> {
    if (ehEstadoDeRecebimento(destino)) {
      throw new BadRequestException(
        "Recebimento não se marca: registre a remessa que chegou, e o estado segue o que entrou.",
      );
    }

    await withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const escopo = new ScopedDb(tx, { companyId: ator.companyId, userId: ator.userId });
        const pedido = await this.exigirPedido(tx, ator, id, true);
        const atual = pedido.status as EstadoDaCompra;

        if (!podeIrPara(atual, destino)) {
          throw new BadRequestException(`Uma compra em "${atual}" não pode ir para "${destino}".`);
        }

        const campos: Record<string, unknown> = { status: destino, updatedBy: ator.userId };

        if (destino === "ordered") {
          const [itens] = await tx
            .select({ total: count() })
            .from(purchaseOrderItems)
            .where(
              and(
                eq(purchaseOrderItems.companyId, ator.companyId),
                eq(purchaseOrderItems.orderId, id),
              ),
            );
          if (Number(itens?.total ?? 0) === 0) {
            throw new BadRequestException("Um pedido sem itens não é um pedido.");
          }
          // O numero de PEDIDO nasce aqui, e nao antes: cotacao descartada nao
          // pode queimar numero da serie de pedidos - e e a serie de pedido que
          // o fornecedor cita ao telefone.
          if (!pedido.orderNumber) {
            const numero = await allocateNumber(tx, {
              companyId: ator.companyId,
              branchId: pedido.branchId,
              series: "purchase_order",
              prefix: "PC",
            });
            campos.orderNumber = numero.formatted;
          }
          campos.orderedAt = new Date();
        }

        if (destino === "cancelled") campos.closedAt = new Date();

        await escopo.update(purchaseOrders, campos, eq(purchaseOrders.id, id));
        await this.registrarEvento(escopo, id, atual, destino, motivo ?? null, ator);
        await recordAudit(tx, {
          companyId: ator.companyId,
          userId: ator.userId,
          action: `purchases.order.${destino}`,
          entityType: "purchase_order",
          entityId: id,
          before: { status: atual },
          after: { status: destino, motivo: motivo ?? null },
          ...(ator.ipAddress ? { ipAddress: ator.ipAddress } : {}),
        });
      },
      ator.userId,
    );

    return this.detalhe(ator, id);
  }

  /**
   * Registra uma remessa que chegou.
   *
   * A ORDEM aqui e a decisao que mais importa do modulo, e ela e a mesma de
   * Vendas por um motivo que vale repetir: cada efeito mora no livro de outro
   * modulo, com a transacao dele, e aninhar as transacoes faria uma recusa
   * qualquer desfazer o registro do que de fato chegou.
   *
   *   1. Conferencias e portas ANTES de abrir transacao (defeito 2 do CLAUDE.md).
   *   2. O recebimento e gravado; o gatilho atualiza o recebido e o status.
   *   3. A entrada no ESTOQUE, fora da transacao.
   *   4. O TITULO a pagar, fora da transacao e sem derrubar o resto.
   *
   * Se 3 ou 4 falharem, o recebimento fica registrado sem estoque ou sem
   * titulo - e o dado para achar isso existe (`stock_applied_at`, e o `doctor`
   * do Financeiro). O inverso - estoque lancado sem recebimento registrado -
   * seria mercadoria que apareceu do nada, e essa some.
   */
  async receber(
    ator: Ator,
    orderId: string,
    entrada: EntradaDeRecebimento,
  ): Promise<CompraDetalhe> {
    if (entrada.items.length === 0) {
      throw new BadRequestException("Um recebimento sem itens não registra nada.");
    }
    // A data do recebimento vira o vencimento de cada parcela. Validada por IDA
    // E VOLTA, e nao por `Invalid Date`: `new Date("2026-02-30")` NAO e invalida
    // - o JavaScript rola o dia e devolve 2 de marco, calado -, e a data do
    // documento andaria dois dias sem que nada acusasse. `somarDias` ja fazia
    // isso; este caminho escapava.
    if (entrada.receivedAt) somarDias(entrada.receivedAt, 0);

    // Fora da transacao: a porta abre a dela, e chama-la de dentro desta pegaria
    // uma segunda conexao do pool com a primeira ainda na mao.
    await this.exigirDeposito(ator, entrada.warehouseId);
    // As casas decimais da unidade de cada produto do pedido, para conferir a
    // quantidade ANTES de gravar. Vem pela porta, e por isso acontece aqui.
    const casasPorProduto = await this.casasDosItens(ator, orderId);

    const recebimentoId = await withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const escopo = new ScopedDb(tx, { companyId: ator.companyId, userId: ator.userId });
        // `FOR UPDATE` no pedido: duas remessas registradas ao mesmo tempo
        // leriam o mesmo pendente e as duas passariam pela conferencia, cada
        // uma achando que cabia. O banco recusaria a segunda pela constraint,
        // mas com o erro cru do PostgreSQL em vez da mensagem que diz o que
        // fazer.
        const pedido = await this.exigirPedido(tx, ator, orderId, true);
        const estado = pedido.status as EstadoDaCompra;
        if (!aceitaRecebimento(estado)) {
          throw new BadRequestException(
            estado === "quote"
              ? "Emita o pedido antes de receber: uma cotação não tem compromisso a cumprir."
              : `Uma compra em "${estado}" não recebe mais mercadoria.`,
          );
        }

        const itensDoPedido = await tx
          .select()
          .from(purchaseOrderItems)
          .where(
            and(
              eq(purchaseOrderItems.companyId, ator.companyId),
              eq(purchaseOrderItems.orderId, orderId),
            ),
          );
        const porId = new Map(itensDoPedido.map((i) => [i.id, i]));

        // Quanto de cada item esta sendo recebido NESTA remessa, somando as
        // linhas repetidas.
        //
        // A tela manda uma linha por item, mas a API aceita a lista que vier - e
        // duas linhas do MESMO item passariam cada uma pela conferencia abaixo
        // contra o mesmo `receivedQuantity`, que ainda nao mudou. Duas de 3 num
        // saldo de 5 passariam as duas, e a constraint do banco derrubaria o
        // INSERT com o erro cru do PostgreSQL - exatamente o desfecho que a
        // conferencia existe para evitar.
        const pedidoPorItem = new Map<string, bigint>();
        for (const linha of entrada.items) {
          const recebendo = paraInteiro(linha.quantity);
          if (recebendo <= 0n) {
            throw new BadRequestException("A quantidade recebida precisa ser maior que zero.");
          }
          pedidoPorItem.set(
            linha.orderItemId,
            (pedidoPorItem.get(linha.orderItemId) ?? 0n) + recebendo,
          );
        }

        // As linhas recebidas, conferidas contra o que ainda esta pendente. O
        // banco tambem recusa o excesso (constraint em `received_quantity`), e
        // e ele a barreira dura: esta conferencia existe para a recusa ser uma
        // mensagem que diz quanto ainda cabe, e nao um erro de constraint.
        const linhas = entrada.items.map((linha) => {
          const item = porId.get(linha.orderItemId);
          if (!item) {
            throw new NotFoundException("Este item não pertence ao pedido informado.");
          }
          const pendente = paraInteiro(item.quantity) - paraInteiro(item.receivedQuantity);
          // O total do item nesta remessa, e nao o desta linha: o excesso pode
          // estar na soma de linhas que sozinhas cabem.
          const recebendo = pedidoPorItem.get(linha.orderItemId)!;
          if (recebendo > pendente) {
            throw new BadRequestException(
              `${item.description}: ainda cabem ${paraTexto(pendente)}, e a remessa traz ${paraTexto(recebendo)}.`,
            );
          }
          // A unidade tem casas decimais, e o Estoque as exige. Conferir aqui,
          // ANTES de gravar: sem isto o recebimento passa, o lancamento no
          // estoque e recusado depois - fora desta transacao - e a remessa fica
          // registrada sem mercadoria, pendente para sempre, porque a retomada
          // seria recusada pelo mesmo motivo.
          if (!cabeNaUnidade(linha.quantity, casasPorProduto.get(item.productId))) {
            throw new BadRequestException(
              `${item.description}: a unidade deste produto não aceita esta fração.`,
            );
          }
          const unitPrice = linha.unitPrice ?? item.unitPrice;
          return {
            orderItemId: item.id,
            productId: item.productId,
            quantity: linha.quantity,
            unitPrice,
            // O desconto do ITEM foi negociado sobre a quantidade inteira do
            // pedido; numa remessa parcial ele entra na proporcao do que veio.
            // Aplica-lo inteiro na primeira remessa faria a primeira entrar
            // barata demais e a ultima, cara demais.
            total: comRecusaLegivel(() =>
              totalDoItem({
                quantity: linha.quantity,
                unitPrice,
                discount: proporcional(item.discount, linha.quantity, item.quantity),
              }),
            ),
          };
        });

        const despesas = {
          freight: entrada.freight ?? "0",
          insurance: entrada.insurance ?? "0",
          otherCosts: entrada.otherCosts ?? "0",
          discount: entrada.discount ?? "0",
        };
        // As duas contas dentro da traducao: um desconto maior que a mercadoria
        // e erro de digitacao de quem esta com a nota na mao, e precisa chegar
        // como 400 com a frase do dominio - nao como 500.
        const custos = comRecusaLegivel(() => custoDeAquisicao(linhas, despesas));
        const totais = comRecusaLegivel(() => totalDaCompra(linhas, despesas));

        const numero = await allocateNumber(tx, {
          companyId: ator.companyId,
          branchId: pedido.branchId,
          series: "purchase_receipt",
          prefix: "REC",
        });

        const novo = uuidv7();
        await escopo.insertInto(purchaseReceipts, {
          id: novo,
          orderId,
          branchId: pedido.branchId,
          warehouseId: entrada.warehouseId,
          receiptNumber: numero.formatted,
          supplierDocument: entrada.supplierDocument ?? null,
          invoiceKey: entrada.invoiceKey ?? null,
          receivedAt: entrada.receivedAt ? new Date(entrada.receivedAt) : new Date(),
          freight: totais.freight,
          insurance: totais.insurance,
          otherCosts: totais.otherCosts,
          discount: totais.discount,
          itemsTotal: totais.itemsTotal,
          total: totais.total,
          notes: entrada.notes ?? null,
          createdBy: ator.userId,
        });

        for (const [i, linha] of linhas.entries()) {
          await escopo.insertInto(purchaseReceiptItems, {
            id: uuidv7(),
            receiptId: novo,
            orderId,
            orderItemId: linha.orderItemId,
            productId: linha.productId,
            quantity: linha.quantity,
            unitCost: custos[i]!.custoUnitario,
            totalCost: custos[i]!.custoTotal,
            createdBy: ator.userId,
          });
        }

        await recordAudit(tx, {
          companyId: ator.companyId,
          userId: ator.userId,
          action: "purchases.receipt.create",
          entityType: "purchase_receipt",
          entityId: novo,
          after: {
            pedido: pedido.orderNumber ?? pedido.quoteNumber,
            numero: numero.formatted,
            nota: entrada.supplierDocument ?? null,
            total: totais.total,
            linhas: linhas.map((l, i) => ({
              productId: l.productId,
              quantity: l.quantity,
              unitCost: custos[i]!.custoUnitario,
            })),
          },
          ...(ator.ipAddress ? { ipAddress: ator.ipAddress } : {}),
        });

        return novo;
      },
      ator.userId,
    );

    // A falha da entrada NAO derruba a resposta, e este `catch` e a diferenca
    // entre um conserto de um clique e um estrago.
    //
    // O recebimento ja foi gravado, e o gatilho ja contou o que chegou. Deixar a
    // excecao subir daria erro na tela para uma remessa que ESTA registrada - e
    // quem visse o erro tentaria de novo, criando um SEGUNDO recebimento da
    // mesma mercadoria, com um segundo titulo a pagar. A empresa pagaria duas
    // vezes pela mesma carga.
    //
    // O desfecho certo e a resposta de sucesso trazendo `estoquePendente`, que
    // a ficha mostra em amarelo com o botao de retomar. Registrado no log, e
    // nao engolido.
    await this.aplicarNoEstoque(ator, recebimentoId).catch((erro: unknown) => {
      this.log.error(
        `Recebimento ${recebimentoId} registrado, mas a mercadoria nao entrou no estoque: ${
          erro instanceof Error ? erro.message : String(erro)
        }`,
      );
    });
    return this.detalhe(ator, orderId);
  }

  /**
   * Lanca no estoque a mercadoria de um recebimento, e emite o passivo.
   *
   * Idempotente, e a idempotencia vem de uma REIVINDICACAO atomica: um
   * `UPDATE ... WHERE stock_applied_at IS NULL RETURNING`, que so uma chamada
   * vence. Duas leituras seguidas de uma escrita nao serviriam - a trava de uma
   * transacao de leitura cai quando ela fecha, e a entrada no estoque acontece
   * DEPOIS dela, fora de qualquer transacao desta (a porta abre a propria, e
   * chama-la de dentro travaria a API sob carga). A janela entre soltar a trava
   * e lancar e exatamente onde dois cliques no botao "Aplicar no estoque"
   * duplicariam a mercadoria - e a tela promete que nao duplicam.
   *
   * O preco disso e assumido de olhos abertos: a marca e gravada ANTES do
   * lancamento, entao um processo que morra no instante exato entre as duas
   * deixa um recebimento marcado como aplicado sem estar. Isso e reversivel e
   * detectavel - a reconciliacao do Estoque acha, e o `unmark` abaixo desfaz em
   * toda falha que nao seja morte subita. Mercadoria duplicada no estoque, nao:
   * o segundo lancamento e indistinguivel de uma remessa de verdade, e ninguem
   * descobre qual dos dois nao aconteceu.
   */
  async aplicarNoEstoque(ator: Ator, receiptId: string): Promise<void> {
    const pendente = await withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const [recebimento] = await tx
          .select()
          .from(purchaseReceipts)
          .where(
            and(eq(purchaseReceipts.companyId, ator.companyId), eq(purchaseReceipts.id, receiptId)),
          )
          .limit(1);
        if (!recebimento) throw new NotFoundException("Recebimento não encontrado nesta empresa.");
        if (recebimento.stockAppliedAt) return null;

        // A reivindicacao. `WHERE stock_applied_at IS NULL` na propria escrita:
        // de duas chamadas simultaneas, uma atualiza uma linha e a outra
        // atualiza zero - e e a contagem de linhas, e nao uma leitura anterior,
        // que decide quem lanca.
        const reivindicado = await tx
          .update(purchaseReceipts)
          .set({ stockAppliedAt: new Date(), updatedBy: ator.userId })
          .where(
            and(
              eq(purchaseReceipts.companyId, ator.companyId),
              eq(purchaseReceipts.id, receiptId),
              sql`${purchaseReceipts.stockAppliedAt} IS NULL`,
            ),
          )
          .returning({ id: purchaseReceipts.id });
        if (reivindicado.length === 0) return null;

        const linhas = await tx
          .select()
          .from(purchaseReceiptItems)
          .where(
            and(
              eq(purchaseReceiptItems.companyId, ator.companyId),
              eq(purchaseReceiptItems.receiptId, receiptId),
            ),
          );
        return { recebimento, linhas };
      },
      ator.userId,
    );

    if (!pendente) return;

    try {
      await this.estoque.entrar(
        ator,
        receiptId,
        pendente.linhas.map((l) => ({
          warehouseId: pendente.recebimento.warehouseId,
          productId: l.productId,
          quantity: l.quantity,
          unitCost: l.unitCost,
        })),
      );
    } catch (erro) {
      // Devolve a reivindicacao: sem isto, uma entrada recusada deixaria o
      // recebimento marcado como aplicado para sempre, e a retomada - que
      // existe justamente para esse caso - passaria batido achando que nao ha
      // o que fazer.
      await this.desmarcarEntrada(ator, receiptId);
      throw erro;
    }

    // O titulo a pagar, se houver Financeiro. Depois da entrada e fora da
    // transacao, pelo mesmo motivo dela.
    //
    // A falha aqui NAO desfaz o recebimento - e este `catch` e o que faz essa
    // frase ser verdade, em vez de um comentario que promete o que o codigo nao
    // cumpre (defeito 5 do CLAUDE.md). A mercadoria ja esta no galpao; recusar
    // o fato consumado porque o financeiro nao respondeu seria o modulo errado
    // dando a palavra final. Registrado, e nao engolido: o `doctor` financeiro
    // acha o recebimento sem titulo, e o log diz por que ele ficou assim.
    await this.emitirTitulos(ator, receiptId).catch((erro: unknown) => {
      this.log.error(
        `Recebimento ${receiptId} entrou no estoque, mas o título a pagar não foi emitido: ${
          erro instanceof Error ? erro.message : String(erro)
        }`,
      );
    });
  }

  async detalhe(ator: Ator, id: string): Promise<CompraDetalhe> {
    const documento = await withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const pedido = await this.exigirPedido(tx, ator, id, false);
        const linhas = await tx
          .select()
          .from(purchaseOrderItems)
          .where(
            and(
              eq(purchaseOrderItems.companyId, ator.companyId),
              eq(purchaseOrderItems.orderId, id),
            ),
          );
        const eventos = await tx
          .select()
          .from(purchaseOrderEvents)
          .where(
            and(
              eq(purchaseOrderEvents.companyId, ator.companyId),
              eq(purchaseOrderEvents.orderId, id),
            ),
          )
          .orderBy(purchaseOrderEvents.occurredAt);

        const cabecalhos = await tx
          .select()
          .from(purchaseReceipts)
          .where(
            and(eq(purchaseReceipts.companyId, ator.companyId), eq(purchaseReceipts.orderId, id)),
          )
          .orderBy(purchaseReceipts.receivedAt);

        // As linhas de TODOS os recebimentos numa consulta so, e agrupadas
        // depois. Uma consulta por recebimento seria N idas ao banco numa ficha
        // com dez remessas - e o `IN` sobre os ids que a pagina realmente tem
        // e a correcao do defeito 3 do CLAUDE.md, e nao uma janela fixa.
        const linhasDeRecebimento =
          cabecalhos.length === 0
            ? []
            : await tx
                .select()
                .from(purchaseReceiptItems)
                .where(
                  and(
                    eq(purchaseReceiptItems.companyId, ator.companyId),
                    inArray(
                      purchaseReceiptItems.receiptId,
                      cabecalhos.map((c) => c.id),
                    ),
                  ),
                );

        const estado = pedido.status as EstadoDaCompra;
        return {
          id: pedido.id,
          quoteNumber: pedido.quoteNumber,
          orderNumber: pedido.orderNumber,
          branchId: pedido.branchId,
          supplierId: pedido.supplierId,
          buyerId: pedido.buyerId,
          warehouseId: pedido.warehouseId,
          status: estado,
          paymentTerms: pedido.paymentTerms,
          expectedAt: pedido.expectedAt,
          itemsTotal: pedido.itemsTotal,
          discount: pedido.discount,
          freight: pedido.freight,
          insurance: pedido.insurance,
          otherCosts: pedido.otherCosts,
          total: pedido.total,
          notes: pedido.notes,
          issuedAt: pedido.issuedAt,
          items: linhas.map((l) => ({
            id: l.id,
            productId: l.productId,
            description: l.description,
            unitCode: l.unitCode,
            quantity: l.quantity,
            unitPrice: l.unitPrice,
            discount: l.discount,
            total: l.total,
            receivedQuantity: l.receivedQuantity,
            pendingQuantity: paraTexto(paraInteiro(l.quantity) - paraInteiro(l.receivedQuantity)),
          })),
          eventos: eventos.map((e) => ({
            fromStatus: e.fromStatus,
            toStatus: e.toStatus,
            reason: e.reason,
            occurredAt: e.occurredAt,
          })),
          recebimentos: cabecalhos.map((c) => ({
            id: c.id,
            receiptNumber: c.receiptNumber,
            supplierDocument: c.supplierDocument,
            receivedAt: c.receivedAt,
            warehouseId: c.warehouseId,
            itemsTotal: c.itemsTotal,
            freight: c.freight,
            insurance: c.insurance,
            otherCosts: c.otherCosts,
            discount: c.discount,
            total: c.total,
            estoquePendente: c.stockAppliedAt === null,
            items: linhasDeRecebimento
              .filter((l) => l.receiptId === c.id)
              .map((l) => ({
                orderItemId: l.orderItemId,
                productId: l.productId,
                quantity: l.quantity,
                unitCost: l.unitCost,
                totalCost: l.totalCost,
              })),
          })),
          proximos: destinosManuais(estado),
          aceitaRecebimento: aceitaRecebimento(estado),
        };
      },
      ator.userId,
    );

    // O nome do fornecedor mora em OUTRO modulo, e so se chega nele pela porta -
    // que abre a transacao dela. Por isso a leitura acontece DEPOIS que esta
    // fechou.
    const fornecedor = await this.catalogo.fornecedor(ator.companyId, documento.supplierId);
    return {
      ...documento,
      supplierName: fornecedor?.name ?? "(fornecedor removido do cadastro)",
    };
  }

  async listar(
    ator: Ator,
    filtro: {
      status?: EstadoDaCompra;
      supplierId?: string;
      page?: number;
      pageSize?: number;
    } = {},
  ): Promise<PaginaDeCompras> {
    const page = Math.max(1, filtro.page ?? 1);
    const pageSize = Math.min(200, Math.max(1, filtro.pageSize ?? 25));

    const pagina = await withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const condicoes = [eq(purchaseOrders.companyId, ator.companyId)];
        if (filtro.status) condicoes.push(eq(purchaseOrders.status, filtro.status));
        if (filtro.supplierId) condicoes.push(eq(purchaseOrders.supplierId, filtro.supplierId));
        const onde = and(...condicoes)!;

        const linhas = await tx
          .select()
          .from(purchaseOrders)
          .where(onde)
          .orderBy(desc(purchaseOrders.issuedAt))
          .limit(pageSize)
          .offset((page - 1) * pageSize);

        // Contagem e pagina na MESMA transacao e com o MESMO filtro: contar
        // fora dela devolveria um total que nao corresponde a lista quando
        // alguem emite no meio, e a paginacao passaria a pular ou repetir.
        const [contagem] = await tx.select({ total: count() }).from(purchaseOrders).where(onde);

        return {
          page,
          pageSize,
          total: Number(contagem?.total ?? 0),
          items: linhas.map((l) => ({
            id: l.id,
            quoteNumber: l.quoteNumber,
            orderNumber: l.orderNumber,
            supplierId: l.supplierId,
            status: l.status as EstadoDaCompra,
            total: l.total,
            issuedAt: l.issuedAt,
            expectedAt: l.expectedAt,
          })),
        };
      },
      ator.userId,
    );

    // Os nomes DEPOIS da transacao, e um por fornecedor distinto: dentro dela
    // cada pergunta ao catalogo pediria uma segunda conexao do pool com a
    // primeira ainda na mao.
    const nomes = await this.nomesDosFornecedores(
      ator,
      pagina.items.map((c) => c.supplierId),
    );
    return {
      ...pagina,
      items: pagina.items.map((c) => ({
        ...c,
        supplierName: nomes.get(c.supplierId) ?? "(fornecedor removido do cadastro)",
      })),
    };
  }

  /**
   * O que esta A CAMINHO, por produto.
   *
   * Derivado dos pedidos em aberto - o pedido menos o que ja chegou -, e nao
   * materializado numa tabela: um numero gravado seria mais um para divergir do
   * documento que o originou. E a pergunta que o comprador faz antes de pedir de
   * novo, e sem ela ele pede duas vezes a mesma coisa.
   */
  async aCaminho(ator: Ator, productId: string): Promise<string> {
    return withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        // O filtro de status vai no SQL, e nao em JavaScript depois: sem ele a
        // consulta traria TODA linha de compra ja feita para o produto.
        const linhas = await tx
          .select({
            quantity: purchaseOrderItems.quantity,
            received: purchaseOrderItems.receivedQuantity,
          })
          .from(purchaseOrderItems)
          .innerJoin(purchaseOrders, eq(purchaseOrders.id, purchaseOrderItems.orderId))
          .where(
            and(
              eq(purchaseOrderItems.companyId, ator.companyId),
              eq(purchaseOrderItems.productId, productId),
              inArray(purchaseOrders.status, [...ESTADOS_QUE_RECEBEM]),
            ),
          );
        return somarDecimais(
          linhas.map((l) => paraTexto(paraInteiro(l.quantity) - paraInteiro(l.received))),
        );
      },
      ator.userId,
    );
  }

  /**
   * Os recebimentos registrados, para quem precisa conferir o que veio deles.
   *
   * Existe para o `doctor` do Financeiro: sem esta porta, ele consultaria
   * `purchase_receipts` por SQL - o que nao importa o codigo deste modulo, mas
   * acopla ao SCHEMA dele, e nada acusaria quando o schema mudasse.
   *
   * Devolve o RECEBIMENTO, e nao o pedido: e o recebimento que gera o passivo,
   * e e por ele que a idempotencia da emissao pergunta. Comparar por pedido
   * faria um pedido com tres remessas parecer coberto pelo titulo da primeira.
   *
   * Sem paginacao de proposito: o `doctor` compara conjuntos, e uma pagina
   * responderia a pergunta pela metade. O limite alto existe para o relatorio
   * degradar em vez de derrubar a API numa base de dez anos.
   */
  async recebimentosParaConferencia(
    ator: Ator,
    limite = 5000,
  ): Promise<readonly { id: string; numero: string; total: string }[]> {
    return withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) =>
        tx
          .select({
            id: purchaseReceipts.id,
            numero: purchaseReceipts.receiptNumber,
            total: purchaseReceipts.total,
          })
          .from(purchaseReceipts)
          .where(eq(purchaseReceipts.companyId, ator.companyId))
          .orderBy(desc(purchaseReceipts.receivedAt))
          .limit(limite),
      ator.userId,
    );
  }

  /**
   * Os recebimentos com estoque PENDENTE, para quem precisa retomar.
   *
   * Existe pelo mesmo motivo da coluna: um recebimento cuja entrada foi
   * recusada nao tem, sem isto, nenhum caminho de volta pela tela.
   */
  async recebimentosPendentes(
    ator: Ator,
    limite = 200,
  ): Promise<readonly { id: string; receiptNumber: string; orderId: string }[]> {
    return withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) =>
        tx
          .select({
            id: purchaseReceipts.id,
            receiptNumber: purchaseReceipts.receiptNumber,
            orderId: purchaseReceipts.orderId,
          })
          .from(purchaseReceipts)
          .where(
            and(
              eq(purchaseReceipts.companyId, ator.companyId),
              sql`${purchaseReceipts.stockAppliedAt} IS NULL`,
            ),
          )
          .orderBy(desc(purchaseReceipts.receivedAt))
          .limit(limite),
      ator.userId,
    );
  }

  /**
   * Conferencias e calculo do documento, ANTES de qualquer transacao.
   *
   * Junta o que `criar` e `atualizar` precisam fazer igual. Duas copias desta
   * sequencia seriam duas chances de uma delas esquecer uma conferencia - e
   * bastaria usar o caminho que esqueceu.
   */
  private async prepararDocumento(
    ator: Ator,
    entrada: EntradaDeCompra,
  ): Promise<{
    readonly linhas: readonly (LinhaDaCompra & { productId: string })[];
    readonly totais: ReturnType<typeof totalDaCompra>;
  }> {
    const fornecedor = await this.catalogo.fornecedor(ator.companyId, entrada.supplierId);
    if (!fornecedor) throw new NotFoundException("Fornecedor não encontrado nesta empresa.");
    if (entrada.items.length === 0) {
      throw new BadRequestException("Uma cotação sem itens não é uma consulta ao fornecedor.");
    }
    // Recusa a condicao invalida AQUI, e nao no recebimento: descobrir que
    // "30/trinta" nao e uma condicao no dia em que a mercadoria chega deixaria
    // o recebimento sem titulo, com a nota do fornecedor na mao.
    //
    // Traduzida, como todo `RangeError` do dominio: a frase "os prazos precisam
    // estar em ordem crescente" foi escrita para quem esta com o formulario
    // aberto, e sem isto ela vira um 500 generico.
    comRecusaLegivel(() => parcelasDaCondicao(entrada.paymentTerms));
    if (entrada.expectedAt) comRecusaLegivel(() => somarDias(entrada.expectedAt!, 0));

    const linhas = await this.montarItens(ator, entrada.items);
    if (entrada.warehouseId) await this.exigirDeposito(ator, entrada.warehouseId);

    return {
      linhas,
      totais: comRecusaLegivel(() =>
        totalDaCompra(linhas, {
          discount: entrada.discount ?? "0",
          freight: entrada.freight ?? "0",
          insurance: entrada.insurance ?? "0",
          otherCosts: entrada.otherCosts ?? "0",
        }),
      ),
    };
  }

  /** Os itens, com preco e descricao congelados do catalogo. */
  private async montarItens(
    ator: Ator,
    itens: readonly ItemDaCompra[],
  ): Promise<readonly (LinhaDaCompra & { productId: string })[]> {
    const produtos = await this.catalogo.produtos(
      ator.companyId,
      itens.map((i) => i.productId),
    );

    return itens.map((item) => {
      const produto = produtos.get(item.productId);
      if (!produto) {
        throw new NotFoundException(`Produto não encontrado nesta empresa: ${item.productId}`);
      }
      const preco = item.unitPrice ?? produto.costPrice;
      if (!preco) {
        // Comprar sem preco produziria um documento de valor zero, e um custo
        // de aquisicao zerado que so aparece meses depois, no relatorio de
        // margem - com a margem parecendo excelente.
        throw new BadRequestException(
          `O produto ${produto.sku} não tem custo cadastrado. Informe o preço no item.`,
        );
      }
      const linha = {
        quantity: item.quantity,
        unitPrice: preco,
        discount: item.discount ?? "0",
      };
      return {
        id: "",
        productId: produto.id,
        description: `${produto.sku} — ${produto.name}`,
        unitCode: produto.unitCode,
        quantity: item.quantity,
        unitPrice: preco,
        discount: item.discount ?? "0",
        total: comRecusaLegivel(() => totalDoItem(linha)),
        receivedQuantity: "0",
        pendingQuantity: item.quantity,
      };
    });
  }

  private async gravarItens(
    escopo: ScopedDb,
    orderId: string,
    linhas: readonly (LinhaDaCompra & { productId: string })[],
    ator: Ator,
  ): Promise<void> {
    for (const linha of linhas) {
      await escopo.insertInto(purchaseOrderItems, {
        id: uuidv7(),
        orderId,
        productId: linha.productId,
        description: linha.description,
        unitCode: linha.unitCode,
        quantity: linha.quantity,
        unitPrice: linha.unitPrice,
        discount: linha.discount,
        total: linha.total,
        // Zero explicito: a coluna e do gatilho a partir daqui, e um item novo
        // nasce sem nada recebido.
        receivedQuantity: "0",
        createdBy: ator.userId,
      });
    }
  }

  /**
   * Devolve a reivindicacao de entrada de um recebimento.
   *
   * Transacao propria porque a que reivindicou ja fechou - e precisa ter
   * fechado: a porta do Estoque nao pode ser chamada de dentro dela.
   */
  private async desmarcarEntrada(ator: Ator, receiptId: string): Promise<void> {
    await withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const escopo = new ScopedDb(tx, { companyId: ator.companyId, userId: ator.userId });
        await escopo.update(
          purchaseReceipts,
          { stockAppliedAt: null, updatedBy: ator.userId },
          eq(purchaseReceipts.id, receiptId),
        );
      },
      ator.userId,
    );
  }

  /**
   * As casas decimais da unidade de cada produto do pedido.
   *
   * Numa consulta ao catalogo so, e ANTES da transacao de escrita: a porta abre
   * a transacao dela, e uma pergunta por item seriam N idas ao banco - todas
   * elas segurando a primeira conexao, se fossem feitas de dentro.
   */
  private async casasDosItens(ator: Ator, orderId: string): Promise<ReadonlyMap<string, number>> {
    const itens = await withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) =>
        tx
          .select({ productId: purchaseOrderItems.productId })
          .from(purchaseOrderItems)
          .where(
            and(
              eq(purchaseOrderItems.companyId, ator.companyId),
              eq(purchaseOrderItems.orderId, orderId),
            ),
          ),
      ator.userId,
    );
    if (itens.length === 0) return new Map();

    const produtos = await this.catalogo.produtos(
      ator.companyId,
      itens.map((i) => i.productId),
    );
    return new Map([...produtos.values()].map((p) => [p.id, p.casasDaUnidade]));
  }

  /** Os titulos a pagar do recebimento, se houver Financeiro. */
  private async emitirTitulos(ator: Ator, receiptId: string): Promise<void> {
    const dados = await withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const [recebimento] = await tx
          .select()
          .from(purchaseReceipts)
          .where(
            and(eq(purchaseReceipts.companyId, ator.companyId), eq(purchaseReceipts.id, receiptId)),
          )
          .limit(1);
        if (!recebimento) return null;
        const [pedido] = await tx
          .select({
            supplierId: purchaseOrders.supplierId,
            paymentTerms: purchaseOrders.paymentTerms,
            generatePayable: purchaseOrders.generatePayable,
          })
          .from(purchaseOrders)
          .where(
            and(
              eq(purchaseOrders.companyId, ator.companyId),
              eq(purchaseOrders.id, recebimento.orderId),
            ),
          )
          .limit(1);
        return pedido ? { recebimento, pedido } : null;
      },
      ator.userId,
    );
    // A nota que ja chegou paga nao vira conta a pagar: um titulo em aberto
    // para o que ja foi pago e cobranca em dobro esperando acontecer.
    if (!dados || !dados.pedido.generatePayable) return;

    await this.financeiro.emitirTitulosDaCompra(ator, {
      receiptId,
      orderId: dados.recebimento.orderId,
      branchId: dados.recebimento.branchId,
      supplierId: dados.pedido.supplierId,
      numero: dados.recebimento.receiptNumber,
      total: dados.recebimento.total,
      recebidoEm: dados.recebimento.receivedAt.toISOString().slice(0, 10),
      paymentTerms: dados.pedido.paymentTerms,
    });
  }

  /**
   * O nome de cada fornecedor DISTINTO da pagina, numa consulta so.
   *
   * Era uma pergunta por fornecedor, e cada pergunta abre a transacao da porta:
   * uma pagina de vinte e cinco fornecedores distintos fazia vinte e cinco idas
   * ao banco em sequencia, cada uma pegando uma conexao do pool. Sob carga isso
   * nao aparece como erro - aparece como lentidao que ninguem sabe de onde vem.
   */
  private async nomesDosFornecedores(
    ator: Ator,
    supplierIds: readonly string[],
  ): Promise<ReadonlyMap<string, string>> {
    if (supplierIds.length === 0) return new Map();
    return this.catalogo.fornecedores(ator.companyId, [...new Set(supplierIds)]);
  }

  /**
   * A filial e DESTA empresa?
   *
   * O banco ja recusa a filial de outra empresa desde a chave composta. Esta
   * conferencia existe para a recusa ser um "nao encontrado" legivel, e nao um
   * erro de chave estrangeira - a barreira continua sendo o banco.
   */
  private async exigirFilial(tx: Executor, ator: Ator, branchId: string): Promise<void> {
    const [linha] = await tx
      .select({ id: branches.id })
      .from(branches)
      .where(and(eq(branches.companyId, ator.companyId), eq(branches.id, branchId)))
      .limit(1);
    if (!linha) throw new NotFoundException("Filial não encontrada nesta empresa.");
  }

  private async exigirDeposito(ator: Ator, warehouseId: string): Promise<void> {
    if (!(await this.estoque.depositoAtivo(ator.companyId, warehouseId))) {
      throw new BadRequestException("Depósito não encontrado ou inativo nesta empresa.");
    }
  }

  private async exigirPedido(
    tx: Executor,
    ator: Ator,
    id: string,
    travar: boolean,
  ): Promise<typeof purchaseOrders.$inferSelect> {
    const consulta = tx
      .select()
      .from(purchaseOrders)
      .where(and(eq(purchaseOrders.companyId, ator.companyId), eq(purchaseOrders.id, id)))
      .limit(1);
    const [pedido] = await (travar ? consulta.for("update") : consulta);
    if (!pedido) throw new NotFoundException("Compra não encontrada nesta empresa.");
    return pedido;
  }

  private async registrarEvento(
    escopo: ScopedDb,
    orderId: string,
    de: EstadoDaCompra | null,
    para: EstadoDaCompra,
    motivo: string | null,
    ator: Ator,
  ): Promise<void> {
    await escopo.insertInto(purchaseOrderEvents, {
      id: uuidv7(),
      orderId,
      fromStatus: de,
      toStatus: para,
      reason: motivo,
      occurredAt: new Date(),
      createdBy: ator.userId,
    });
  }
}

/**
 * A quantidade cabe nas casas decimais da unidade?
 *
 * Peca vendida em "UN" nao tem meia peca. Casas desconhecidas - produto que
 * sumiu do catalogo entre o pedido e a remessa - nao recusam: o Estoque confere
 * de novo, e barrar aqui por falta de informacao impediria receber mercadoria
 * que ja esta na doca.
 */
function cabeNaUnidade(quantidade: string, casas: number | undefined): boolean {
  if (casas === undefined) return true;
  const decimais = quantidade.includes(".") ? (quantidade.split(".")[1] ?? "") : "";
  return decimais.replace(/0+$/, "").length <= casas;
}

/**
 * Converte a recusa do DOMINIO na recusa da BORDA.
 *
 * O dominio nao conhece HTTP e lanca `RangeError` com a mensagem que a pessoa
 * precisa ler - "o desconto é maior que o total dos itens", "os prazos precisam
 * estar em ordem crescente". Sem esta traducao, o filtro de excecao do NestJS
 * ve um erro que nao e HTTP e responde 500 `INTERNAL`: a mensagem certa existe,
 * foi escrita com cuidado, e nunca chega a quem esta com o formulario aberto.
 */
function comRecusaLegivel<T>(calculo: () => T): T {
  try {
    return calculo();
  } catch (erro) {
    if (erro instanceof RangeError) throw new BadRequestException(erro.message);
    throw erro;
  }
}

/**
 * A parte de um valor que cabe a uma fracao da quantidade.
 *
 * O desconto do item foi negociado sobre a quantidade INTEIRA do pedido. Numa
 * remessa parcial ele entra na proporcao do que veio - aplica-lo inteiro na
 * primeira faria a primeira remessa entrar barata demais no estoque, e a
 * ultima, cara demais. As duas erradas, e a media certa: o tipo de defeito que
 * so aparece quando alguem compara o custo de duas entradas do mesmo produto.
 */
function proporcional(valor: string, parte: string, todo: string): string {
  const total = paraInteiro(todo);
  if (total === 0n) return "0";
  return paraTexto((paraInteiro(valor) * paraInteiro(parte)) / total);
}
