import {
  BadRequestException,
  ConflictException,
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
  paraInteiro,
  paraTexto,
  recordAudit,
  somarDecimais,
  withTenantTransaction,
  type Database,
  type Executor,
} from "@nexora/core";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { uuidv7 } from "uuidv7";
import {
  FORMAS_EM_ESPECIE,
  aceitaMovimento,
  afetaGaveta,
  conferirCaixa,
  exigeJustificativa,
  faltaPagar,
  trocoDe,
  type ConferenciaDeCaixa,
  type EstadoDaSessao,
  type FormaDePagamento,
  type TipoDeMovimento,
} from "../domain/caixa.js";
import { cabeNaUnidade } from "../domain/quantidade.js";
import { cashMovements, payments, sessions, terminals } from "../schema/pos.js";
import { PreferenciasDoBalcaoService } from "./preferencias.service.js";
import { ContaService, traduzirRecusaDoBanco } from "./conta.service.js";
import {
  CATALOGO_DO_BALCAO,
  ESTOQUE_DO_BALCAO,
  FINANCEIRO_DO_BALCAO,
  VENDAS_DO_BALCAO,
  type CatalogoDoBalcao,
  type EstoqueDoBalcao,
  type FinanceiroDoBalcao,
  type VendasDoBalcao,
} from "./ports.js";

export interface Ator {
  readonly companyId: string;
  readonly userId: string;
  readonly ipAddress?: string;
  readonly userAgent?: string;
}

export interface FormaDaVendaDoTurno {
  readonly method: FormaDePagamento;
  readonly amount: string;
  readonly changeAmount: string;
}

/**
 * Uma venda do turno. Numero, total, cliente e situacao vem de Vendas e sao
 * `null` quando o documento nao voltou - a tela diz isso, sem inventar.
 */
export interface VendaDoTurno {
  readonly saleId: string;
  readonly numero: string | null;
  readonly total: string | null;
  readonly cliente: string | null;
  readonly status: string | null;
  readonly occurredAt: Date;
  readonly formas: readonly FormaDaVendaDoTurno[];
}

export interface ItemDaVendaRapida {
  /** O codigo BIPADO: codigo de barras ou SKU. */
  readonly codigo: string;
  readonly quantity: string;
  readonly discount?: string | null;
}

export interface PagamentoDaVenda {
  readonly method: FormaDePagamento;
  readonly amount: string;
  readonly authorization?: string | null;
}

export interface EntradaDeVendaRapida {
  readonly customerId?: string | null;
  readonly discount?: string | null;
  /** O cliente quis o desconto de pagamento da loja. */
  readonly paymentDiscount?: boolean;
  /** Usa o premio do cartao fidelidade (so com cliente identificado). */
  readonly useLoyaltyReward?: boolean;
  readonly items: readonly ItemDaVendaRapida[];
  readonly payments: readonly PagamentoDaVenda[];
  /** A troca que esta venda completa: o que voltou paga parte do que vai. */
  readonly exchange?: {
    readonly returned: readonly {
      codigo: string;
      quantity: string;
      unitValue: string;
      defective?: boolean;
    }[];
    readonly notes?: string | null;
  };
  /** O orcamento puxado para esta venda. */
  readonly quoteId?: string;
}

export interface SessaoResumo {
  readonly id: string;
  readonly number: string;
  readonly terminalId: string;
  readonly terminalName?: string;
  readonly status: EstadoDaSessao;
  readonly openedAt: Date;
  readonly closedAt: Date | null;
  readonly openingAmount: string;
  readonly differenceAmount: string | null;
}

export interface MovimentoResumo {
  readonly id: string;
  readonly kind: TipoDeMovimento;
  readonly amount: string;
  readonly reason: string;
  readonly occurredAt: Date;
}

export interface PagamentoResumo {
  readonly id: string;
  readonly saleId: string;
  readonly method: FormaDePagamento;
  readonly amount: string;
  readonly changeAmount: string;
  readonly occurredAt: Date;
}

export interface SessaoDetalhe extends SessaoResumo {
  readonly branchId: string;
  readonly openedBy: string;
  readonly closedBy: string | null;
  readonly differenceReason: string | null;
  readonly notes: string | null;
  readonly movimentos: readonly MovimentoResumo[];
  readonly pagamentos: readonly PagamentoResumo[];
  /** A conta do fechamento, apurada AGORA para a sessao aberta. */
  readonly conferencia: ConferenciaDeCaixa;
}

export interface CupomDaVenda {
  readonly saleId: string;
  readonly numero: string;
  readonly total: string;
  readonly troco: string;
  /** Quanto do desconto veio da regra "no Pix ou no dinheiro". */
  readonly descontoDePagamento: string;
  /** O premio do cartao fidelidade usado nesta venda. */
  readonly premio: string;
  readonly items: readonly {
    readonly description: string;
    readonly unitCode: string;
    readonly quantity: string;
    readonly unitPrice: string;
    readonly total: string;
  }[];
  readonly pagamentos: readonly { readonly method: FormaDePagamento; readonly amount: string }[];
  /** A troca desta venda: quanto voltou, quanto pagou da venda e quanto sobrou de credito. */
  readonly troca?: { readonly credito: string; readonly aplicado: string; readonly sobra: string };
}

/**
 * O caixa: abrir, movimentar, vender e fechar.
 *
 * Duas coisas neste servico NAO sao decisao dele:
 *
 *   - a venda: o documento e do modulo de Vendas, criado por porta. O PDV
 *     guarda de qual sessao ela saiu e como foi paga, e mais nada;
 *   - a conta do fechamento: quem a faz e `domain/caixa.ts`, que nao conhece
 *     banco nem HTTP e por isso pode ser exercitado com valores sorteados.
 *
 * O que sobra e a ORDEM, e uma garantia que o banco nao pode dar sozinho: o
 * dinheiro so entra na gaveta DEPOIS que a venda existe.
 */
