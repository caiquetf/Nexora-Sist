import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { DATABASE } from "@nexora/api-kit";
import { recordAudit, withTenantTransaction, type Database } from "@nexora/core";
import { and, desc, eq, isNull, sql } from "drizzle-orm";
import { uuidv7 } from "uuidv7";
import {
  CATALOGO_DA_LOJA,
  VENDAS_DA_LOJA,
  type CatalogoDaLoja,
  type VendaCriada,
  type VendasDaLoja,
} from "./ports.js";
import { faltaPara, podeAtenderAgora } from "../domain/disponibilidade.js";
import { motivoDeNaoPoder, type EstadoDoPedido, type MotivoDeRecusa } from "../domain/pedido.js";
import { confereComOCanal, totalDoPedido, totalDosItens } from "../domain/preco.js";
import { VitrineService } from "./vitrine.service.js";
import { channels, orderItems, orders } from "../schema/ecommerce.js";

export interface Ator {
  readonly companyId: string;
  readonly userId: string;
  readonly ipAddress?: string | undefined;
}

export interface ItemRecebido {
  readonly productId: string;
  readonly quantity: string;
  readonly unitPrice: string;
  readonly discount?: string | null;
}

export interface PedidoRecebido {
  readonly channelId: string;
  readonly externalId: string;
  readonly externalNumber?: string | null;
  readonly placedAt?: Date | null;
  readonly customerName: string;
  readonly customerDocument?: string | null;
  readonly customerEmail?: string | null;
  readonly customerPhone?: string | null;
  readonly shippingAddress?: string | null;
  readonly shippingCity?: string | null;
  readonly shippingState?: string | null;
  readonly shippingZip?: string | null;
  readonly freight?: string | null;
  readonly discount?: string | null;
  readonly channelTotal?: string | null;
  readonly items: readonly ItemRecebido[];
}

/**
 * O PEDIDO QUE CHEGA DE FORA.
 *
 * Duas coisas desenham este servico, e as duas vem de a outra ponta nao ser
 * confiavel:
 *
 * 1. **A idempotencia e do BANCO.** O marketplace reentrega o mesmo aviso
 *    quando nao recebe confirmacao rapido. "Consulta se ja existe, se nao
 *    existir insere" sao duas transacoes com uma janela no meio, e duas
 *    entregas simultaneas passam por ela juntas: as duas consultam, as duas nao
 *    acham, as duas inserem. O indice unico transforma a segunda em conflito, e
 *    o conflito nao depende de sorte de agendamento.
 *
 * 2. **O aceite chama Vendas FORA da transacao.** A porta abre a propria
 *    transacao, e chama-la de dentro de outra pega uma segunda conexao do pool
 *    com a primeira ainda na mao - com requisicoes simultaneas suficientes, a
 *    API trava inteira, sem erro e sem log (CLAUDE.md, defeito 2).
 */
