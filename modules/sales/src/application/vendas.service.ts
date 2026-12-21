import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from "@nestjs/common";
import { DATABASE } from "@nexora/api-kit";
import {
  ScopedDb,
  allocateNumber,
  branches,
  motivoDoBanco,
  paraInteiro,
  paraTexto,
  recordAudit,
  userCompanyAccess,
  withTenantTransaction,
  type Database,
  type Executor,
} from "@nexora/core";
import { and, asc, count, desc, eq, inArray, sql } from "drizzle-orm";
import { uuidv7 } from "uuidv7";
import {
  ESTADOS_QUE_RESERVAM,
  aceitaEdicao,
  baixouEstoque,
  podeIrPara,
  type EstadoDaVenda,
} from "../domain/estado.js";
import {
  comissaoDaVenda,
  somarDecimais,
  totaisDoDocumento,
  totalDoItem,
} from "../domain/totais.js";
import {
  discountPolicy,
  discountUserLimits,
  orderDeposits,
  orderEvents,
  orderItems,
  orders,
} from "../schema/sales.js";
import { conferirDescontos, descontoDePagamentoPorLinha } from "../domain/desconto.js";
import { premioNaCompra } from "../domain/fidelidade.js";
import {
  estornarNaTransacao,
  ganharNaTransacao,
  programaNaTransacao,
  resgatarNaTransacao,
  selosNaTransacao,
} from "./fidelidade.service.js";
import { saldoAPagar, sinaisPorDia, type FormaDoSinal } from "../domain/sinal.js";
import {
  CATALOGO_PARA_VENDA,
  ESTOQUE_PARA_VENDA,
  FINANCEIRO_DA_VENDA,
  type CatalogoParaVenda,
  type EstoqueParaVenda,
  type FinanceiroDaVenda,
  type TetoDeDesconto,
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
  /** Data prometida ao cliente (AAAA-MM-DD), na encomenda. */
  readonly expectedDate?: string | null;
  readonly items: readonly ItemDaVenda[];
}

export interface OpcoesDoBalcao {
  /** Preco e desconto ja pagos pelo cliente fora daqui (pedido da loja virtual). */
  readonly descontoJaCombinado?: boolean;
  /** O cliente quis o desconto de pagamento, e paga nestas formas. */
  readonly pagamento?: { readonly comDesconto: boolean; readonly formas: readonly string[] };
  /**
   * Cartao fidelidade. `ganhar`: o cliente foi IDENTIFICADO no balcao (o
   * consumidor padrao nao junta selo). `resgatar`: usa o premio nesta compra.
   */
  readonly fidelidade?: { readonly ganhar?: boolean; readonly resgatar?: boolean };
}

const NOMES_DAS_FORMAS: Readonly<Record<string, string>> = {
  cash: "dinheiro",
  pix: "Pix",
  debit: "débito",
  credit: "crédito",
  voucher: "vale",
  other: "outra forma",
};

function nomeDaForma(forma: string): string {
  return NOMES_DAS_FORMAS[forma] ?? forma;
}