@Injectable()
export class CaixaService {
  private readonly log = new Logger("CaixaService");

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(CATALOGO_DO_BALCAO) private readonly catalogo: CatalogoDoBalcao,
    @Inject(ESTOQUE_DO_BALCAO) private readonly estoque: EstoqueDoBalcao,
    @Inject(VENDAS_DO_BALCAO) private readonly vendas: VendasDoBalcao,
    @Inject(FINANCEIRO_DO_BALCAO) private readonly financeiro: FinanceiroDoBalcao,
    private readonly preferencias: PreferenciasDoBalcaoService,
    private readonly conta: ContaService,
  ) {}

  /**
   * Abre o turno.
   *
   * A segunda abertura no mesmo terminal e recusada pelo BANCO, por indice
   * unico parcial: duas leituras simultaneas de "nao ha sessao aberta" criariam
   * duas gavetas para o mesmo caixa, e nenhuma das duas fecharia. A conferencia
   * aqui existe para a recusa ser uma mensagem que diz o que fazer, e nao um
   * erro de chave duplicada.
   */
  async abrir(
    ator: Ator,
    entrada: { terminalId: string; openingAmount?: string | null; notes?: string | null },
  ): Promise<SessaoDetalhe> {
    const id = await withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const escopo = new ScopedDb(tx, { companyId: ator.companyId, userId: ator.userId });
        const terminal = await this.exigirTerminal(tx, ator, entrada.terminalId);
        if (!terminal.isActive) {
          throw new BadRequestException("Este terminal está desativado.");
        }

        const numero = await allocateNumber(tx, {
          companyId: ator.companyId,
          branchId: terminal.branchId,
          series: "pos_session",
          prefix: "CX",
        });

        const novo = uuidv7();
        try {
          await escopo.insertInto(sessions, {
            id: novo,
            branchId: terminal.branchId,
            terminalId: entrada.terminalId,
            number: numero.formatted,
            openedBy: ator.userId,
            status: "open",
            openedAt: new Date(),
            openingAmount: entrada.openingAmount ?? "0",
            notes: entrada.notes ?? null,
            createdBy: ator.userId,
          });
        } catch (erro) {
          // O indice unico parcial e a barreira; esta traducao e a mensagem.
          if (violouSessaoAberta(erro)) {
            throw new ConflictException(
              "Este terminal já tem um caixa aberto. Feche o turno anterior antes de abrir outro.",
            );
          }
          throw erro;
        }

        await recordAudit(tx, {
          companyId: ator.companyId,
          userId: ator.userId,
          action: "pos.session.open",
          entityType: "pos_session",
          entityId: novo,
          after: { numero: numero.formatted, abertura: entrada.openingAmount ?? "0" },
          ...(ator.ipAddress ? { ipAddress: ator.ipAddress } : {}),
        });

        return novo;
      },
      ator.userId,
    );

    return this.detalhe(ator, id);
  }

  /**
   * Sangria e suprimento.
   *
   * O motivo e obrigatorio: uma sangria sem motivo e dinheiro que saiu da
   * gaveta com autorizacao e sem explicacao, e a conferencia do fim do turno
   * nao tem como distinguir isso de um desvio.
   */
  async movimentar(
    ator: Ator,
    sessionId: string,
    entrada: { kind: TipoDeMovimento; amount: string; reason: string },
  ): Promise<SessaoDetalhe> {
    if (paraInteiro(entrada.amount) <= 0n) {
      throw new BadRequestException("O valor precisa ser maior que zero.");
    }
    if (!entrada.reason.trim()) {
      throw new BadRequestException("Informe o motivo: uma sangria sem motivo não se explica.");
    }

    await withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const escopo = new ScopedDb(tx, { companyId: ator.companyId, userId: ator.userId });
        const sessao = await this.exigirSessao(tx, ator, sessionId, true);
        this.exigirAberta(sessao.status as EstadoDaSessao);

        // Sangria maior do que ha na gaveta nao e sangria: e erro de digitacao,
        // ou dinheiro que ninguem tem. O saldo vem da conferencia, que soma os
        // fatos - e nao de uma coluna que a aplicacao mantem.
        if (entrada.kind === "withdrawal") {
          const conferencia = await this.conferenciaNaTransacao(tx, ator, sessao);
          if (paraInteiro(entrada.amount) > paraInteiro(conferencia.esperado)) {
            throw new BadRequestException(
              `A gaveta tem ${conferencia.esperado} em dinheiro, e a sangria pede ${entrada.amount}.`,
            );
          }
        }

        await escopo.insertInto(cashMovements, {
          id: uuidv7(),
          sessionId,
          kind: entrada.kind,
          amount: entrada.amount,
          reason: entrada.reason.trim(),
          occurredAt: new Date(),
          createdAt: new Date(),
          createdBy: ator.userId,
        });

        await recordAudit(tx, {
          companyId: ator.companyId,
          userId: ator.userId,
          action: `pos.cash.${entrada.kind}`,
          entityType: "pos_session",
          entityId: sessionId,
          after: { valor: entrada.amount, motivo: entrada.reason },
          ...(ator.ipAddress ? { ipAddress: ator.ipAddress } : {}),
        });
      },
      ator.userId,
    );

    return this.detalhe(ator, sessionId);
  }

  /**
   * A venda rapida do balcao.
   *
   * A ORDEM aqui e a garantia que o banco nao da sozinho:
   *
   *   1. Conferencias e catalogo ANTES de qualquer transacao (defeito 2).
   *   2. A VENDA, pela porta - documento, estoque e titulo, no modulo de Vendas.
   *   3. Os PAGAMENTOS, depois que a venda existe.
   *   4. A baixa do titulo, que pode falhar sem derrubar nada.
   *
   * Dinheiro na gaveta sem venda registrada seria uma sobra que ninguem
   * explica; venda sem pagamento e uma pendencia visivel, que a conferencia do
   * turno aponta. Entre as duas, a segunda e a unica aceitavel.
   */
  async vender(
    ator: Ator,
    sessionId: string,
    entrada: EntradaDeVendaRapida,
  ): Promise<CupomDaVenda> {
    if (entrada.items.length === 0) {
      throw new BadRequestException("Um cupom sem itens não é uma venda.");
    }

    // A sessao precisa estar aberta ANTES de a venda existir. O banco recusa o
    // pagamento numa sessao fechada, mas ai a venda ja teria acontecido - e a
    // mercadoria sairia sem o dinheiro entrar.
    const sessao = await withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => this.exigirSessao(tx, ator, sessionId, false),
      ator.userId,
    );
    this.exigirAberta(sessao.status as EstadoDaSessao);

    const terminal = await withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => this.exigirTerminal(tx, ator, sessao.terminalId),
      ator.userId,
    );
    if (!terminal.warehouseId) {
      throw new BadRequestException(
        "Este terminal não tem depósito configurado: o balcão não sabe de onde tirar a mercadoria.",
      );
    }

    // Cada codigo vira produto por consulta EXATA ao catalogo.
    const itens = await this.resolverItens(ator, entrada.items);

    // O premio e do cartao de UMA pessoa: sem cliente identificado, ele cairia
    // no consumidor padrao, que e de todo mundo.
    if (entrada.useLoyaltyReward && !entrada.customerId) {
      throw new BadRequestException(
        "Para usar o prêmio do cartão fidelidade, identifique o cliente.",
      );
    }
    const cliente = entrada.customerId ?? (await this.consumidor(ator));
    // Selo so para quem foi identificado: o consumidor padrao juntaria os selos
    // de todo cliente anonimo num cartao so.
    const fidelidade = {
      ganhar: Boolean(entrada.customerId),
      resgatar: entrada.useLoyaltyReward === true,
    };

    const pedido = {
      branchId: sessao.branchId,
      customerId: cliente,
      warehouseId: terminal.warehouseId,
      discount: entrada.discount ?? "0",
      items: itens.map((i) => ({
        productId: i.productId,
        quantity: i.quantity,
        unitPrice: i.unitPrice,
        discount: i.discount,
      })),
    };
    const formas = entrada.payments.map((p) => ({ forma: p.method, valor: p.amount }));

    // O ORCAMENTO puxado precisa estar em aberto ANTES de a venda existir: um
    // orcamento ja convertido por outro caixa venderia a mesma proposta duas
    // vezes.
    if (entrada.quoteId) {
      const orcamento = await this.vendas.orcamento(ator, entrada.quoteId);
      if (!orcamento) throw new NotFoundException("Orçamento não encontrado nesta empresa.");
      if (orcamento.status !== "quote") {
        throw new BadRequestException(
          `O orçamento ${orcamento.numero} não está mais em aberto: talvez já tenha virado venda. Nada foi registrado.`,
        );
      }
    }

    // A TROCA: o que voltou e apurado no catalogo, com o valor conferido contra
    // o preco de agora, ANTES de qualquer coisa ser gravada.
    const devolucao = entrada.exchange
      ? await this.conta.apurarDevolucao(ator, entrada.exchange)
      : null;

    // A CONTA DO CLIENTE: credito na loja e crediario sao do cliente
    // identificado, e conferidos antes de a venda existir.
    const creditoUsado = somarDecimais(
      entrada.payments.filter((p) => p.method === "store_credit").map((p) => p.amount),
    );
    const crediario = somarDecimais(
      entrada.payments.filter((p) => p.method === "account").map((p) => p.amount),
    );
    const usaConta = paraInteiro(creditoUsado) > 0n || paraInteiro(crediario) > 0n;
    if (usaConta) {
      if (!entrada.customerId) {
        throw new BadRequestException(
          "Crédito na loja e crediário são do cliente: identifique o cliente antes de receber.",
        );
      }
      await this.conta.exigirClienteDaConta(ator, entrada.customerId);
      await this.conta.conferirLancamentosDaVenda(ator, {
        customerId: entrada.customerId,
        creditoUsado,
        crediario,
      });
    }

    const comDesconto = entrada.paymentDiscount
      ? { comDesconto: true, formas: entrada.payments.map((p) => p.method) }
      : undefined;

    // O pagamento conferido contra o total REAL antes de a venda existir. O
    // desconto de pagamento e o teto de cada produto sao calculados em Vendas,
    // e a tela so mostra uma previa: um Pix pago pela previa, conferido so
    // depois, deixaria a venda registrada e sem pagamento.
    const previa = await this.vendas.simularBalcao(ator, pedido, comDesconto, fidelidade);
    // O credito da troca paga primeiro, ate o total; o que sobrar vira credito
    // na loja - e credito na loja precisa de dono.
    const aplicadoNaPrevia = devolucao ? menorDecimal(devolucao.credito, previa.total) : "0";
    if (devolucao && paraInteiro(devolucao.credito) > paraInteiro(aplicadoNaPrevia)) {
      if (!entrada.customerId) {
        throw new BadRequestException(
          "O que voltou vale mais do que o que o cliente leva: identifique o cliente para guardar o crédito na loja. Nada foi registrado.",
        );
      }
      await this.conta.exigirClienteDaConta(ator, entrada.customerId);
    }
    const formasComTroca = comLinhaDaTroca(formas, aplicadoNaPrevia);
    // Sem forma de pagamento so quando nao ha nada a pagar: a compra coberta
    // inteira pelo premio do cartao ou pelo credito da troca.
    if (formasComTroca.length === 0 && paraInteiro(previa.total) > 0n) {
      throw new BadRequestException("Informe como o cliente pagou.");
    }
    const faltaNaPrevia = faltaPagar(formasComTroca, previa.total);
    if (paraInteiro(faltaNaPrevia) > 0n) {
      throw new BadRequestException(
        `O pagamento não cobre a venda: o total é ${previa.total} e faltam ${faltaNaPrevia}. Nada foi registrado.`,
      );
    }
    try {
      trocoDe(formasComTroca, previa.total);
    } catch (erro) {
      if (erro instanceof RangeError) {
        throw new BadRequestException(
          `${erro.message} O total é ${previa.total}. Nada foi registrado.`,
        );
      }
      throw erro;
    }

    // A venda PRIMEIRO. Se ela falhar, nada foi para a gaveta.
    const venda = await this.vendas.venderNoBalcao(ator, pedido, comDesconto, fidelidade);

    // O troco e o pagamento sao conferidos contra o total REAL da venda, e nao
    // contra o que a tela calculou: os precos vem do catalogo no servidor, e um
    // total que viesse do cliente seria um desconto que ninguem aprovou.
    const aplicado = devolucao ? menorDecimal(devolucao.credito, venda.total) : "0";
    const formasReais = comLinhaDaTroca(formas, aplicado);
    const falta = faltaPagar(formasReais, venda.total);
    if (paraInteiro(falta) > 0n) {
      throw new BadRequestException(
        `O pagamento não cobre a venda: faltam ${falta}. A venda ${venda.numero} foi registrada e está sem pagamento.`,
      );
    }
    // `trocoDe` recusa pagamento eletronico acima do total, com `RangeError` -
    // cartao e pix nao devolvem troco. A venda JA EXISTE neste ponto, entao a
    // recusa precisa dizer isso: sem a traducao, a resposta seria um 500 sem
    // frase nenhuma, e o operador tentaria de novo criando a segunda venda.
    const troco = comRecusaLegivel(() => trocoDe(formasReais, venda.total), venda.numero);

    let exchangeId: string | null = null;
    let sobra = "0.000000";
    await withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const escopo = new ScopedDb(tx, { companyId: ator.companyId, userId: ator.userId });
        // O troco inteiro vai na PRIMEIRA linha em dinheiro: ele sai da gaveta
        // uma vez so, e reparti-lo entre as linhas faria a soma bater e a
        // leitura de cada pagamento mentir sobre quanto voltou ao cliente.
        let trocoPendente = paraInteiro(troco);
        for (const pagamento of entrada.payments) {
          const daLinha = afetaGaveta(pagamento.method) ? trocoPendente : 0n;
          trocoPendente -= daLinha;
          await escopo.insertInto(payments, {
            id: uuidv7(),
            sessionId,
            saleId: venda.id,
            method: pagamento.method,
            amount: pagamento.amount,
            changeAmount: paraTexto(daLinha),
            authorization: pagamento.authorization ?? null,
            occurredAt: new Date(),
            createdAt: new Date(),
            createdBy: ator.userId,
          });
        }
        // O credito da troca entra como uma linha de pagamento: e isso que faz
        // o monitor e a conferencia enxergarem quanto da venda foi pago com o
        // que voltou, e nao com dinheiro novo.
        if (paraInteiro(aplicado) > 0n) {
          await escopo.insertInto(payments, {
            id: uuidv7(),
            sessionId,
            saleId: venda.id,
            method: "exchange",
            amount: paraTexto(paraInteiro(aplicado)),
            changeAmount: "0",
            authorization: null,
            occurredAt: new Date(),
            createdAt: new Date(),
            createdBy: ator.userId,
          });
        }
        if (devolucao) {
          const troca = await this.conta.gravarTroca(tx, ator, {
            sessionId,
            customerId: entrada.customerId ?? null,
            saleId: venda.id,
            devolucao,
            aplicado: paraTexto(paraInteiro(aplicado)),
          });
          exchangeId = troca.id;
          sobra = troca.sobra;
        }
        if (entrada.customerId && paraInteiro(creditoUsado) > 0n) {
          await this.conta.lancar(tx, ator, {
            customerId: entrada.customerId,
            kind: "store_credit_used",
            amount: paraTexto(-paraInteiro(creditoUsado)),
            sessionId,
            saleId: venda.id,
          });
        }
        if (entrada.customerId && paraInteiro(crediario) > 0n) {
          await this.conta.lancar(tx, ator, {
            customerId: entrada.customerId,
            kind: "account_sale",
            amount: paraTexto(-paraInteiro(crediario)),
            sessionId,
            saleId: venda.id,
          });
        }

        await recordAudit(tx, {
          companyId: ator.companyId,
          userId: ator.userId,
          action: "pos.sale.register",
          entityType: "pos_session",
          entityId: sessionId,
          after: {
            venda: venda.numero,
            total: venda.total,
            troco,
            formas: entrada.payments.map((p) => ({ forma: p.method, valor: p.amount })),
          },
          ...(ator.ipAddress ? { ipAddress: ator.ipAddress } : {}),
        });
      },
      ator.userId,
    ).catch((erro: unknown) => {
      // A venda JA EXISTE: a recusa precisa dizer isso, senao o operador tenta
      // de novo e cria a segunda venda.
      try {
        traduzirRecusaDoBanco(erro);
      } catch (traduzido) {
        if (traduzido instanceof BadRequestException) {
          throw new BadRequestException(
            `${traduzido.message} A venda ${venda.numero} foi registrada e está sem pagamento.`,
          );
        }
        throw traduzido;
      }
    });

    if (devolucao && exchangeId) {
      await this.conta.devolverAoEstoque(ator, terminal.warehouseId, exchangeId, devolucao);
    }
    // Depois da venda, e sem derruba-la: o cliente ja pagou. Se falhar, o
    // orcamento fica em aberto e alguem o cancela a mao - o log diz qual.
    if (entrada.quoteId) {
      const quoteId = entrada.quoteId;
      await this.vendas.encerrarOrcamento(ator, quoteId, venda.numero).catch((erro: unknown) => {
        this.log.error(
          `Venda ${venda.numero} registrada, mas o orçamento ${quoteId} não foi encerrado: ${
            erro instanceof Error ? erro.message : String(erro)
          }`,
        );
      });
    }

    // A baixa do titulo, se houver Financeiro. Fora da transacao e sem derrubar
    // a venda: o cliente ja levou a mercadoria e o dinheiro ja esta na gaveta.
    // O `doctor` financeiro acha o titulo em aberto de uma venda paga.
    // Venda de total zero (premio do cartao) nao tem titulo para baixar.
    if (paraInteiro(venda.total) > 0n) {
      await this.financeiro
        .baixarVendaDoBalcao(ator, {
          saleId: venda.id,
          valorPago: venda.total,
          pagoEm: new Date().toISOString().slice(0, 10),
        })
        .catch((erro: unknown) => {
          this.log.error(
            `Venda ${venda.numero} paga no balcão, mas o título não foi baixado: ${
              erro instanceof Error ? erro.message : String(erro)
            }`,
          );
        });
    }

    // O detalhe e so para IMPRIMIR o cupom, e a venda ja aconteceu: o dinheiro
    // esta na gaveta e a mercadoria com o cliente. Deixar a falha subir
    // devolveria erro para uma venda paga, e o operador a registraria de novo -
    // duas vendas, dois titulos, uma mercadoria.
    const detalhe = await this.vendas.detalhe(ator, venda.id).catch((erro: unknown) => {
      this.log.error(
        `Venda ${venda.numero} registrada, mas o cupom não pôde ser montado: ${
          erro instanceof Error ? erro.message : String(erro)
        }`,
      );
      return null;
    });
    return {
      saleId: venda.id,
      numero: venda.numero,
      total: venda.total,
      troco,
      descontoDePagamento: venda.descontoDePagamento,
      premio: venda.premio,
      items: detalhe?.items ?? [],
      pagamentos: formasReais.map((p) => ({ method: p.forma, amount: p.valor })),
      ...(devolucao
        ? {
            troca: {
              credito: devolucao.credito,
              aplicado: paraTexto(paraInteiro(aplicado)),
              sobra,
            },
          }
        : {}),
    };
  }

  /**
   * Fecha o turno com a gaveta contada.
   *
   * O esperado, o contado e a diferenca sao GRAVADOS: sao o fato daquele
   * fechamento. Recalcular o esperado na leitura, meses depois, daria um numero
   * diferente se qualquer movimento fosse corrigido - e a conferencia que o
   * operador assinou deixaria de existir.
   */
  async fechar(
    ator: Ator,
    sessionId: string,
    entrada: { countedAmount: string; differenceReason?: string | null },
  ): Promise<SessaoDetalhe> {
    // ANTES da transacao: `PreferenciasDoBalcaoService` abre a propria, e
    // chama-la de dentro pegaria uma segunda conexao do pool com a primeira na
    // mao (CLAUDE.md, defeito 2).
    const tolerancia = await this.preferencias.toleranciaDaDiferenca(ator);

    await withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const escopo = new ScopedDb(tx, { companyId: ator.companyId, userId: ator.userId });
        // `FOR UPDATE`: dois fechamentos simultaneos apurariam a mesma
        // diferenca e o segundo sobrescreveria o primeiro, com outro contador.
        const sessao = await this.exigirSessao(tx, ator, sessionId, true);
        this.exigirAberta(sessao.status as EstadoDaSessao);

        const conferencia = await this.conferenciaNaTransacao(tx, ator, sessao, {
          contado: entrada.countedAmount,
        });

        // Diferenca acima da tolerancia EXIGE justificativa.
        //
        // A tolerancia vem das preferencias da empresa - o padrao e zero, e ai
        // qualquer diferenca pede explicacao. Sem esta conferencia, "faltaram
        // R$ 40" ficaria registrado sem uma linha dizendo por que, e a
        // conferencia do turno viraria um numero sem historia: quem revisa
        // meses depois nao tem como distinguir erro de troco de desvio.
        const justificativa = (entrada.differenceReason ?? "").trim();
        if (
          conferencia.diferenca !== null &&
          exigeJustificativa(conferencia.diferenca, tolerancia) &&
          !justificativa
        ) {
          throw new BadRequestException(
            `A gaveta fechou com diferença de ${conferencia.diferenca}. Explique a diferença para fechar o caixa.`,
          );
        }

        await escopo.update(
          sessions,
          {
            status: "closed",
            closedAt: new Date(),
            closedBy: ator.userId,
            expectedAmount: conferencia.esperado,
            countedAmount: conferencia.contado,
            differenceAmount: conferencia.diferenca,
            differenceReason: justificativa || null,
            updatedBy: ator.userId,
          },
          eq(sessions.id, sessionId),
        );

        await recordAudit(tx, {
          companyId: ator.companyId,
          userId: ator.userId,
          action: "pos.session.close",
          entityType: "pos_session",
          entityId: sessionId,
          after: {
            esperado: conferencia.esperado,
            contado: conferencia.contado,
            diferenca: conferencia.diferenca,
            motivo: justificativa || null,
          },
          ...(ator.ipAddress ? { ipAddress: ator.ipAddress } : {}),
        });
      },
      ator.userId,
    );

    return this.detalhe(ator, sessionId);
  }

  async detalhe(ator: Ator, sessionId: string): Promise<SessaoDetalhe> {
    const dados = await withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const sessao = await this.exigirSessao(tx, ator, sessionId, false);
        const movimentos = await tx
          .select()
          .from(cashMovements)
          .where(
            and(
              eq(cashMovements.companyId, ator.companyId),
              eq(cashMovements.sessionId, sessionId),
            ),
          )
          .orderBy(cashMovements.occurredAt);
        const pagamentos = await tx
          .select()
          .from(payments)
          .where(and(eq(payments.companyId, ator.companyId), eq(payments.sessionId, sessionId)))
          .orderBy(payments.occurredAt);

        // Fechada mostra o que foi APURADO no fechamento; aberta apura agora.
        //
        // O esperado, o contado e a diferenca da sessao fechada saem das
        // COLUNAS, e nao de uma soma refeita: sao o fato daquele fechamento, e
        // recalcula-los meses depois daria outro numero se o fundo de troco
        // fosse corrigido - a conferencia que o operador assinou deixaria de
        // existir. A decomposicao (o que entrou em especie, os suprimentos, as
        // sangrias, os trocos) vem dos lancamentos, que sao imutaveis e nao
        // admitem linha nova em sessao fechada: eles nao mudam.
        const conferencia =
          sessao.status === "closed"
            ? {
                ...(await this.somasNaTransacao(tx, ator, sessionId)),
                abertura: sessao.openingAmount,
                ...conferenciaGravada(sessao),
              }
            : await this.conferenciaNaTransacao(tx, ator, sessao);

        const [terminal] = await tx
          .select({ name: terminals.name })
          .from(terminals)
          .where(and(eq(terminals.companyId, ator.companyId), eq(terminals.id, sessao.terminalId)))
          .limit(1);

        return {
          id: sessao.id,
          number: sessao.number,
          terminalId: sessao.terminalId,
          terminalName: terminal?.name ?? "(terminal removido)",
          branchId: sessao.branchId,
          status: sessao.status as EstadoDaSessao,
          openedAt: sessao.openedAt,
          closedAt: sessao.closedAt,
          openedBy: sessao.openedBy,
          closedBy: sessao.closedBy,
          openingAmount: sessao.openingAmount,
          differenceAmount: sessao.differenceAmount,
          differenceReason: sessao.differenceReason,
          notes: sessao.notes,
          movimentos: movimentos.map((m) => ({
            id: m.id,
            kind: m.kind as TipoDeMovimento,
            amount: m.amount,
            reason: m.reason,
            occurredAt: m.occurredAt,
          })),
          pagamentos: pagamentos.map((p) => ({
            id: p.id,
            saleId: p.saleId,
            method: p.method as FormaDePagamento,
            amount: p.amount,
            changeAmount: p.changeAmount,
            occurredAt: p.occurredAt,
          })),
          conferencia,
        };
      },
      ator.userId,
    );

    return dados;
  }

  /**
   * As vendas do turno, uma por linha, para o monitor do caixa.
   *
   * Os pagamentos sao do PDV e saem daqui; numero, total e cliente sao do
   * documento de Vendas e vem pela porta - DEPOIS da transacao, nunca dentro
   * dela (CLAUDE.md, defeito 2): a porta abre a propria transacao, e chama-la
   * com esta aberta seguraria duas conexoes do pool por requisicao.
   */
  /** Os orcamentos em aberto, para o caixa puxar. */
  async orcamentosAbertos(ator: Ator) {
    return this.vendas.orcamentosAbertos(ator);
  }

  /**
   * Um orcamento para puxar. So em aberto: o convertido ou cancelado nao volta
   * para a tela, e a recusa diz por que.
   */
  async orcamentoParaPuxar(ator: Ator, id: string) {
    const orcamento = await this.vendas.orcamento(ator, id);
    if (!orcamento) throw new NotFoundException("Orçamento não encontrado nesta empresa.");
    if (orcamento.status !== "quote") {
      throw new BadRequestException(
        `O orçamento ${orcamento.numero} não está mais em aberto: talvez já tenha virado venda.`,
      );
    }
    return orcamento;
  }

  async vendasDoTurno(ator: Ator, sessionId: string): Promise<readonly VendaDoTurno[]> {
    const linhas = await withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        await this.exigirSessao(tx, ator, sessionId, false);
        return tx
          .select()
          .from(payments)
          .where(and(eq(payments.companyId, ator.companyId), eq(payments.sessionId, sessionId)))
          .orderBy(payments.occurredAt, payments.id);
      },
      ator.userId,
    );

    // Uma venda paga em duas formas tem duas linhas de pagamento, e e UMA
    // venda: agrupar aqui e o que impede o monitor de conta-la duas vezes.
    const porVenda = new Map<string, { quando: Date; formas: FormaDaVendaDoTurno[] }>();
    for (const p of linhas) {
      const atual = porVenda.get(p.saleId) ?? { quando: p.occurredAt, formas: [] };
      atual.formas.push({
        method: p.method as FormaDePagamento,
        amount: p.amount,
        changeAmount: p.changeAmount,
      });
      porVenda.set(p.saleId, atual);
    }

    const resumos = await this.vendas.resumos(ator, [...porVenda.keys()]);
    return [...porVenda.entries()].map(([saleId, v]) => {
      const r = resumos.get(saleId);
      return {
        saleId,
        numero: r?.numero ?? null,
        total: r?.total ?? null,
        cliente: r?.cliente ?? null,
        status: r?.status ?? null,
        occurredAt: v.quando,
        formas: v.formas,
      };
    });
  }

  /**
   * O produto pelo codigo bipado, para a tela somar ao cupom.
   *
   * A MESMA porta que a venda usa, e nao a busca do catalogo. Duas resolucoes
   * diferentes para o mesmo codigo divergiriam no dia em que uma mudasse - e a
   * tela mostraria um produto e a venda registraria outro, com o cliente
   * assistindo.
   */
  async produtoPorCodigo(ator: Ator, codigo: string) {
    const buscado = codigo.trim();
    if (!buscado) throw new BadRequestException("Bipe ou digite o código do produto.");
    const produto = await this.catalogo.porCodigo(ator.companyId, buscado);
    if (!produto) throw new NotFoundException(`Nenhum produto com o código "${buscado}".`);
    return produto;
  }

  /** A sessao ABERTA de um terminal, ou `null`. E o que a tela do balcao abre. */
  async sessaoAberta(ator: Ator, terminalId: string): Promise<SessaoDetalhe | null> {
    const id = await withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const [linha] = await tx
          .select({ id: sessions.id })
          .from(sessions)
          .where(
            and(
              eq(sessions.companyId, ator.companyId),
              eq(sessions.terminalId, terminalId),
              eq(sessions.status, "open"),
            ),
          )
          .limit(1);
        return linha?.id ?? null;
      },
      ator.userId,
    );
    return id ? this.detalhe(ator, id) : null;
  }

  async listarSessoes(
    ator: Ator,
    filtro: { terminalId?: string; status?: EstadoDaSessao; limite?: number } = {},
  ): Promise<readonly SessaoResumo[]> {
    // `Number.isInteger`, e nao so a comparacao: `NaN < 1` e falso, `Math.max`
    // devolve `NaN`, e `.limit(NaN)` nao e uma consulta - e o modo de falha e
    // mudo o suficiente para custar horas (CLAUDE.md, armadilhas de JavaScript).
    const pedido = Number.isInteger(filtro.limite) ? filtro.limite! : 50;
    const limite = Math.min(200, Math.max(1, pedido));
    return withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const condicoes = [eq(sessions.companyId, ator.companyId)];
        if (filtro.terminalId) condicoes.push(eq(sessions.terminalId, filtro.terminalId));
        if (filtro.status) condicoes.push(eq(sessions.status, filtro.status));

        const linhas = await tx
          .select()
          .from(sessions)
          .where(and(...condicoes)!)
          .orderBy(desc(sessions.openedAt))
          .limit(limite);

        // Os nomes dos terminais numa consulta so, pelos ids que a pagina
        // realmente tem - e nao uma pergunta por linha.
        const nomes =
          linhas.length === 0
            ? new Map<string, string>()
            : new Map(
                (
                  await tx
                    .select({ id: terminals.id, name: terminals.name })
                    .from(terminals)
                    .where(
                      and(
                        eq(terminals.companyId, ator.companyId),
                        inArray(terminals.id, [...new Set(linhas.map((l) => l.terminalId))]),
                      ),
                    )
                ).map((t) => [t.id, t.name]),
              );

        return linhas.map((l) => ({
          id: l.id,
          number: l.number,
          terminalId: l.terminalId,
          terminalName: nomes.get(l.terminalId) ?? "(terminal removido)",
          status: l.status as EstadoDaSessao,
          openedAt: l.openedAt,
          closedAt: l.closedAt,
          openingAmount: l.openingAmount,
          differenceAmount: l.differenceAmount,
        }));
      },
      ator.userId,
    );
  }

  // -------------------------------------------------------------------------
  // Terminais
  // -------------------------------------------------------------------------

  async criarTerminal(
    ator: Ator,
    entrada: { branchId: string; code: string; name: string; warehouseId?: string | null },
  ): Promise<{ id: string }> {
    // Porta ANTES da transacao, sempre (CLAUDE.md, defeito 2): uma porta abre a
    // propria, e chama-la de dentro desta pegaria uma segunda conexao do pool
    // com a primeira ainda na mao.
    if (
      entrada.warehouseId &&
      !(await this.estoque.depositoAtivo(ator.companyId, entrada.warehouseId))
    ) {
      throw new NotFoundException(
        "Depósito não encontrado nesta empresa, ou desativado: o balcão não teria de onde tirar a mercadoria.",
      );
    }

    const id = await withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const escopo = new ScopedDb(tx, { companyId: ator.companyId, userId: ator.userId });
        await this.exigirFilial(tx, ator, entrada.branchId);
        const novo = uuidv7();
        await escopo.insertInto(terminals, {
          id: novo,
          branchId: entrada.branchId,
          code: entrada.code.trim().toUpperCase(),
          name: entrada.name.trim(),
          warehouseId: entrada.warehouseId ?? null,
          isActive: true,
          createdBy: ator.userId,
        });
        await recordAudit(tx, {
          companyId: ator.companyId,
          userId: ator.userId,
          action: "pos.terminal.create",
          entityType: "pos_terminal",
          entityId: novo,
          after: { code: entrada.code, name: entrada.name },
          ...(ator.ipAddress ? { ipAddress: ator.ipAddress } : {}),
        });
        return novo;
      },
      ator.userId,
    );
    return { id };
  }

  /**
   * Corrige o terminal: nome, deposito, ativacao.
   *
   * O deposito e o campo que importa: o cadastro aceita terminal sem ele, e um
   * terminal sem deposito nao vende. Sem esta correcao, um clique errado
   * deixaria a filial com um caixa morto na lista e nenhum caminho na aplicacao
   * para consertar.
   *
   * Desativar NAO fecha o caixa aberto: um turno com dinheiro na gaveta precisa
   * ser conferido e assinado, e desativar o terminal por engano nao pode
   * apagar essa conferencia.
   */
  async atualizarTerminal(
    ator: Ator,
    terminalId: string,
    entrada: { name?: string; warehouseId?: string | null; isActive?: boolean },
  ): Promise<{ id: string }> {
    // Porta ANTES da transacao, sempre (CLAUDE.md, defeito 2).
    if (
      entrada.warehouseId &&
      !(await this.estoque.depositoAtivo(ator.companyId, entrada.warehouseId))
    ) {
      throw new NotFoundException(
        "Depósito não encontrado nesta empresa, ou desativado: o balcão não teria de onde tirar a mercadoria.",
      );
    }

    await withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const escopo = new ScopedDb(tx, { companyId: ator.companyId, userId: ator.userId });
        const antes = await this.exigirTerminal(tx, ator, terminalId);

        await escopo.update(
          terminals,
          {
            ...(entrada.name !== undefined ? { name: entrada.name.trim() } : {}),
            ...(entrada.warehouseId !== undefined ? { warehouseId: entrada.warehouseId } : {}),
            ...(entrada.isActive !== undefined ? { isActive: entrada.isActive } : {}),
            updatedBy: ator.userId,
          },
          eq(terminals.id, terminalId),
        );

        await recordAudit(tx, {
          companyId: ator.companyId,
          userId: ator.userId,
          action: "pos.terminal.update",
          entityType: "pos_terminal",
          entityId: terminalId,
          before: { name: antes.name, warehouseId: antes.warehouseId, isActive: antes.isActive },
          after: entrada,
          ...(ator.ipAddress ? { ipAddress: ator.ipAddress } : {}),
        });
      },
      ator.userId,
    );
    return { id: terminalId };
  }

  async listarTerminais(ator: Ator): Promise<
    readonly {
      id: string;
      code: string;
      name: string;
      branchId: string;
      warehouseId: string | null;
      isActive: boolean;
      sessaoAberta: string | null;
    }[]
  > {
    return withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const linhas = await tx
          .select()
          .from(terminals)
          .where(and(eq(terminals.companyId, ator.companyId), sql`${terminals.deletedAt} IS NULL`))
          .orderBy(terminals.code);

        // Quais terminais ja tem caixa aberto, numa consulta so: a tela precisa
        // oferecer "abrir" ou "continuar", e perguntar por terminal seriam N
        // idas ao banco numa loja com dez caixas.
        const abertas = new Map(
          (
            await tx
              .select({ id: sessions.id, terminalId: sessions.terminalId })
              .from(sessions)
              .where(and(eq(sessions.companyId, ator.companyId), eq(sessions.status, "open")))
          ).map((s) => [s.terminalId, s.id]),
        );

        return linhas.map((t) => ({
          id: t.id,
          code: t.code,
          name: t.name,
          branchId: t.branchId,
          warehouseId: t.warehouseId,
          isActive: t.isActive,
          sessaoAberta: abertas.get(t.id) ?? null,
        }));
      },
      ator.userId,
    );
  }

  // -------------------------------------------------------------------------
  // Internos
  // -------------------------------------------------------------------------

  /** Os itens do cupom, resolvidos por consulta EXATA ao catalogo. */
  private async resolverItens(
    ator: Ator,
    itens: readonly ItemDaVendaRapida[],
  ): Promise<
    readonly {
      productId: string;
      quantity: string;
      unitPrice: string;
      discount: string;
    }[]
  > {
    const resolvidos = [];
    for (const item of itens) {
      const codigo = item.codigo.trim();
      if (!codigo) throw new BadRequestException("Bipe ou digite o código do produto.");

      const produto = await this.catalogo.porCodigo(ator.companyId, codigo);
      if (!produto) {
        throw new NotFoundException(`Nenhum produto com o código "${codigo}".`);
      }
      if (!produto.salePrice) {
        // Vender sem preco produziria um cupom de valor zero que so aparece na
        // conferencia do turno, como uma falta que ninguem explica.
        throw new BadRequestException(`O produto ${produto.sku} não tem preço de venda.`);
      }
      if (!cabeNaUnidade(item.quantity, produto.casasDaUnidade)) {
        throw new BadRequestException(
          produto.casasDaUnidade === 0
            ? `${produto.sku}: a unidade deste produto não aceita fração.`
            : `${produto.sku}: a unidade aceita no máximo ${produto.casasDaUnidade} casa(s) decimal(is).`,
        );
      }

      resolvidos.push({
        productId: produto.id,
        quantity: item.quantity,
        unitPrice: produto.salePrice,
        discount: item.discount ?? "0",
      });
    }
    return resolvidos;
  }

  /**
   * O consumidor padrao, conferido ANTES de vender em nome dele.
   *
   * A conferencia existe pela mensagem: sem ela, um parceiro removido do
   * cadastro depois de configurado faria Vendas responder "Cliente nao
   * encontrado nesta empresa" para um operador que nao escolheu cliente nenhum
   * - com a fila esperando e nada na tela dizendo o que consertar.
   */
  private async consumidor(ator: Ator): Promise<string> {
    const configurado = await this.preferencias.consumidorPadrao(ator);
    if (!configurado) {
      throw new BadRequestException(
        "Informe o cliente: esta empresa não configurou um consumidor padrão para o balcão.",
      );
    }
    const cliente = await this.catalogo.cliente(ator.companyId, configurado);
    if (!cliente) {
      throw new BadRequestException(
        "O consumidor padrão do balcão não é mais um cliente ativo desta empresa. Configure outro nas preferências do PDV.",
      );
    }
    return cliente.id;
  }

  /** O consumidor padrao para a tela, e a conferencia de quem pode ser um. */
  async lerPreferencias(ator: Ator): Promise<{
    defaultCustomerId: string | null;
    defaultCustomerName: string | null;
    differenceTolerance: string;
  }> {
    const differenceTolerance = await this.preferencias.toleranciaDaDiferenca(ator);
    const configurado = await this.preferencias.consumidorPadrao(ator);
    if (!configurado) {
      return { defaultCustomerId: null, defaultCustomerName: null, differenceTolerance };
    }
    const cliente = await this.catalogo.cliente(ator.companyId, configurado);
    // O id configurado continua aparecendo mesmo sem cliente valido: esconde-lo
    // faria a tela dizer "nao configurado" para uma empresa que configurou, e o
    // operador reconfiguraria sem entender o que tinha quebrado.
    return {
      defaultCustomerId: configurado,
      defaultCustomerName: cliente?.name ?? null,
      differenceTolerance,
    };
  }

  async definirPreferencias(
    ator: Ator,
    partnerId: string | null,
    tolerancia?: string,
  ): Promise<void> {
    if (tolerancia !== undefined) {
      await this.preferencias.definirTolerancia(ator, tolerancia);
    }
    if (partnerId) {
      const cliente = await this.catalogo.cliente(ator.companyId, partnerId);
      if (!cliente) {
        throw new NotFoundException(
          "Este parceiro não é um cliente ativo desta empresa: o balcão não pode vender em nome dele.",
        );
      }
    }
    await this.preferencias.definirConsumidorPadrao(ator, partnerId);
    await withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) =>
        recordAudit(tx, {
          companyId: ator.companyId,
          userId: ator.userId,
          action: "pos.settings.default_customer",
          entityType: "pos_settings",
          entityId: ator.companyId,
          after: { consumidorPadrao: partnerId, tolerancia },
          ...(ator.ipAddress ? { ipAddress: ator.ipAddress } : {}),
        }),
      ator.userId,
    );
  }

  /** As somas da sessao, para a conferencia. Dentro da transacao que ja esta aberta. */
  private async somasNaTransacao(
    tx: Executor,
    ator: Ator,
    sessionId: string,
  ): Promise<{
    vendasEmEspecie: string;
    vendasEletronicas: string;
    suprimentos: string;
    sangrias: string;
    trocos: string;
  }> {
    const linhasDePagamento = await tx
      .select({
        method: payments.method,
        amount: payments.amount,
        changeAmount: payments.changeAmount,
      })
      .from(payments)
      .where(and(eq(payments.companyId, ator.companyId), eq(payments.sessionId, sessionId)));

    const movimentos = await tx
      .select({ kind: cashMovements.kind, amount: cashMovements.amount })
      .from(cashMovements)
      .where(
        and(eq(cashMovements.companyId, ator.companyId), eq(cashMovements.sessionId, sessionId)),
      );

    const emEspecie = linhasDePagamento.filter((p) =>
      FORMAS_EM_ESPECIE.includes(p.method as FormaDePagamento),
    );
    return {
      vendasEmEspecie: somarDecimais(emEspecie.map((p) => p.amount)),
      vendasEletronicas: somarDecimais(
        linhasDePagamento
          .filter((p) => !FORMAS_EM_ESPECIE.includes(p.method as FormaDePagamento))
          .map((p) => p.amount),
      ),
      suprimentos: somarDecimais(
        movimentos.filter((m) => m.kind === "supply").map((m) => m.amount),
      ),
      sangrias: somarDecimais(
        movimentos.filter((m) => m.kind === "withdrawal").map((m) => m.amount),
      ),
      trocos: somarDecimais(linhasDePagamento.map((p) => p.changeAmount)),
    };
  }

  private async conferenciaNaTransacao(
    tx: Executor,
    ator: Ator,
    sessao: typeof sessions.$inferSelect,
    extras: { contado?: string | null } = {},
  ): Promise<ConferenciaDeCaixa> {
    const somas = await this.somasNaTransacao(tx, ator, sessao.id);
    return conferirCaixa({
      ...somas,
      abertura: sessao.openingAmount,
      contado: extras.contado ?? null,
    });
  }

  private exigirAberta(estado: EstadoDaSessao): void {
    if (!aceitaMovimento(estado)) {
      throw new BadRequestException(
        "Este caixa está fechado. Abra um novo turno para registrar movimento.",
      );
    }
  }

  private async exigirSessao(
    tx: Executor,
    ator: Ator,
    id: string,
    travar: boolean,
  ): Promise<typeof sessions.$inferSelect> {
    const consulta = tx
      .select()
      .from(sessions)
      .where(and(eq(sessions.companyId, ator.companyId), eq(sessions.id, id)))
      .limit(1);
    const [sessao] = await (travar ? consulta.for("update") : consulta);
    if (!sessao) throw new NotFoundException("Caixa não encontrado nesta empresa.");
    return sessao;
  }

  private async exigirTerminal(
    tx: Executor,
    ator: Ator,
    id: string,
  ): Promise<typeof terminals.$inferSelect> {
    const [terminal] = await tx
      .select()
      .from(terminals)
      .where(
        and(
          eq(terminals.companyId, ator.companyId),
          eq(terminals.id, id),
          sql`${terminals.deletedAt} IS NULL`,
        ),
      )
      .limit(1);
    if (!terminal) throw new NotFoundException("Terminal não encontrado nesta empresa.");
    return terminal;
  }

  private async exigirFilial(tx: Executor, ator: Ator, branchId: string): Promise<void> {
    const [linha] = await tx
      .select({ id: branches.id })
      .from(branches)
      .where(and(eq(branches.companyId, ator.companyId), eq(branches.id, branchId)))
      .limit(1);
    if (!linha) throw new NotFoundException("Filial não encontrada nesta empresa.");
  }
}