@Injectable()
export class PedidosService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(CATALOGO_DA_LOJA) private readonly catalogo: CatalogoDaLoja,
    @Inject(VENDAS_DA_LOJA) private readonly vendas: VendasDaLoja,
    private readonly vitrine: VitrineService,
  ) {}

  // -------------------------------------------------------------------------
  // Receber
  // -------------------------------------------------------------------------

  /**
   * Registra um pedido vindo do canal.
   *
   * NAO recusa por falta de estoque. Parece errado e nao e: o cliente ja pagou
   * do outro lado, e o pedido precisa existir aqui para alguem decidir o que
   * fazer com ele - separar do outro deposito, comprar do fornecedor, ou
   * recusar com motivo. Um pedido silenciosamente descartado seria uma venda
   * paga que o sistema nao sabe que existe, e o cliente cobraria o envio.
   *
   * A conferencia de estoque acontece no ACEITE, onde ha uma pessoa para ler a
   * resposta.
   */
  async receber(ator: Ator, entrada: PedidoRecebido) {
    if (entrada.items.length === 0) {
      // Isto e defeito nosso ou do adaptador, e nao do comprador: lancar esta
      // certo. O que nunca pode lancar e a ausencia de resposta de rede.
      throw new BadRequestException("Um pedido sem itens não é um pedido.");
    }

    const canal = await this.canal(ator.companyId, entrada.channelId);

    // O catalogo e uma PORTA: fica fora da transacao, e o valor entra nela
    // buscado de antemao.
    const ids = entrada.items.map((i) => i.productId);
    const produtos = await this.catalogo.produtos(ator.companyId, ids);
    for (const id of ids) {
      if (!produtos.has(id)) {
        throw new BadRequestException(`O produto ${id} não existe nesta empresa.`);
      }
    }

    const linhas = entrada.items.map((item) => {
      const produto = produtos.get(item.productId)!;
      const desconto = item.discount ?? "0";
      return {
        productId: item.productId,
        // A DESCRICAO E CONGELADA, como em toda linha de documento deste
        // sistema: ler o nome do cadastro na hora de imprimir faria o pedido
        // mudar sozinho quando alguem renomeasse o produto.
        description: produto.name,
        unitCode: produto.unitCode,
        quantity: item.quantity,
        unitPrice: item.unitPrice,
        discount: desconto,
        total: totalDosItens([
          { quantity: item.quantity, unitPrice: item.unitPrice, discount: desconto },
        ]),
      };
    });

    const frete = entrada.freight ?? "0";
    const desconto = entrada.discount ?? "0";
    const itemsTotal = totalDosItens(linhas);
    const total = totalDoPedido(linhas, frete, desconto);
    // Divergencia NAO derruba o pedido: derrubar faria a loja recusar venda boa
    // por um centavo de arredondamento do marketplace. Marca para conferencia.
    const divergent = !confereComOCanal(total, entrada.channelTotal ?? null);

    const id = uuidv7();
    try {
      return await withTenantTransaction(
        this.db,
        ator.companyId,
        async (tx) => {
          const [pedido] = await tx
            .insert(orders)
            .values({
              id,
              companyId: ator.companyId,
              channelId: canal.id,
              branchId: canal.branchId,
              externalId: entrada.externalId,
              externalNumber: entrada.externalNumber ?? null,
              status: "recebido",
              customerName: entrada.customerName,
              customerDocument: entrada.customerDocument ?? null,
              customerEmail: entrada.customerEmail ?? null,
              customerPhone: entrada.customerPhone ?? null,
              shippingAddress: entrada.shippingAddress ?? null,
              shippingCity: entrada.shippingCity ?? null,
              shippingState: entrada.shippingState ?? null,
              shippingZip: entrada.shippingZip ?? null,
              itemsTotal,
              freight: frete,
              discount: desconto,
              total,
              channelTotal: entrada.channelTotal ?? null,
              divergent,
              placedAt: entrada.placedAt ?? new Date(),
              createdBy: ator.userId,
              updatedBy: ator.userId,
            })
            .returning();

          await tx.insert(orderItems).values(
            linhas.map((l) => ({
              companyId: ator.companyId,
              orderId: id,
              ...l,
              createdBy: ator.userId,
              updatedBy: ator.userId,
            })),
          );

          await recordAudit(tx, {
            companyId: ator.companyId,
            userId: ator.userId,
            action: "ecommerce.order.received",
            entityType: "ecommerce_order",
            entityId: id,
            after: { canal: canal.code, externo: entrada.externalId, itens: linhas.length },
            ipAddress: ator.ipAddress,
          });

          return { ...this.resumo(pedido!), jaExistia: false };
        },
        ator.userId,
      );
    } catch (erro) {
      // A REENTREGA CHEGOU. Nao e erro: e a mesma compra, de novo. Devolver o
      // pedido que ja existe faz o adaptador do canal receber confirmacao e
      // parar de tentar - e nao cria a segunda venda.
      if (codigoDoPostgres(erro) === "23505") {
        const existente = await this.porExterno(ator.companyId, canal.id, entrada.externalId);
        if (existente) return { ...existente, jaExistia: true };
      }
      throw erro;
    }
  }

  // -------------------------------------------------------------------------
  // Aceitar
  // -------------------------------------------------------------------------

  /**
   * Aceita o pedido: ele vira uma VENDA.
   *
   * A ordem importa e e esta:
   *
   *   1. le o pedido e confere o estado (transacao curta, so leitura);
   *   2. confere a disponibilidade de cada item;
   *   3. cria a venda pela PORTA, fora de qualquer transacao;
   *   4. grava o vinculo numa transacao propria.
   *
   * O passo 3 fora da transacao e obrigatorio (defeito 2). E dois aceites
   * simultaneos nao podem chegar os dois a ele: antes da porta, o pedido e
   * REIVINDICADO com `UPDATE ... WHERE accepting_at IS NULL`, e so quem
   * reivindicou cria a venda.
   *
   * Este comentario dizia antes que "o gatilho do banco recusa trocar a venda
   * de um pedido ja aceito: o segundo aceite bate na parede". Batia - mas
   * DEPOIS de a venda ter sido criada, e sobrava uma venda concluida sem
   * pedido nenhum apontando para ela. O gatilho continua la; a parede agora
   * fica antes da porta.
   */
  async aceitar(ator: Ator, pedidoId: string, customerId: string) {
    const pedido = await this.detalhe(ator.companyId, pedidoId);

    const impedimento = motivoDeNaoPoder(pedido.status as EstadoDoPedido, "aceito");
    if (impedimento) throw new ConflictException(impedimento);

    // O cliente da venda e um parceiro do cadastro, escolhido por uma PESSOA. O
    // pedido guarda o nome que o comprador digitou; criar parceiro automatico
    // encheria o cadastro de linhas que ninguem pediu.
    const cliente = await this.catalogo.cliente(ator.companyId, customerId);
    if (!cliente) {
      throw new BadRequestException(
        "O cliente escolhido não existe nesta empresa ou não está marcado como cliente.",
      );
    }

    const canal = await this.canal(ator.companyId, pedido.channelId);
    const resolvido = {
      companyId: ator.companyId,
      channelId: canal.id,
      warehouseId: canal.warehouseId,
      branchId: canal.branchId,
      safetyStock: canal.safetyStock,
      nome: canal.name,
    };

    // A CONFERENCIA DE ESTOQUE ACONTECE AQUI, e nao no recebimento: aqui ha
    // alguem para ler a resposta e decidir.
    //
    // Ela pergunta contra o COMPROMETIDO - venda ja criada e reserva de
    // seguranca -, e nao contra o pendente. Os outros pedidos em `recebido` nao
    // sao compromisso: conta-los faria dois pedidos de 3 com 5 no galpao
    // recusarem os dois, e a loja diria "sem estoque" com a prateleira cheia.
    // Quem aceitar primeiro leva; o aceite e o que cria o compromisso.
    for (const item of pedido.items) {
      const promessas = await this.vitrine.promessasDe(resolvido, item.productId);
      if (!podeAtenderAgora(promessas, item.quantity)) {
        const falta = faltaPara(promessas, item.quantity);
        throw new ConflictException(
          `Sem estoque para ${item.description}: faltam ${falta} para atender este pedido. ` +
            "Transfira de outro depósito, compre do fornecedor, ou recuse o pedido com o motivo.",
        );
      }
    }

    // A REIVINDICACAO, antes da porta.
    //
    // Tudo acima e leitura, e dois operadores passam por ela juntos. Daqui em
    // diante so passa um: `WHERE accepting_at IS NULL` na propria escrita, e e
    // a contagem de linhas - e nao a leitura do comeco - que decide quem cria a
    // venda. Sem isto, as duas requisicoes chamavam a porta e as duas criavam
    // venda; a segunda so descobria o conflito DEPOIS, no gatilho.
    await this.reivindicarAceite(ator, pedidoId);

    // PORTA, fora de transacao.
    let venda: VendaCriada;
    try {
      venda = await this.vendas.venderDaLoja(
        { companyId: ator.companyId, userId: ator.userId },
        {
          branchId: canal.branchId,
          customerId: cliente.id,
          warehouseId: canal.warehouseId,
          freight: pedido.freight,
          discount: pedido.discount,
          notes: `Pedido ${pedido.externalNumber ?? pedido.externalId} — ${canal.name}`,
          items: pedido.items.map((i) => ({
            productId: i.productId,
            quantity: i.quantity,
            unitPrice: i.unitPrice,
            discount: i.discount,
          })),
        },
      );
    } catch (erro) {
      // Devolve a vaga: uma venda recusada - saldo, rede - deixaria o pedido
      // preso em "sendo aceito" para sempre, sem aceite e sem recusa possiveis.
      await this.liberarAceite(ator, pedidoId);
      throw erro;
    }

    return withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const [atualizado] = await tx
          .update(orders)
          .set({
            status: "aceito",
            saleId: venda.id,
            acceptedAt: new Date(),
            acceptingAt: null,
            updatedBy: ator.userId,
          })
          .where(
            and(
              eq(orders.companyId, ator.companyId),
              eq(orders.id, pedidoId),
              eq(orders.status, "recebido"),
            ),
          )
          .returning();

        await recordAudit(tx, {
          companyId: ator.companyId,
          userId: ator.userId,
          action: "ecommerce.order.accepted",
          entityType: "ecommerce_order",
          entityId: pedidoId,
          after: { vendaId: venda.id, numero: venda.numero, clienteId: cliente.id },
          ipAddress: ator.ipAddress,
        });

        return { ...this.resumo(atualizado!), venda };
      },
      ator.userId,
    );
  }

  // -------------------------------------------------------------------------
  // Recusar e cancelar
  // -------------------------------------------------------------------------

  /** A empresa nao vai atender. Motivo obrigatorio, e fechado. */
  async recusar(ator: Ator, pedidoId: string, motivo: MotivoDeRecusa, observacao?: string | null) {
    return this.encerrar(ator, pedidoId, "recusado", motivo, observacao ?? null);
  }

  /** O cliente ou o canal desistiu. Sem motivo nosso: a decisao nao foi nossa. */
  async cancelar(ator: Ator, pedidoId: string, observacao?: string | null) {
    return this.encerrar(ator, pedidoId, "cancelado", null, observacao ?? null);
  }

  /**
   * Toma a vaga de aceitar este pedido, ou recusa.
   *
   * A condicao inteira esta NA ESCRITA - `status = 'recebido'` e
   * `accepting_at IS NULL` -, e nao numa leitura anterior: e isso que faz de
   * duas requisicoes simultaneas uma atualizar uma linha e a outra, zero.
   */
  private async reivindicarAceite(ator: Ator, pedidoId: string): Promise<void> {
    const tomada = await withTenantTransaction(
      this.db,
      ator.companyId,
      (tx) =>
        tx
          .update(orders)
          .set({ acceptingAt: new Date(), updatedBy: ator.userId })
          .where(
            and(
              eq(orders.companyId, ator.companyId),
              eq(orders.id, pedidoId),
              eq(orders.status, "recebido"),
              isNull(orders.acceptingAt),
            ),
          )
          .returning({ id: orders.id }),
      ator.userId,
    );
    if (tomada.length === 0) {
      throw new ConflictException(
        "Este pedido já está sendo aceito por outra pessoa, ou acabou de mudar. " +
          "Atualize a tela para ver como ele ficou.",
      );
    }
  }

  /** Devolve a vaga, quando a porta de Vendas recusou a venda. */
  private async liberarAceite(ator: Ator, pedidoId: string): Promise<void> {
    await withTenantTransaction(
      this.db,
      ator.companyId,
      (tx) =>
        tx
          .update(orders)
          .set({ acceptingAt: null, updatedBy: ator.userId })
          .where(and(eq(orders.companyId, ator.companyId), eq(orders.id, pedidoId))),
      ator.userId,
    );
  }

  private async encerrar(
    ator: Ator,
    pedidoId: string,
    destino: "recusado" | "cancelado",
    motivo: MotivoDeRecusa | null,
    observacao: string | null,
  ) {
    return withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const [atual] = await tx
          .select({ status: orders.status })
          .from(orders)
          .where(and(eq(orders.companyId, ator.companyId), eq(orders.id, pedidoId)))
          .limit(1);
        if (!atual) throw new NotFoundException("Pedido não encontrado.");

        const impedimento = motivoDeNaoPoder(atual.status as EstadoDoPedido, destino);
        if (impedimento) throw new ConflictException(impedimento);

        const [atualizado] = await tx
          .update(orders)
          .set({
            status: destino,
            refusalReason: motivo,
            refusalNote: observacao,
            updatedBy: ator.userId,
          })
          .where(
            and(
              eq(orders.companyId, ator.companyId),
              eq(orders.id, pedidoId),
              // A leitura acima nao trava. Sem estas duas condicoes NA ESCRITA,
              // uma recusa simultanea a um aceite sobrescrevia o estado: o
              // pedido virava "recusado" com a venda sendo criada, e o cliente
              // recebia a mercadoria de um pedido que a loja disse ter recusado.
              eq(orders.status, "recebido"),
              isNull(orders.acceptingAt),
            ),
          )
          .returning();
        if (!atualizado) {
          throw new ConflictException(
            "Este pedido está sendo aceito por outra pessoa agora, ou acabou de mudar. " +
              "Atualize a tela para ver como ele ficou.",
          );
        }

        await recordAudit(tx, {
          companyId: ator.companyId,
          userId: ator.userId,
          action: `ecommerce.order.${destino}`,
          entityType: "ecommerce_order",
          entityId: pedidoId,
          before: { status: atual.status },
          after: { status: destino, motivo, observacao },
          ipAddress: ator.ipAddress,
        });

        return this.resumo(atualizado!);
      },
      ator.userId,
    );
  }

  // -------------------------------------------------------------------------
  // Leitura
  // -------------------------------------------------------------------------

  async listar(
    companyId: string,
    filtro: { readonly status?: string; readonly limite?: number } = {},
  ) {
    const limite = Math.min(Math.max(filtro.limite ?? 50, 1), 200);
    return withTenantTransaction(this.db, companyId, async (tx) =>
      tx
        .select({
          id: orders.id,
          channelId: orders.channelId,
          externalId: orders.externalId,
          externalNumber: orders.externalNumber,
          status: orders.status,
          customerName: orders.customerName,
          total: orders.total,
          divergent: orders.divergent,
          placedAt: orders.placedAt,
          saleId: orders.saleId,
        })
        .from(orders)
        .where(
          and(
            eq(orders.companyId, companyId),
            // O filtro vai no SQL. Trazer uma janela e filtrar aqui faria o
            // pedido fora da janela sumir da fila - e a loja diria que nao ha
            // pedido a atender enquanto ha (CLAUDE.md, defeito 3).
            filtro.status ? eq(orders.status, filtro.status) : sql`true`,
          ),
        )
        .orderBy(desc(orders.placedAt))
        .limit(limite),
    );
  }

  async detalhe(companyId: string, pedidoId: string) {
    return withTenantTransaction(this.db, companyId, async (tx) => {
      const [pedido] = await tx
        .select()
        .from(orders)
        .where(and(eq(orders.companyId, companyId), eq(orders.id, pedidoId)))
        .limit(1);
      if (!pedido) throw new NotFoundException("Pedido não encontrado.");

      // Dentro da MESMA transacao: `withTenantTransaction` sobre `this.db`
      // pegaria outra conexao do pool, que nao enxerga escrita ainda nao
      // commitada (CLAUDE.md).
      const itens = await tx
        .select()
        .from(orderItems)
        .where(and(eq(orderItems.companyId, companyId), eq(orderItems.orderId, pedidoId)));

      return { ...pedido, items: itens };
    });
  }

  private async porExterno(companyId: string, channelId: string, externalId: string) {
    return withTenantTransaction(this.db, companyId, async (tx) => {
      const [pedido] = await tx
        .select()
        .from(orders)
        .where(
          and(
            eq(orders.companyId, companyId),
            eq(orders.channelId, channelId),
            eq(orders.externalId, externalId),
          ),
        )
        .limit(1);
      return pedido ? this.resumo(pedido) : null;
    });
  }

  private async canal(companyId: string, channelId: string) {
    return withTenantTransaction(this.db, companyId, async (tx) => {
      const [canal] = await tx
        .select()
        .from(channels)
        .where(and(eq(channels.companyId, companyId), eq(channels.id, channelId)))
        .limit(1);
      if (!canal) throw new NotFoundException("Canal não encontrado.");
      if (!canal.isActive) {
        throw new ConflictException(
          `O canal ${canal.name} está desligado. Religue-o para voltar a receber pedidos.`,
        );
      }
      return canal;
    });
  }

  private resumo(pedido: typeof orders.$inferSelect) {
    return {
      id: pedido.id,
      channelId: pedido.channelId,
      externalId: pedido.externalId,
      externalNumber: pedido.externalNumber,
      status: pedido.status,
      customerName: pedido.customerName,
      itemsTotal: pedido.itemsTotal,
      freight: pedido.freight,
      discount: pedido.discount,
      total: pedido.total,
      channelTotal: pedido.channelTotal,
      divergent: pedido.divergent,
      saleId: pedido.saleId,
      placedAt: pedido.placedAt,
    };
  }
}

/**
 * O SQLSTATE, procurado na CADEIA de causas.
 *
 * O drizzle embrulha o erro do driver, e o codigo fica na causa. Ler
 * `erro.code` direto devolve `undefined` sempre - e a reentrega do marketplace
 * viraria 500 em vez de "ja recebido", com o canal tentando de novo em seguida.
 */
function codigoDoPostgres(erro: unknown): string | undefined {
  let atual: unknown = erro;
  for (let salto = 0; salto < 5 && atual; salto += 1) {
    const codigo = (atual as { code?: unknown }).code;
    if (typeof codigo === "string") return codigo;
    atual = (atual as { cause?: unknown }).cause;
  }
  return undefined;
}