export interface SinalDaVenda {
  readonly id: string;
  readonly kind: "deposit" | "refund";
  readonly amount: string;
  readonly method: string;
  readonly receivedAt: Date;
  readonly notes: string | null;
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
  readonly expectedDate: string | null;
  /** Sinal recebido, liquido das devolucoes. */
  readonly depositTotal: string;
  /** Parte do desconto dos itens que veio da regra de pagamento (Pix/dinheiro). */
  readonly paymentDiscount: string;
  /** O premio do cartao fidelidade usado nesta venda. */
  readonly loyaltyDiscount: string;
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
  /** Concluida, mas a mercadoria ainda nao saiu: a baixa foi recusada e cabe retomar. */
  readonly baixaPendente: boolean;
  readonly sinais: readonly SinalDaVenda[];
  /** O que falta pagar: total menos o sinal. */
  readonly saldoAPagar: string;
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
  private readonly log = new Logger("VendasService");

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(CATALOGO_PARA_VENDA) private readonly catalogo: CatalogoParaVenda,
    @Inject(ESTOQUE_PARA_VENDA) private readonly estoque: EstoqueParaVenda,
    @Inject(FINANCEIRO_DA_VENDA) private readonly financeiro: FinanceiroDaVenda,
  ) {}

  /** Cria o orcamento. Nasce como proposta: nao promete nem reserva nada. */
  async criar(ator: Ator, entrada: EntradaDeVenda): Promise<VendaDetalhe> {
    const cliente = await this.catalogo.cliente(ator.companyId, entrada.customerId);
    if (!cliente) throw new NotFoundException("Cliente não encontrado nesta empresa.");
    if (entrada.items.length === 0) {
      throw new BadRequestException("Um orçamento sem itens não é uma proposta.");
    }

    const linhas = await this.montarItens(ator, entrada.customerId, entrada.items);
    await this.conferirDesconto(ator, linhas, entrada.discount ?? "0");
    const totais = totaisDoDocumento(linhas, {
      discount: entrada.discount ?? "0",
      addition: entrada.addition ?? "0",
      freight: entrada.freight ?? "0",
    });
    // Tudo que passa por uma PORTA acontece antes de abrir a transacao. A porta
    // abre a transacao dela, e chama-la de dentro desta pegaria uma segunda
    // conexao do pool enquanto esta segura a primeira: com `max` conexoes e
    // nenhum tempo limite de espera, `max` requisicoes simultaneas travam a API
    // para sempre - sem erro, sem log, sem voltar.
    if (entrada.warehouseId) await this.exigirDeposito(ator, entrada.warehouseId);

    const id = await withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const escopo = new ScopedDb(tx, { companyId: ator.companyId, userId: ator.userId });
        await this.exigirFilial(tx, ator, entrada.branchId);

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
          expectedDate: entrada.expectedDate ?? null,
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
   * A venda de BALCAO: nasce concluida, num passo so.
   *
   * Existe para o PDV, e a razao e a mesma que faz um caixa ser um caixa: o
   * cliente esta na frente, e o documento nao passa por orcamento nem por
   * pedido - ele ja e a venda. Fazer o balcao chamar `criar` e depois duas
   * transicoes seriam tres transacoes: uma queda de rede entre elas deixaria
   * um orcamento pendurado no meio do movimento, e o operador nao tem como
   * saber disso com a fila esperando.
   *
   * A ORDEM dos efeitos e a mesma de `mudarEstado`, e pelo mesmo motivo: o
   * documento numa transacao, e o estoque e o titulo FORA dela, cada um no
   * livro do seu modulo. Aninhá-los faria uma recusa de saldo desfazer a venda
   * que ja aconteceu no balcao.
   *
   * Quem chama e a ponte do PDV, e nao a borda HTTP de Vendas: uma rota que
   * criasse venda concluida sem passar pelo caixa seria um caminho de baixar
   * estoque sem conferencia nenhuma.
   */
  /**
   * Os itens, o desconto de pagamento e os totais do balcao, SEM gravar nada.
   *
   * O caixa pergunta isto antes de vender, para conferir o pagamento contra o
   * total real: conferido so depois, um Pix que nao cobre deixaria a venda
   * registrada e sem pagamento, com o cliente na frente.
   */
  async simularBalcao(
    ator: Ator,
    entrada: EntradaDeVenda,
    opcoes: OpcoesDoBalcao = {},
  ): Promise<{
    readonly total: string;
    readonly descontoDePagamento: string;
    readonly premio: string;
  }> {
    const cliente = await this.catalogo.cliente(ator.companyId, entrada.customerId);
    if (!cliente) throw new NotFoundException("Cliente não encontrado nesta empresa.");
    const { totais, descontoDePagamento, premio } = await this.prepararBalcao(
      ator,
      entrada,
      opcoes,
    );
    return { total: totais.total, descontoDePagamento, premio: premio.valor };
  }

  private async prepararBalcao(ator: Ator, entrada: EntradaDeVenda, opcoes: OpcoesDoBalcao) {
    const montadas = await this.montarItens(ator, entrada.customerId, entrada.items);
    const descontoDoDocumento = entrada.discount ?? "0";

    // O premio do cartao, antes do desconto de pagamento: os 10% do Pix valem
    // sobre o que o cliente PAGA, e nao sobre a parte paga com o premio.
    const premio = opcoes.fidelidade?.resgatar
      ? await this.premioDoCartao(ator, entrada.customerId, montadas, descontoDoDocumento)
      : { valor: "0", selos: 0 };
    const docComPremio = somarDecimais([descontoDoDocumento, premio.valor]);

    let porLinha: readonly string[] = montadas.map(() => "0");
    if (opcoes.pagamento?.comDesconto) {
      const regra = await this.regraDePagamento(ator);
      if (paraInteiro(regra.percentual) === 0n) {
        throw new BadRequestException("A loja não tem desconto de pagamento configurado.");
      }
      const fora = opcoes.pagamento.formas.filter((f) => !regra.formas.includes(f));
      if (opcoes.pagamento.formas.length === 0 || fora.length > 0) {
        throw new BadRequestException(
          `O desconto de pagamento vale só para ${regra.formas.map(nomeDaForma).join(" ou ")}: ` +
            "tire o desconto ou receba tudo numa dessas formas.",
        );
      }
      porLinha = descontoDePagamentoPorLinha(
        montadas.map((l) => ({
          descricao: l.description,
          sugerido: l.sugerido,
          unitPrice: l.unitPrice,
          quantity: l.quantity,
          discount: l.discount,
          teto: l.teto,
        })),
        docComPremio,
        regra.percentual,
      );
    }
    const descontoDePagamento = somarDecimais(porLinha);

    // O pedido da loja virtual chega com preco e desconto ja pagos pelo
    // cliente no canal: quem aceita o pedido nao esta concedendo desconto, e o
    // limite DELE nao se aplica.
    if (!opcoes.descontoJaCombinado) {
      await this.conferirDesconto(ator, montadas, descontoDoDocumento, descontoDePagamento);
    }

    // O desconto de pagamento entra no desconto de cada item DEPOIS da
    // conferencia: a conferencia o recebe a parte, para conta-lo uma vez so.
    const linhas = montadas.map((l, i) => {
      const extra = porLinha[i]!;
      if (paraInteiro(extra) === 0n) return l;
      const discount = somarDecimais([l.discount, extra]);
      return { ...l, discount, total: totalDoItem({ ...l, discount }) };
    });
    // O premio entra no desconto do documento, como a nota quer; a coluna
    // `loyalty_discount` registra quanto dele foi isso.
    const totais = totaisDoDocumento(linhas, {
      discount: docComPremio,
      addition: entrada.addition ?? "0",
      freight: entrada.freight ?? "0",
    });
    return { linhas, totais, descontoDePagamento, premio };
  }

  /**
   * O premio que entra nesta compra, conferido ANTES de a venda existir.
   *
   * O banco confere de novo no lancamento, com o cartao travado: dois caixas
   * usando o mesmo premio ao mesmo tempo, o segundo e recusado la.
   */
  private async premioDoCartao(
    ator: Ator,
    customerId: string,
    linhas: readonly LinhaDaVenda[],
    descontoDoDocumento: string,
  ): Promise<{ readonly valor: string; readonly selos: number }> {
    const { programa, selos } = await withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => ({
        programa: await programaNaTransacao(tx, ator.companyId),
        selos: await selosNaTransacao(tx, ator.companyId, customerId),
      }),
      ator.userId,
    );
    if (!programa.isActive) {
      throw new BadRequestException("O cartão fidelidade está desligado nesta loja.");
    }
    if (selos < programa.stampsForReward) {
      throw new BadRequestException(
        `O cartão deste cliente tem ${selos} selo(s); o prêmio precisa de ${programa.stampsForReward}.`,
      );
    }
    const antes = paraInteiro(somarDecimais(linhas.map((l) => l.total)));
    const restante = antes - paraInteiro(descontoDoDocumento);
    const valor = premioNaCompra(programa.rewardAmount, paraTexto(restante > 0n ? restante : 0n));
    if (paraInteiro(valor) === 0n) {
      throw new BadRequestException("O prêmio precisa de uma compra com valor para abater.");
    }
    return { valor, selos: programa.stampsForReward };
  }

  /** O desconto de pagamento da loja. Sem politica gravada, nao ha. */
  async regraDePagamento(
    ator: Ator,
  ): Promise<{ readonly percentual: string; readonly formas: readonly string[] }> {
    return withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const [politica] = await tx
          .select({
            percentual: discountPolicy.paymentDiscountPercent,
            formas: discountPolicy.paymentDiscountMethods,
          })
          .from(discountPolicy)
          .where(eq(discountPolicy.companyId, ator.companyId))
          .limit(1);
        return politica ?? { percentual: "0", formas: ["cash", "pix"] };
      },
      ator.userId,
    );
  }

  async venderNoBalcao(
    ator: Ator,
    entrada: EntradaDeVenda,
    opcoes: OpcoesDoBalcao = {},
  ): Promise<VendaDetalhe> {
    const cliente = await this.catalogo.cliente(ator.companyId, entrada.customerId);
    if (!cliente) throw new NotFoundException("Cliente não encontrado nesta empresa.");
    if (entrada.items.length === 0) {
      throw new BadRequestException("Uma venda sem itens não é uma venda.");
    }
    if (!entrada.warehouseId) {
      throw new BadRequestException("O balcão precisa saber de qual depósito a mercadoria sai.");
    }

    const { linhas, totais, descontoDePagamento, premio } = await this.prepararBalcao(
      ator,
      entrada,
      opcoes,
    );
    // Porta ANTES da transacao, sempre (CLAUDE.md, defeito 2).
    await this.exigirDeposito(ator, entrada.warehouseId);

    const id = await withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const escopo = new ScopedDb(tx, { companyId: ator.companyId, userId: ator.userId });
        await this.exigirFilial(tx, ator, entrada.branchId);

        // As DUAS numeracoes de uma vez. O balcao nao tem orcamento abandonado
        // para proteger - o documento nasce vendido -, e emitir so a de pedido
        // deixaria a venda sem o numero que o resto do sistema usa para
        // identificar o documento antes de ele virar pedido.
        const orcamento = await allocateNumber(tx, {
          companyId: ator.companyId,
          branchId: entrada.branchId,
          series: "sales_quote",
          prefix: "ORC",
        });
        const pedido = await allocateNumber(tx, {
          companyId: ator.companyId,
          branchId: entrada.branchId,
          series: "sales_order",
          prefix: "PED",
        });

        const agora = new Date();
        const novo = uuidv7();
        await escopo.insertInto(orders, {
          id: novo,
          branchId: entrada.branchId,
          quoteNumber: orcamento.formatted,
          orderNumber: pedido.formatted,
          customerId: entrada.customerId,
          salespersonId: entrada.salespersonId ?? ator.userId,
          status: "fulfilled",
          warehouseId: entrada.warehouseId,
          itemsTotal: totais.itemsTotal,
          discount: totais.discount,
          addition: totais.addition,
          freight: totais.freight,
          total: totais.total,
          paymentDiscount: descontoDePagamento,
          loyaltyDiscount: premio.valor,
          commissionRate: entrada.commissionRate ?? null,
          // Congelada aqui, como em `mudarEstado`: mudar a regra de comissao
          // amanha nao reescreve o que ja foi pago.
          commissionValue: entrada.commissionRate
            ? comissaoDaVenda(totais, entrada.commissionRate)
            : null,
          notes: entrada.notes ?? null,
          issuedAt: agora,
          confirmedAt: agora,
          fulfilledAt: agora,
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

        // O cartao fidelidade na MESMA transacao da venda: premio usado sem a
        // venda, ou venda sem o selo dela, seria o cartao de papel mentindo.
        const venda = { id: novo, customerId: entrada.customerId };
        if (premio.selos > 0) await resgatarNaTransacao(tx, ator, venda, premio.selos);
        if (opcoes.fidelidade?.ganhar) {
          await ganharNaTransacao(tx, ator, {
            ...venda,
            total: totais.total,
            paymentDiscount: descontoDePagamento,
          });
        }

        // O historico registra o salto, e nao um estado que nunca existiu: quem
        // ler a ficha meses depois precisa ver que esta venda nasceu no balcao,
        // e nao que alguem confirmou e concluiu em um segundo.
        await this.registrarEvento(escopo, novo, null, "fulfilled", "Venda no balcão", ator);
        await recordAudit(tx, {
          companyId: ator.companyId,
          userId: ator.userId,
          action: "sales.order.counter_sale",
          entityType: "sales_order",
          entityId: novo,
          after: { numero: pedido.formatted, total: totais.total, itens: linhas.length },
          ...(ator.ipAddress ? { ipAddress: ator.ipAddress } : {}),
        });

        return novo;
      },
      ator.userId,
    );

    // Os efeitos fora da transacao, na mesma ordem de `mudarEstado`.
    await this.estoque.baixar(
      ator,
      id,
      linhas.map((l) => ({
        warehouseId: entrada.warehouseId!,
        productId: l.productId,
        quantity: l.quantity,
      })),
    );
    await this.marcarBaixaAplicada(ator, id);

    // A falha aqui NAO desfaz a venda: a mercadoria ja saiu com o cliente. O
    // `doctor` financeiro acha a venda sem titulo, que e o modo de falha
    // visivel - e este `catch` e o que faz a frase acima ser verdade.
    await this.emitirTitulo(ator, id).catch((erro: unknown) => {
      this.log.error(
        `Venda de balcão ${id} concluída, mas o título não foi emitido: ${
          erro instanceof Error ? erro.message : String(erro)
        }`,
      );
    });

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
    const { itens, atual, jaBaixou } = await withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const escopo = new ScopedDb(tx, { companyId: ator.companyId, userId: ator.userId });
        const venda = await this.exigirVenda(tx, ator, id, true);
        const atual = venda.status as EstadoDaVenda;
        const jaBaixou = venda.stockAppliedAt !== null;

        // A UNICA transicao para si mesma, e ela existe por uma janela real: o
        // status e gravado aqui e a baixa acontece depois, na transacao do
        // outro modulo. Se a baixa for recusada - saldo insuficiente, rede -, o
        // documento fica concluido sem movimento nenhum. Sem esta retomada nao
        // havia caminho de volta pela API: so consertando no banco.
        const retomada = atual === "fulfilled" && destino === "fulfilled" && !jaBaixou;

        if (!retomada && !podeIrPara(atual, destino)) {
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
          // Na retomada, o instante do fechamento e a comissao ja foram
          // congelados na primeira tentativa. Reescreve-los moveria a data de
          // uma venda que fechou ontem para hoje.
          if (!retomada) campos.fulfilledAt = new Date();
          if (!retomada && venda.commissionRate) {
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

        // Selo na conclusao (uma vez: a retomada da baixa nao da selo de novo,
        // e o banco recusaria o segundo de qualquer forma); estorno na
        // devolucao. Na mesma transacao do status.
        const daVenda = { id, customerId: venda.customerId };
        if (destino === "fulfilled" && !retomada) {
          await ganharNaTransacao(tx, ator, {
            ...daVenda,
            total: venda.total,
            paymentDiscount: venda.paymentDiscount,
          });
        }
        if (destino === "returned") await estornarNaTransacao(tx, ator, daVenda);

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
          jaBaixou,
          retomada,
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
      // So depois que a baixa passou. Marcar antes faria a coluna dizer que a
      // mercadoria saiu quando ela nao saiu - e a devolucao acreditaria nela.
      await this.marcarBaixaAplicada(ator, id);

      // O titulo a receber, se houver Financeiro. Depois da baixa e fora da
      // transacao do documento, pelo mesmo motivo dela: sao livros de outros
      // modulos, com as transacoes deles.
      //
      // A falha aqui NAO desfaz a venda. A mercadoria ja saiu, o cliente ja
      // levou, e recusar o fato consumado porque o financeiro nao respondeu
      // seria o modulo errado dando a palavra final. O `doctor` acha a venda
      // concluida sem titulo - que e o modo de falha VISIVEL.
      await this.emitirTitulo(ator, id).catch((erro: unknown) => {
        // O comentario acima promete que a falha aqui NAO desfaz a venda, e sem
        // este `catch` ele mentia: uma excecao do Financeiro estourava DEPOIS
        // de a mercadoria sair e de `stock_applied_at` ser gravado, e quem
        // vendeu recebia 500 por uma venda que aconteceu.
        //
        // Registrado, e nao engolido: o `doctor` acha a venda sem titulo, e o
        // log diz por que ela ficou assim.
        this.log.error(
          `Venda ${id} concluída, mas o título a receber não foi emitido: ${
            erro instanceof Error ? erro.message : String(erro)
          }`,
        );
      });
    }
    // Devolve o que de fato SAIU, e nao o que o status sugere. Uma venda
    // concluida cuja baixa foi recusada tem itens no documento e nenhum
    // movimento no livro: mandar as linhas dela de volta criaria mercadoria do
    // nada, na propria rotina que existe para desfazer.
    if (destino === "returned" && baixouEstoque(atual) && jaBaixou) {
      await this.estoque.devolver(ator, id, itens);
    }

    return this.detalhe(ator, id);
  }

  /**
   * Recebe um sinal, ou devolve parte dele.
   *
   * Quando cabe cada um, o teto do que se devolve e o total do sinal sao do
   * BANCO (migration 0005): o gatilho trava a venda e confere, e so ele
   * escreve `deposit_total`. Conferir aqui, antes, seria uma leitura seguida
   * de uma escrita - e dois cliques simultaneos atravessam o intervalo entre
   * as duas (CLAUDE.md, defeito 5). Este metodo so traduz a recusa.
   */
  async lancarSinal(
    ator: Ator,
    id: string,
    especie: "deposit" | "refund",
    entrada: { amount: string; method: FormaDoSinal; notes?: string | null },
  ): Promise<VendaDetalhe> {
    await withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const escopo = new ScopedDb(tx, { companyId: ator.companyId, userId: ator.userId });
        // So para o 404 ser legivel: a trava e a conferencia estao no gatilho.
        await this.exigirVenda(tx, ator, id, false);
        try {
          await escopo.insertInto(orderDeposits, {
            id: uuidv7(),
            orderId: id,
            kind: especie,
            amount: entrada.amount,
            method: entrada.method,
            notes: entrada.notes ?? null,
            createdBy: ator.userId,
          });
        } catch (erro) {
          traduzirRecusaDoSinal(erro);
        }
        await recordAudit(tx, {
          companyId: ator.companyId,
          userId: ator.userId,
          action: especie === "deposit" ? "sales.order.deposit" : "sales.order.deposit_refund",
          entityType: "sales_order",
          entityId: id,
          after: { valor: entrada.amount, forma: entrada.method },
          ...(ator.ipAddress ? { ipAddress: ator.ipAddress } : {}),
        });
      },
      ator.userId,
    );
    return this.detalhe(ator, id);
  }

  /**
   * A data prometida ao cliente.
   *
   * Vale tambem no pedido CONFIRMADO, ao contrario do resto do documento: a
   * oficina atrasou, o cliente pediu para antecipar - a data muda sem que o
   * combinado (itens e preco) mude. Depois de entregue ou encerrado, nao.
   */
  async definirPrevisao(ator: Ator, id: string, data: string | null): Promise<VendaDetalhe> {
    await withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const escopo = new ScopedDb(tx, { companyId: ator.companyId, userId: ator.userId });
        const venda = await this.exigirVenda(tx, ator, id, true);
        if (venda.status !== "quote" && venda.status !== "confirmed") {
          throw new BadRequestException(
            "A data prometida só muda enquanto o pedido não foi entregue nem encerrado.",
          );
        }
        await escopo.update(
          orders,
          { expectedDate: data, updatedBy: ator.userId },
          eq(orders.id, id),
        );
        await recordAudit(tx, {
          companyId: ator.companyId,
          userId: ator.userId,
          action: "sales.order.expected_date",
          entityType: "sales_order",
          entityId: id,
          before: { data: venda.expectedDate },
          after: { data },
          ...(ator.ipAddress ? { ipAddress: ator.ipAddress } : {}),
        });
      },
      ator.userId,
    );
    return this.detalhe(ator, id);
  }

  async detalhe(ator: Ator, id: string): Promise<VendaDetalhe> {
    const documento = await withTenantTransaction(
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
        const sinais = await tx
          .select()
          .from(orderDeposits)
          .where(and(eq(orderDeposits.companyId, ator.companyId), eq(orderDeposits.orderId, id)))
          .orderBy(asc(orderDeposits.receivedAt), asc(orderDeposits.id));

        return {
          id: venda.id,
          quoteNumber: venda.quoteNumber,
          orderNumber: venda.orderNumber,
          branchId: venda.branchId,
          customerId: venda.customerId,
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
          expectedDate: venda.expectedDate,
          depositTotal: venda.depositTotal,
          paymentDiscount: venda.paymentDiscount,
          loyaltyDiscount: venda.loyaltyDiscount,
          saldoAPagar: saldoAPagar(venda.total, venda.depositTotal),
          sinais: sinais.map((d) => ({
            id: d.id,
            kind: d.kind as "deposit" | "refund",
            amount: d.amount,
            method: d.method,
            receivedAt: d.receivedAt,
            notes: d.notes,
          })),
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
          // A retomada da baixa entra aqui, e nao na tabela do dominio: ela
          // nao e uma transicao de estado - o estado nao muda -, e sim o efeito
          // que faltou. Sem oferece-la, o conserto existiria so pela API, e a
          // pessoa que ve "Vendido" sem estoque baixado nao teria botao nenhum.
          proximos:
            venda.status === "fulfilled" && venda.stockAppliedAt === null
              ? (["fulfilled", ...destinosPermitidos(venda.status as EstadoDaVenda)] as const)
              : destinosPermitidos(venda.status as EstadoDaVenda),
          baixaPendente: venda.status === "fulfilled" && venda.stockAppliedAt === null,
        };
      },
      ator.userId,
    );

    // O nome do cliente mora em OUTRO modulo, e so se chega nele pela porta -
    // que abre a transacao dela. Por isso a leitura acontece DEPOIS que esta
    // fechou: pedir uma segunda conexao do pool enquanto se segura a primeira e
    // o caminho para travar a API inteira sob carga.
    const cliente = await this.catalogo.cliente(ator.companyId, documento.customerId);
    return { ...documento, customerName: cliente?.name ?? "(cliente removido do cadastro)" };
  }

  /**
   * O documento so aceita edicao enquanto e proposta.
   *
   * O desconto do documento editado passa pela MESMA conferencia de limite de
   * `criar`: quem edita responde pelo desconto que o documento sai carregando,
   * e o orcamento com desconto de gerente, editado por quem tem limite menor,
   * e recusado com a frase que diz a quem pedir.
   */
  async atualizar(ator: Ator, id: string, entrada: EntradaDeVenda): Promise<VendaDetalhe> {
    // As MESMAS conferencias de `criar`. Um caminho de escrita que confere e
    // outro que nao confere e como nao conferir: basta usar o segundo. Aqui a
    // falta deixava um PUT apontar a venda para um fornecedor, para um parceiro
    // removido do cadastro, ou para um id de outra empresa - este ultimo virava
    // 500 de chave estrangeira, e nao um "nao encontrado".
    const cliente = await this.catalogo.cliente(ator.companyId, entrada.customerId);
    if (!cliente) throw new NotFoundException("Cliente não encontrado nesta empresa.");
    if (entrada.items.length === 0) {
      throw new BadRequestException("Um orçamento sem itens não é uma proposta.");
    }

    const linhas = await this.montarItens(ator, entrada.customerId, entrada.items);
    await this.conferirDesconto(ator, linhas, entrada.discount ?? "0");
    const limite = await this.limiteDe(ator);
    // Antes da transacao, pelo mesmo motivo de `criar`: porta nao se chama de
    // dentro de transacao.
    if (entrada.warehouseId) await this.exigirDeposito(ator, entrada.warehouseId);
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
        await this.exigirFilial(tx, ator, entrada.branchId);

        // Desconto ja concedido nao se apaga por descuido. Quem edita um
        // orcamento cujo desconto passa do PROPRIO limite nao o edita: manter
        // o desconto seria concede-lo, e tira-lo aumentaria o total que a
        // gerencia combinou com o cliente sem ninguem ter pedido.
        if (limite !== null && (await this.descontoPassaDe(tx, ator, venda, limite))) {
          throw new ForbiddenException(
            "Este orçamento tem desconto acima do seu limite. Só quem tem limite para ele pode editá-lo.",
          );
        }

        if (!aceitaEdicao(venda.status as EstadoDaVenda)) {
          // Editar um pedido confirmado mudaria o que o cliente aceitou;
          // editar uma venda mudaria o que ja saiu do deposito.
          throw new BadRequestException(
            "Só um orçamento aceita edição. Cancele e emita um novo documento.",
          );
        }

        await escopo.update(
          orders,
          {
            updatedBy: ator.userId,
            customerId: entrada.customerId,
            // A filial estava no schema, no formulario e na tela - e nunca era
            // gravada. Trocar a filial de um orcamento simplesmente nao fazia
            // nada, sem erro e sem aviso.
            branchId: entrada.branchId,
            warehouseId: entrada.warehouseId ?? null,
            salespersonId: entrada.salespersonId ?? venda.salespersonId,
            commissionRate: entrada.commissionRate ?? null,
            notes: entrada.notes ?? null,
            expectedDate: entrada.expectedDate ?? null,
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

        // A edicao reescreve precos, itens e totais - e nao deixava rastro
        // nenhum, enquanto todo o resto do sistema audita a alteracao. "Por que
        // este orcamento mudou de valor" nao tinha resposta em lugar nenhum.
        await recordAudit(tx, {
          companyId: ator.companyId,
          userId: ator.userId,
          action: "sales.order.update",
          entityType: "sales_order",
          entityId: id,
          before: { total: venda.total, itemsTotal: venda.itemsTotal, discount: venda.discount },
          after: { total: totais.total, itemsTotal: totais.itemsTotal, discount: totais.discount },
          ...(ator.ipAddress ? { ipAddress: ator.ipAddress } : {}),
        });
      },
      ator.userId,
    );

    return this.detalhe(ator, id);
  }

  async listar(
    ator: Ator,
    filtro: {
      status?: EstadoDaVenda;
      customerId?: string;
      encomendas?: boolean;
      page?: number;
      pageSize?: number;
    } = {},
  ): Promise<PaginaDeVendas> {
    const page = Math.max(1, filtro.page ?? 1);
    const pageSize = Math.min(200, Math.max(1, filtro.pageSize ?? 25));

    const pagina = await withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const condicoes = [eq(orders.companyId, ator.companyId)];
        if (filtro.status) condicoes.push(eq(orders.status, filtro.status));
        if (filtro.customerId) condicoes.push(eq(orders.customerId, filtro.customerId));
        // Encomenda em aberto = pedido confirmado que ainda nao saiu. Pela data
        // prometida, a mais proxima primeiro; sem data, no fim - e a pergunta do
        // balcao e "o que vence esta semana".
        if (filtro.encomendas) condicoes.push(eq(orders.status, "confirmed"));
        const onde = and(...condicoes)!;

        const linhas = await tx
          .select()
          .from(orders)
          .where(onde)
          .orderBy(
            ...(filtro.encomendas
              ? [sql`${orders.expectedDate} ASC NULLS LAST`, asc(orders.issuedAt)]
              : [desc(orders.issuedAt)]),
          )
          .limit(pageSize)
          .offset((page - 1) * pageSize);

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
            status: l.status as EstadoDaVenda,
            total: l.total,
            issuedAt: l.issuedAt,
            expectedDate: l.expectedDate,
            depositTotal: l.depositTotal,
            paymentDiscount: l.paymentDiscount,
            loyaltyDiscount: l.loyaltyDiscount,
          })),
        };
      },
      ator.userId,
    );

    // Os nomes DEPOIS da transacao, e um por cliente distinto: dentro dela cada
    // pergunta ao catalogo pediria uma segunda conexao do pool com a primeira
    // ainda na mao - e uma pagina de 25 clientes distintos faria isso 25 vezes
    // seguidas, que e a receita exata para travar a API sob carga.
    const nomes = await this.nomesDosClientes(
      ator,
      pagina.items.map((v) => v.customerId),
    );
    return {
      ...pagina,
      items: pagina.items.map((v) => ({
        ...v,
        customerName: nomes.get(v.customerId) ?? "(cliente removido do cadastro)",
      })),
    };
  }

  /** Nome de cada cliente DISTINTO da pagina, sem repetir pergunta. */
  private async nomesDosClientes(
    ator: Ator,
    customerIds: readonly string[],
  ): Promise<ReadonlyMap<string, string>> {
    const nomes = new Map<string, string>();
    for (const customerId of new Set(customerIds)) {
      const cliente = await this.catalogo.cliente(ator.companyId, customerId);
      if (cliente) nomes.set(customerId, cliente.name);
    }
    return nomes;
  }

  /**
   * As vendas CONCLUIDAS, para quem precisa conferir o que veio delas.
   *
   * Existe para o `doctor` do Financeiro: sem esta porta, ele consultaria
   * `sales_orders` por SQL - o que nao importa o codigo deste modulo, mas
   * acopla ao schema dele, e nada acusaria quando o schema mudasse.
   *
   * Sem paginacao de proposito: o `doctor` compara conjuntos, e uma pagina
   * responderia a pergunta pela metade. O limite alto existe para o relatorio
   * degradar em vez de derrubar a API numa base de dez anos.
   */
  async concluidas(
    ator: Ator,
    limite = 5000,
  ): Promise<readonly { id: string; numero: string; total: string }[]> {
    return withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) =>
        tx
          .select({
            id: orders.id,
            numero: sql<string>`COALESCE(${orders.orderNumber}, ${orders.quoteNumber})`,
            total: orders.total,
          })
          .from(orders)
          .where(and(eq(orders.companyId, ator.companyId), eq(orders.status, "fulfilled")))
          .orderBy(desc(orders.issuedAt))
          .limit(limite),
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
        // O filtro de status vai no SQL, e nao em JavaScript depois: sem ele a
        // consulta trazia TODA linha de pedido ja feita para o produto - um
        // item vendido cinquenta mil vezes trazia cinquenta mil linhas para
        // descartar quase todas. Os estados que reservam sao poucos e conhecidos.
        const linhas = await tx
          .select({ quantity: orderItems.quantity })
          .from(orderItems)
          .innerJoin(orders, eq(orders.id, orderItems.orderId))
          .where(
            and(
              eq(orderItems.companyId, ator.companyId),
              eq(orderItems.productId, productId),
              inArray(orders.status, [...ESTADOS_QUE_RESERVAM]),
            ),
          );
        // BigInt, como todo o resto do modulo. `parseFloat` aqui era o unico
        // ponto flutuante que sobrava, e somar milhares de quantidades nele
        // acumula erro que aparece como reserva que nao bate com o pedido.
        return somarDecimais(linhas.map((l) => l.quantity));
      },
      ator.userId,
    );
  }

  /**
   * O desconto do documento cabe nos limites? Recusa com 403 e a frase que diz
   * a quem pedir, ou devolve calado.
   *
   * Le o limite numa transacao propria e curta, ANTES da escrita: e tabela do
   * proprio modulo e do kernel, sem porta no meio, e o documento ainda nao
   * existe para ser travado.
   */
  async conferirDesconto(
    ator: Ator,
    linhas: readonly {
      readonly description: string;
      readonly sugerido: string | null;
      readonly unitPrice: string;
      readonly quantity: string;
      readonly discount: string;
      readonly teto: TetoDeDesconto | null;
    }[],
    descontoDoDocumento: string,
    descontoDePagamento = "0",
  ): Promise<void> {
    const limite = await this.limiteDe(ator);
    const resultado = conferirDescontos({
      linhas: linhas.map((l) => ({
        descricao: l.description,
        sugerido: l.sugerido,
        unitPrice: l.unitPrice,
        quantity: l.quantity,
        discount: l.discount,
        teto: l.teto,
      })),
      descontoDoDocumento,
      descontoDePagamento,
      limiteDaPessoa: limite,
    });
    if (!resultado.ok) throw new ForbiddenException(resultado.motivo);
  }

  /**
   * O limite de desconto desta pessoa, em percentual; null e sem limite.
   *
   * O limite proprio vence; sem ele, o dono e sem limite (a loja e dele, e
   * travar o dono fora do proprio caixa nao protege ninguem); os demais ficam
   * no padrao da loja, e sem politica gravada o padrao e zero. O papel vem do
   * BANCO, como em toda autorizacao (CLAUDE.md), e nao do token.
   */
  async limiteDe(ator: Ator): Promise<string | null> {
    return withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const [proprio] = await tx
          .select({ limite: discountUserLimits.limitPercent })
          .from(discountUserLimits)
          .where(
            and(
              eq(discountUserLimits.companyId, ator.companyId),
              eq(discountUserLimits.userId, ator.userId),
            ),
          )
          .limit(1);
        if (proprio) return proprio.limite;

        const [vinculo] = await tx
          .select({ role: userCompanyAccess.role })
          .from(userCompanyAccess)
          .where(
            and(
              eq(userCompanyAccess.companyId, ator.companyId),
              eq(userCompanyAccess.userId, ator.userId),
            ),
          )
          .limit(1);
        if (vinculo?.role === "owner") return null;

        const [politica] = await tx
          .select({ limite: discountPolicy.defaultLimitPercent })
          .from(discountPolicy)
          .where(eq(discountPolicy.companyId, ator.companyId))
          .limit(1);
        return politica?.limite ?? "0";
      },
      ator.userId,
    );
  }

  /**
   * O desconto GRAVADO no documento passa deste limite?
   *
   * Sobre os precos do proprio documento, e nao sobre o catalogo de hoje: o
   * preco de tabela pode ter mudado desde o orcamento, e o que se pergunta e
   * quanto desconto ESTE documento carrega. O preco digitado abaixo do
   * sugerido na epoca nao aparece aqui - o sugerido daquele dia nao foi
   * guardado -, e a conferencia da edicao nova cobre o preco que vier agora.
   */
  private async descontoPassaDe(
    tx: Executor,
    ator: Ator,
    venda: { readonly id: string; readonly discount: string; readonly itemsTotal: string },
    limite: string,
  ): Promise<boolean> {
    const itens = await tx
      .select({ discount: orderItems.discount })
      .from(orderItems)
      .where(and(eq(orderItems.companyId, ator.companyId), eq(orderItems.orderId, venda.id)));
    const descontoDosItens = somarDecimais(itens.map((i) => i.discount));
    const desconto = paraInteiro(somarDecimais([descontoDosItens, venda.discount]));
    if (desconto === 0n) return false;
    const bruto = paraInteiro(somarDecimais([venda.itemsTotal, descontoDosItens]));
    // desconto / bruto > limite / 100, sem dividir.
    return desconto * 100n * 1_000_000n > bruto * paraInteiro(limite);
  }

  /** Os itens, com preco e descricao congelados do catalogo. */
  private async montarItens(
    ator: Ator,
    customerId: string,
    itens: readonly ItemDaVenda[],
  ): Promise<
    readonly (LinhaDaVenda & {
      readonly productId: string;
      readonly sugerido: string | null;
      readonly teto: TetoDeDesconto | null;
    })[]
  > {
    // O cliente vai junto: o preco sugerido e o da tabela DELE. Preco digitado
    // no item continua vencendo - a tabela sugere, quem atende decide.
    const produtos = await this.catalogo.produtos(
      ator.companyId,
      itens.map((i) => i.productId),
      customerId,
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
        // Para a conferencia de desconto: o preco que o sistema SUGERIU (ja o
        // da tabela do cliente) e o teto do produto.
        sugerido: produto.salePrice,
        teto: produto.teto,
      };
    });
  }

  /**
   * O titulo a receber da venda concluida.
   *
   * Silencioso quando nao ha Financeiro ativo: `null` nao e erro, e a venda
   * continua valida. Silencioso tambem quando o titulo JA existe - a retomada
   * da baixa passa por aqui de novo, e emitir dois titulos para a mesma venda
   * cobraria o cliente duas vezes.
   */
  private async emitirTitulo(ator: Ator, id: string): Promise<void> {
    const venda = await this.detalhe(ator, id);
    // Venda paga inteira com o premio do cartao fidelidade: nada a receber, e
    // um titulo de zero seria lixo no contas a receber (e o Financeiro o
    // recusa, com razao).
    if (paraInteiro(venda.total) === 0n) return;
    await this.financeiro.emitirTituloDaVenda(ator, {
      orderId: venda.id,
      branchId: venda.branchId,
      customerId: venda.customerId,
      numero: venda.orderNumber ?? venda.quoteNumber ?? venda.id,
      total: venda.total,
      emitidaEm: dataNaLoja(new Date()),
      // O sinal ja entrou no caixa: o titulo nasce com ele baixado, cada parte
      // na data em que o dinheiro chegou. Sem isso o cliente apareceria devendo
      // o que ja pagou.
      sinais: sinaisPorDia(
        venda.sinais.map((d) => ({
          kind: d.kind,
          amount: d.amount,
          date: dataNaLoja(d.receivedAt),
        })),
      ),
    });
  }

  /** Registra que a mercadoria saiu. Transacao propria, depois da baixa. */
  private async marcarBaixaAplicada(ator: Ator, id: string): Promise<void> {
    await withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const escopo = new ScopedDb(tx, { companyId: ator.companyId, userId: ator.userId });
        await escopo.update(
          orders,
          { stockAppliedAt: new Date(), updatedBy: ator.userId },
          eq(orders.id, id),
        );
      },
      ator.userId,
    );
  }

  /**
   * A filial e DESTA empresa?
   *
   * O `branchId` chega no corpo da requisicao, e o banco ja recusa a filial de
   * outra empresa desde a chave composta (migration 0003). Esta conferencia
   * existe para a recusa ser um "nao encontrado" legivel, e nao um erro de
   * chave estrangeira - a barreira continua sendo o banco, esta e a mensagem.
   *
   * `branches` vem do KERNEL, e nao de outro modulo: empresa e filial sao do
   * nucleo, e le-las nao atravessa fronteira nenhuma.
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

/**
 * A data do calendario da LOJA, e nao do UTC.
 *
 * `toISOString()` devolve a data em UTC: um sinal recebido as 22h em Brasilia
 * cairia no dia seguinte, e o fechamento do caixa daquele dia nao o acharia.
 */
function dataNaLoja(instante: Date): string {
  return instante.toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" });
}

/** A recusa do gatilho do sinal (migration 0005), dita para quem esta no balcao. */
function traduzirRecusaDoSinal(erro: unknown): never {
  const motivo = motivoDoBanco(erro);
  if (motivo.includes("sinal so em pedido confirmado")) {
    throw new BadRequestException(
      "Sinal só em pedido confirmado. Confirme o orçamento antes de receber o sinal.",
    );
  }
  if (motivo.includes("devolucao de sinal so em")) {
    throw new BadRequestException(
      "Este pedido já foi entregue ou devolvido: o sinal entrou no título a receber.",
    );
  }
  if (motivo.includes("devolucao maior que o sinal")) {
    throw new BadRequestException("A devolução passa do sinal recebido.");
  }
  if (motivo.includes("sales_orders_sinal_check")) {
    throw new BadRequestException("O sinal passa do total do pedido.");
  }
  throw erro;
}

function destinosPermitidos(estado: EstadoDaVenda): readonly EstadoDaVenda[] {
  return (["quote", "confirmed", "fulfilled", "cancelled", "returned"] as const).filter((destino) =>
    podeIrPara(estado, destino),
  );
}