/**
 * O esperado, o contado e a diferenca GRAVADOS no fechamento.
 *
 * A migration 0002 garante que os tres existem na sessao fechada, entao a
 * ausencia aqui so acontece se alguem tiver contornado a constraint. E ai a
 * resposta certa e dizer isso, e nao devolver zero: zero significa "bateu", e
 * um turno sem conferencia nao bateu coisa nenhuma.
 */
function conferenciaGravada(sessao: typeof sessions.$inferSelect): {
  esperado: string;
  contado: string | null;
  diferenca: string | null;
} {
  if (sessao.expectedAmount === null || sessao.differenceAmount === null) {
    throw new Error(
      `Caixa ${sessao.number} está fechado sem conferência gravada. O banco não deveria permitir isso (migration pos:0002).`,
    );
  }
  return {
    esperado: sessao.expectedAmount,
    contado: sessao.countedAmount,
    diferenca: sessao.differenceAmount,
  };
}

/**
 * Recusa do DOMINIO vira 400 com a frase escrita, e nao 500.
 *
 * O dominio recusa com `RangeError` porque nao conhece HTTP - e certo que seja
 * assim. Sem esta traducao, a mensagem pensada para quem esta com o cliente na
 * frente viraria "erro interno do servidor" (CLAUDE.md, defeito da Fase 9).
 */
