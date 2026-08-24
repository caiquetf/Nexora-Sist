import { BadRequestException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import { DATABASE } from "@nexora/api-kit";
import {
  ScopedDb,
  allocateNumber,
  recordAudit,
  withTenantTransaction,
  type Database,
  type Executor,
} from "@nexora/core";
import { and, count, desc, eq } from "drizzle-orm";
import { uuidv7 } from "uuidv7";
import {
  aceitaEdicao,
  baixouEstoque,
  podeIrPara,
  reservaEstoque,
  type EstadoDaVenda,
} from "../domain/estado.js";
import { comissaoDaVenda, totaisDoDocumento, totalDoItem } from "../domain/totais.js";
import { orderEvents, orderItems, orders } from "../schema/sales.js";
import {
  CATALOGO_PARA_VENDA,
  ESTOQUE_PARA_VENDA,
  type CatalogoParaVenda,
  type EstoqueParaVenda,
} from "./ports.js";

export interface Ator {
  readonly companyId: string;
  readonly userId: string;
  readonly ipAddress?: string;
  readonly userAgent?: string;
}

export interface ItemDaVenda {
  readonly productId: string;
  readonly quantity: string;
  /** Em branco, usa o preco de tabela do produto. */
  readonly unitPrice?: string | null;
  readonly discount?: string | null;
}

export interface EntradaDeVenda {
  readonly branchId: string;
  readonly customerId: string;
  readonly warehouseId?: string | null;
  readonly salespersonId?: string | null;
  readonly commissionRate?: string | null;
  readonly discount?: string | null;
  readonly addition?: string | null;
  readonly freight?: string | null;
  readonly notes?: string | null;
  readonly items: readonly ItemDaVenda[];
}

export interface LinhaDaVenda {
  readonly id: string;
  readonly productId: string;
  readonly description: string;
  readonly unitCode: string;
  readonly quantity: string;
  readonly unitPrice: string;
  readonly discount: string;
  readonly total: string;
}

export interface VendaResumo {
  readonly id: string;
  readonly quoteNumber: string | null;
  readonly orderNumber: string | null;
  readonly customerId: string;
  readonly customerName: string;
  readonly status: EstadoDaVenda;
  readonly total: string;
  readonly issuedAt: Date;
}

export interface VendaDetalhe extends VendaResumo {
  readonly branchId: string;
  readonly warehouseId: string | null;
  readonly salespersonId: string | null;
  readonly itemsTotal: string;
  readonly discount: string;
  readonly addition: string;
  readonly freight: string;
  readonly commissionRate: string | null;
  readonly commissionValue: string | null;
  readonly notes: string | null;
  readonly items: readonly LinhaDaVenda[];
  readonly eventos: readonly {
    readonly fromStatus: string | null;
    readonly toStatus: string;
    readonly reason: string | null;
    readonly occurredAt: Date;
  }[];
  /** Para onde este documento pode ir a partir daqui. */
  readonly proximos: readonly EstadoDaVenda[];
}

export interface PaginaDeVendas {
  readonly items: readonly VendaResumo[];
  readonly page: number;
  readonly pageSize: number;
  readonly total: number;
}

/**
 * Orcamento, pedido e venda.
 *
 * O documento e um so, e o STATUS diz em que momento da conversa ele esta. O
 * servico nao decide sozinho para onde ele pode ir: quem decide e a tabela de
 * transicoes do dominio, e cada mudanca vira uma linha em `sales_order_events`.
 *
 * O efeito de cada passo mora aqui: confirmar reserva, concluir BAIXA o estoque
 * pela porta, devolver estorna. A reserva e derivada - a soma dos pedidos
 * confirmados -, e nao uma tabela propria: uma reserva materializada seria mais
 * um numero para divergir do documento que a originou.
 */
@Injectable()
export class VendasService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(CATALOGO_PARA_VENDA) private readonly catalogo: CatalogoParaVenda,
    @Inject(ESTOQUE_PARA_VENDA) private readonly estoque: EstoqueParaVenda,
  ) {}

  /** Cria o orcamento. Nasce como proposta: nao promete nem reserva nada. */
  async criar(ator: Ator, entrada: EntradaDeVenda): Promise<VendaDetalhe> {
    const cliente = await this.catalogo.cliente(ator.companyId, entrada.customerId);
    if (!cliente) throw new NotFoundException("Cliente não encontrado nesta empresa.");
    if (entrada.items.length === 0) {
      throw new BadRequestException("Um orçamento sem itens não é uma proposta.");
    }

    const linhas = await this.montarItens(ator, entrada.items);
    const totais = totaisDoDocumento(linhas, {
      discount: entrada.discount ?? "0",
      addition: entrada.addition ?? "0",
      freight: entrada.freight ?? "0",
    });

    const id = await withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const escopo = new ScopedDb(tx, { companyId: ator.companyId, userId: ator.userId });
        if (entrada.warehouseId) await this.exigirDeposito(ator, entrada.warehouseId);

        // O numero do ORCAMENTO sai aqui; o de pedido so quando ele virar
        // pedido. Ver a nota sobre as duas numeracoes na migration.
        const numero = await allocateNumber(tx, {
          companyId: ator.companyId,
          branchId: entrada.branchId,
          series: "sales_quote",
          prefix: "ORC",
        });

        const novo = uuidv7();
        await escopo.insertInto(orders, {
          id: novo,
          branchId: entrada.branchId,
          quoteNumber: numero.formatted,
          customerId: entrada.customerId,
          salespersonId: entrada.salespersonId ?? ator.userId,
          status: "quote",
          warehouseId: entrada.warehouseId ?? null,
          itemsTotal: totais.itemsTotal,
          discount: totais.discount,
          addition: totais.addition,
          freight: totais.freight,
          total: totais.total,
          commissionRate: entrada.commissionRate ?? null,
          notes: entrada.notes ?? null,
          issuedAt: new Date(),
          createdBy: ator.userId,
        });

        for (const linha of linhas) {
          await escopo.insertInto(orderItems, {
            id: uuidv7(),
            orderId: novo,
            productId: linha.productId,
            description: linha.description,
            unitCode: linha.unitCode,
            quantity: linha.quantity,
            unitPrice: linha.unitPrice,
            discount: linha.discount,
            total: linha.total,
            createdBy: ator.userId,
          });
        }

        await this.registrarEvento(escopo, novo, null, "quote", null, ator);
        await recordAudit(tx, {
          companyId: ator.companyId,
          userId: ator.userId,
          action: "sales.order.create",
          entityType: "sales_order",
          entityId: novo,
          after: { numero: numero.formatted, total: totais.total, itens: linhas.length },
          ...(ator.ipAddress ? { ipAddress: ator.ipAddress } : {}),
        });

        return novo;
      },
      ator.userId,
    );

    return this.detalhe(ator, id);
  }

  /**
   * Move o documento para o proximo estado, com o efeito que cada passo tem.
   *
   * UM metodo, e nao cinco: a tabela de transicoes e a mesma, o registro do
   * evento e o mesmo, e a conferencia de que a mudanca e permitida precisa
   * acontecer no mesmo lugar sempre. Cinco metodos com a mesma conferencia
   * copiada e onde um deles esquece.
   */
  async mudarEstado(
    ator: Ator,
    id: string,
    destino: EstadoDaVenda,
    motivo?: string | null,
  ): Promise<VendaDetalhe> {
    const { itens, atual } = await withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const escopo = new ScopedDb(tx, { companyId: ator.companyId, userId: ator.userId });
        const venda = await this.exigirVenda(tx, ator, id, true);
        const atual = venda.status as EstadoDaVenda;

        if (!podeIrPara(atual, destino)) {
          throw new BadRequestException(`Uma venda em "${atual}" não pode ir para "${destino}".`);
        }

        const linhas = await tx
          .select()
          .from(orderItems)
          .where(and(eq(orderItems.companyId, ator.companyId), eq(orderItems.orderId, id)));

        const campos: Record<string, unknown> = { status: destino, updatedBy: ator.userId };

        if (destino === "confirmed") {
          // O numero de PEDIDO nasce aqui, e nao antes: orcamento abandonado
          // nao pode queimar numero da serie de pedidos.
          if (!venda.orderNumber) {
            const numero = await allocateNumber(tx, {
              companyId: ator.companyId,
              branchId: venda.branchId,
              series: "sales_order",
              prefix: "PED",
            });
            campos.orderNumber = numero.formatted;
          }
          campos.confirmedAt = new Date();
        }

        if (destino === "fulfilled") {
          if (!venda.warehouseId) {
            throw new BadRequestException(
              "Escolha o depósito de onde a mercadoria sai antes de concluir a venda.",
            );
          }
          campos.fulfilledAt = new Date();
          if (venda.commissionRate) {
            // Congelada no fechamento: mudar a regra amanha nao reescreve o que
            // ja foi pago.
            campos.commissionValue = comissaoDaVenda(
              {
                itemsTotal: venda.itemsTotal,
                discount: venda.discount,
                addition: venda.addition,
                freight: venda.freight,
                total: venda.total,
              },
              venda.commissionRate,
            );
          }
        }

        if (destino === "cancelled" || destino === "returned") campos.closedAt = new Date();

        await escopo.update(orders, campos, eq(orders.id, id));
        await this.registrarEvento(escopo, id, atual, destino, motivo ?? null, ator);
        await recordAudit(tx, {
          companyId: ator.companyId,
          userId: ator.userId,
          action: `sales.order.${destino}`,
          entityType: "sales_order",
          entityId: id,
          before: { status: atual },
          after: { status: destino, motivo: motivo ?? null },
          ...(ator.ipAddress ? { ipAddress: ator.ipAddress } : {}),
        });

        return {
          atual,
          itens: linhas.map((l) => ({
            warehouseId: venda.warehouseId!,
            productId: l.productId,
            quantity: l.quantity,
          })),
        };
      },
      ator.userId,
    );

    // O efeito no ESTOQUE acontece fora da transacao do documento, e de
    // proposito: a baixa e um lancamento no livro de outro modulo, com a
    // transacao dele. Aninhar as duas faria uma recusa de saldo desfazer a
    // mudanca de status - o que parece bom ate a primeira falha de rede, em que
    // o documento voltaria atras sem que ninguem soubesse por que.
    //
    // Se a baixa falhar, o documento fica em `fulfilled` sem movimento, e a
    // reconciliacao do Estoque acha - que e o modo de falha VISIVEL. O inverso
    // - estoque baixado e documento em aberto - some.
    if (destino === "fulfilled") {
      await this.estoque.baixar(ator, id, itens);
    }
    if (destino === "returned" && baixouEstoque(atual)) {
      await this.estoque.devolver(ator, id, itens);
    }

    return this.detalhe(ator, id);
  }

  async detalhe(ator: Ator, id: string): Promise<VendaDetalhe> {
    return withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const venda = await this.exigirVenda(tx, ator, id, false);
        const linhas = await tx
          .select()
          .from(orderItems)
          .where(and(eq(orderItems.companyId, ator.companyId), eq(orderItems.orderId, id)));
        const eventos = await tx
          .select()
          .from(orderEvents)
          .where(and(eq(orderEvents.companyId, ator.companyId), eq(orderEvents.orderId, id)))
          .orderBy(orderEvents.occurredAt);

        const cliente = await this.catalogo.cliente(ator.companyId, venda.customerId);

        return {
          id: venda.id,
          quoteNumber: venda.quoteNumber,
          orderNumber: venda.orderNumber,
          branchId: venda.branchId,
          customerId: venda.customerId,
          customerName: cliente?.name ?? "(cliente removido do cadastro)",
          salespersonId: venda.salespersonId,
          warehouseId: venda.warehouseId,
          status: venda.status as EstadoDaVenda,
          itemsTotal: venda.itemsTotal,
          discount: venda.discount,
          addition: venda.addition,
          freight: venda.freight,
          total: venda.total,
          commissionRate: venda.commissionRate,
          commissionValue: venda.commissionValue,
          notes: venda.notes,
          issuedAt: venda.issuedAt,
          items: linhas.map((l) => ({
            id: l.id,
            productId: l.productId,
            description: l.description,
            unitCode: l.unitCode,
            quantity: l.quantity,
            unitPrice: l.unitPrice,
            discount: l.discount,
            total: l.total,
          })),
          eventos: eventos.map((e) => ({
            fromStatus: e.fromStatus,
            toStatus: e.toStatus,
            reason: e.reason,
            occurredAt: e.occurredAt,
          })),
          proximos: destinosPermitidos(venda.status as EstadoDaVenda),
        };
      },
      ator.userId,
    );
  }

  /** O documento so aceita edicao enquanto e proposta. */
  async atualizar(ator: Ator, id: string, entrada: EntradaDeVenda): Promise<VendaDetalhe> {
    const linhas = await this.montarItens(ator, entrada.items);
    const totais = totaisDoDocumento(linhas, {
      discount: entrada.discount ?? "0",
      addition: entrada.addition ?? "0",
      freight: entrada.freight ?? "0",
    });

    await withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const escopo = new ScopedDb(tx, { companyId: ator.companyId, userId: ator.userId });
        const venda = await this.exigirVenda(tx, ator, id, true);
        if (!aceitaEdicao(venda.status as EstadoDaVenda)) {
          // Editar um pedido confirmado mudaria o que o cliente aceitou;
          // editar uma venda mudaria o que ja saiu do deposito.
          throw new BadRequestException(
            "Só um orçamento aceita edição. Cancele e emita um novo documento.",
          );
        }
        if (entrada.warehouseId) await this.exigirDeposito(ator, entrada.warehouseId);

        await escopo.update(
          orders,
          {
            updatedBy: ator.userId,
            customerId: entrada.customerId,
            warehouseId: entrada.warehouseId ?? null,
            salespersonId: entrada.salespersonId ?? venda.salespersonId,
            commissionRate: entrada.commissionRate ?? null,
            notes: entrada.notes ?? null,
            itemsTotal: totais.itemsTotal,
            discount: totais.discount,
            addition: totais.addition,
            freight: totais.freight,
            total: totais.total,
          },
          eq(orders.id, id),
        );

        // A lista inteira e substituida: um PATCH por item exigiria id estavel
        // de cada linha na tela e um protocolo de diferenca, e substituir e o
        // que a tela realmente faz.
        await tx
          .delete(orderItems)
          .where(and(eq(orderItems.companyId, ator.companyId), eq(orderItems.orderId, id)));
        for (const linha of linhas) {
          await escopo.insertInto(orderItems, {
            id: uuidv7(),
            orderId: id,
            productId: linha.productId,
            description: linha.description,
            unitCode: linha.unitCode,
            quantity: linha.quantity,
            unitPrice: linha.unitPrice,
            discount: linha.discount,
            total: linha.total,
            createdBy: ator.userId,
          });
        }
      },
      ator.userId,
    );

    return this.detalhe(ator, id);
  }

  async listar(
    ator: Ator,
    filtro: { status?: EstadoDaVenda; customerId?: string; page?: number; pageSize?: number } = {},
  ): Promise<PaginaDeVendas> {
    const page = Math.max(1, filtro.page ?? 1);
    const pageSize = Math.min(200, Math.max(1, filtro.pageSize ?? 25));

    return withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const condicoes = [eq(orders.companyId, ator.companyId)];
        if (filtro.status) condicoes.push(eq(orders.status, filtro.status));
        if (filtro.customerId) condicoes.push(eq(orders.customerId, filtro.customerId));
        const onde = and(...condicoes)!;

        const linhas = await tx
          .select()
          .from(orders)
          .where(onde)
          .orderBy(desc(orders.issuedAt))
          .limit(pageSize)
          .offset((page - 1) * pageSize);

        // Um por cliente DISTINTO, e nao um por linha: uma pagina de 25 vendas
        // do mesmo cliente faria 25 idas ao catalogo para a mesma resposta.
        const clientes = new Map<string, string>();
        for (const customerId of new Set(linhas.map((l) => l.customerId))) {
          const cliente = await this.catalogo.cliente(ator.companyId, customerId);
          clientes.set(customerId, cliente?.name ?? "(cliente removido do cadastro)");
        }

        // Contagem e pagina na MESMA transacao e com o MESMO filtro: contar
        // fora dela devolveria um total que nao corresponde a lista quando
        // alguem emite no meio, e a paginacao passaria a pular ou repetir.
        const [contagem] = await tx.select({ total: count() }).from(orders).where(onde);

        return {
          page,
          pageSize,
          total: Number(contagem?.total ?? 0),
          items: linhas.map((l) => ({
            id: l.id,
            quoteNumber: l.quoteNumber,
            orderNumber: l.orderNumber,
            customerId: l.customerId,
            customerName: clientes.get(l.customerId) ?? "",
            status: l.status as EstadoDaVenda,
            total: l.total,
            issuedAt: l.issuedAt,
          })),
        };
      },
      ator.userId,
    );
  }

  /**
   * O que esta RESERVADO para clientes, por produto.
   *
   * Derivado dos pedidos confirmados, e nao materializado numa tabela: uma
   * reserva gravada seria mais um numero para divergir do documento que a
   * originou - e a pergunta "por que ha 3 reservados se nao existe pedido"
   * nao teria resposta.
   */
  async reservado(ator: Ator, productId: string): Promise<string> {
    return withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const linhas = await tx
          .select({ quantity: orderItems.quantity, status: orders.status })
          .from(orderItems)
          .innerJoin(orders, eq(orders.id, orderItems.orderId))
          .where(
            and(eq(orderItems.companyId, ator.companyId), eq(orderItems.productId, productId)),
          );
        const soma = linhas
          .filter((l) => reservaEstoque(l.status as EstadoDaVenda))
          .reduce((total, l) => total + Number.parseFloat(l.quantity), 0);
        return soma.toFixed(6);
      },
      ator.userId,
    );
  }

  /** Os itens, com preco e descricao congelados do catalogo. */
  private async montarItens(
    ator: Ator,
    itens: readonly ItemDaVenda[],
  ): Promise<readonly (LinhaDaVenda & { readonly productId: string })[]> {
    const produtos = await this.catalogo.produtos(
      ator.companyId,
      itens.map((i) => i.productId),
    );

    return itens.map((item) => {
      const produto = produtos.get(item.productId);
      if (!produto) {
        throw new NotFoundException(`Produto não encontrado nesta empresa: ${item.productId}`);
      }
      const preco = item.unitPrice ?? produto.salePrice;
      if (!preco) {
        // Vender sem preco produziria um documento de valor zero que passa
        // despercebido ate a cobranca.
        throw new BadRequestException(
          `O produto ${produto.sku} não tem preço de venda. Informe o preço no item.`,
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
        total: totalDoItem(linha),
      };
    });
  }

  private async exigirDeposito(ator: Ator, warehouseId: string): Promise<void> {
    if (!(await this.estoque.depositoAtivo(ator.companyId, warehouseId))) {
      throw new BadRequestException("Depósito não encontrado ou inativo nesta empresa.");
    }
  }

  private async exigirVenda(
    tx: Executor,
    ator: Ator,
    id: string,
    travar: boolean,
  ): Promise<typeof orders.$inferSelect> {
    // `FOR UPDATE` na mudanca de estado: duas confirmacoes simultaneas do mesmo
    // documento passariam as duas pela tabela de transicoes, e a segunda
    // emitiria um segundo numero de pedido para o mesmo papel.
    const consulta = tx
      .select()
      .from(orders)
      .where(and(eq(orders.companyId, ator.companyId), eq(orders.id, id)))
      .limit(1);
    const [venda] = await (travar ? consulta.for("update") : consulta);
    if (!venda) throw new NotFoundException("Venda não encontrada nesta empresa.");
    return venda;
  }

  private async registrarEvento(
    escopo: ScopedDb,
    orderId: string,
    de: EstadoDaVenda | null,
    para: EstadoDaVenda,
    motivo: string | null,
    ator: Ator,
  ): Promise<void> {
    await escopo.insertInto(orderEvents, {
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

function destinosPermitidos(estado: EstadoDaVenda): readonly EstadoDaVenda[] {
  return (["quote", "confirmed", "fulfilled", "cancelled", "returned"] as const).filter((destino) =>
    podeIrPara(estado, destino),
  );
}