function comRecusaLegivel<T>(calculo: () => T, numeroDaVenda: string): T {
  try {
    return calculo();
  } catch (erro) {
    if (erro instanceof RangeError) {
      throw new BadRequestException(
        `${erro.message} A venda ${numeroDaVenda} foi registrada e está sem pagamento.`,
      );
    }
    throw erro;
  }
}

/** O erro do indice unico parcial de sessao aberta - e nao qualquer duplicata. */
function violouSessaoAberta(erro: unknown): boolean {
  const causa = (erro as { cause?: { code?: string; constraint?: string } }).cause;
  const alvo = causa ?? (erro as { code?: string; constraint?: string });
  return alvo?.code === "23505" && alvo?.constraint === "uq_pos_sessao_aberta_por_terminal";
}

/** O menor de dois valores decimais, comparado em inteiro de 6 casas. */
function menorDecimal(a: string, b: string): string {
  return paraInteiro(a) <= paraInteiro(b) ? a : b;
}

/** As formas do operador mais a linha do credito da troca, quando ele paga algo. */
function comLinhaDaTroca(
  formas: readonly { forma: FormaDePagamento; valor: string }[],
  aplicado: string,
): readonly { forma: FormaDePagamento; valor: string }[] {
  return paraInteiro(aplicado) > 0n
    ? [...formas, { forma: "exchange" as const, valor: paraTexto(paraInteiro(aplicado)) }]
    : formas;
}
