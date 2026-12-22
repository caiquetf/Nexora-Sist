import { BadRequestException, Inject, Injectable, Logger, NotFoundException } from "@nestjs/common";
import { DATABASE } from "@nexora/api-kit";
import {
  multiplicarDecimais,
  paraInteiro,
  paraTexto,
  recordAudit,
  somarDecimais,
  withTenantTransaction,
  type Database,
  type Executor,
} from "@nexora/core";
import { and, desc, eq } from "drizzle-orm";
import { uuidv7 } from "uuidv7";
import { cabeNaUnidade } from "../domain/quantidade.js";
import {
  accountEntries,
  cashMovements,
  customerAccounts,
  exchangeItems,
  exchanges,
  sessions,
  terminals,
} from "../schema/pos.js";
import { PreferenciasDoBalcaoService } from "./preferencias.service.js";
import {
  CATALOGO_DO_BALCAO,
  ESTOQUE_DO_BALCAO,
  type CatalogoDoBalcao,
  type EstoqueDoBalcao,
} from "./ports.js";
import type { Ator } from "./caixa.service.js";

/** Um item devolvido, ja resolvido no catalogo e com o valor conferido. */
export interface ItemDevolvido {
  readonly productId: string;
  readonly codigo: string;
  readonly description: string;
  readonly unitCode: string;
  readonly quantity: string;
  readonly unitValue: string;
  readonly total: string;
  readonly defective: boolean;
}

/** A devolucao apurada: os itens e o credito que eles valem. */
export interface DevolucaoApurada {
  readonly itens: readonly ItemDevolvido[];
  readonly credito: string;
  readonly notes: string | null;
}

export interface ContaDoCliente {
  readonly customerId: string;
  readonly nome: string;
  /** Positivo: credito na loja. Negativo: divida no crediario. */
  readonly saldo: string;
  readonly limite: string;
  /** Quanto de credito na loja da para usar agora. */
  readonly creditoDisponivel: string;
  /** Quanto ainda cabe no crediario. */
  readonly crediarioDisponivel: string;
}

export interface LancamentoDaConta {
  readonly id: string;
  readonly kind: string;
  readonly amount: string;
  readonly method: string | null;
  readonly reason: string | null;
  readonly saleId: string | null;
  readonly exchangeId: string | null;
  readonly occurredAt: Date;
}

/** O que a venda de balcao lanca na conta, conferido antes e gravado na transacao dela. */
export interface LancamentosDaVenda {
  readonly customerId: string;
  readonly creditoUsado: string;
  readonly crediario: string;
}

const ZERO = "0.000000";

function maior(a: string, b: string): string {
  return paraInteiro(a) >= paraInteiro(b) ? a : b;
}

function menor(a: string, b: string): string {
  return paraInteiro(a) <= paraInteiro(b) ? a : b;
}

/**
 * A conta do cliente (credito na loja e crediario) e a troca.
 *
 * Duas garantias que nao sao deste servico, e sim do BANCO (migration 0005):
 *   - o saldo e recalculado do zero pelo gatilho a cada lancamento;
 *   - o credito nao fica negativo e o crediario nao passa do limite, conferidos
 *     com a conta TRAVADA.
 *
 * O que fica aqui e a conferencia ANTES - para a recusa ser uma frase que diz o
 * que fazer, e nao a mensagem crua do gatilho - e a ordem dos passos.
 */
@Injectable()
export class ContaService {
  private readonly log = new Logger("ContaService");

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(CATALOGO_DO_BALCAO) private readonly catalogo: CatalogoDoBalcao,
    @Inject(ESTOQUE_DO_BALCAO) private readonly estoque: EstoqueDoBalcao,
    private readonly preferencias: PreferenciasDoBalcaoService,
  ) {}

  // -------------------------------------------------------------------------
  // Conferencias (fora de transacao: chamam portas)
  // -------------------------------------------------------------------------

  /**
   * O cliente que pode ter conta: identificado, ativo, e NAO o consumidor
   * padrao. O consumidor padrao e de todo cliente anonimo; credito nele seria
   * credito de qualquer um, e crediario nele, divida de ninguem.
   */
  async exigirClienteDaConta(
    ator: Ator,
    customerId: string,
  ): Promise<{ id: string; name: string }> {
    const cliente = await this.catalogo.cliente(ator.companyId, customerId);
    if (!cliente) throw new NotFoundException("Cliente não encontrado nesta empresa.");
    const padrao = await this.preferencias.consumidorPadrao(ator);
    if (padrao && padrao === customerId) {
      throw new BadRequestException(
        "O consumidor padrão do balcão não tem conta: identifique o cliente pelo nome.",
      );
    }
    return cliente;
  }

  /**
   * Resolve cada item devolvido no catalogo e confere o valor.
   *
   * O valor pago NUNCA passa do preco de agora: devolver por mais do que a
   * peca vale e o jeito mais simples de tirar dinheiro do caixa sem sangria.
   * Abaixo do preco e permitido - o cliente pode ter pago com desconto.
   */
  async apurarDevolucao(
    ator: Ator,
    entrada: {
      readonly returned: readonly {
        codigo: string;
        quantity: string;
        unitValue: string;
        defective?: boolean;
      }[];
      readonly notes?: string | null;
    },
  ): Promise<DevolucaoApurada> {
    if (entrada.returned.length === 0) {
      throw new BadRequestException("Informe o que o cliente devolveu.");
    }
    const itens: ItemDevolvido[] = [];
    for (const item of entrada.returned) {
      const codigo = item.codigo.trim();
      const produto = await this.catalogo.porCodigo(ator.companyId, codigo);
      if (!produto) throw new NotFoundException(`Nenhum produto com o código "${codigo}".`);
      if (!produto.salePrice) {
        throw new BadRequestException(
          `O produto ${produto.sku} não tem preço de venda: não há como conferir o valor da devolução.`,
        );
      }
      if (!cabeNaUnidade(item.quantity, produto.casasDaUnidade)) {
        throw new BadRequestException(
          produto.casasDaUnidade === 0
            ? `${produto.sku}: a unidade deste produto não aceita fração.`
            : `${produto.sku}: a unidade aceita no máximo ${produto.casasDaUnidade} casa(s) decimal(is).`,
        );
      }
      if (paraInteiro(item.unitValue) > paraInteiro(produto.salePrice)) {
        throw new BadRequestException(
          `${produto.name}: o valor da devolução (${item.unitValue}) passa do preço de agora (${produto.salePrice}). Devolva pelo valor que o cliente pagou, até o preço atual.`,
        );
      }
      const unitValue = paraTexto(paraInteiro(item.unitValue));
      itens.push({
        productId: produto.id,
        codigo,
        description: produto.name,
        unitCode: produto.unitCode,
        quantity: item.quantity,
        unitValue,
        total: multiplicarDecimais(item.quantity, unitValue),
        defective: item.defective === true,
      });
    }
    const credito = somarDecimais(itens.map((i) => i.total));
    if (paraInteiro(credito) <= 0n) {
      throw new BadRequestException("A devolução não vale nada: confira o valor pago.");
    }
    return { itens, credito, notes: entrada.notes ?? null };
  }

  /**
   * Confere, ANTES da venda existir, se a conta comporta o que a venda vai
   * lancar. O gatilho confere de novo com a conta travada; esta leitura existe
   * para a recusa acontecer antes de a mercadoria sair.
   */
  async conferirLancamentosDaVenda(ator: Ator, lancamentos: LancamentosDaVenda): Promise<void> {
    const conta = await this.lerConta(ator, lancamentos.customerId);
    const saldo = conta?.balance ?? ZERO;
    const limite = conta?.creditLimit ?? ZERO;
    if (paraInteiro(lancamentos.creditoUsado) > 0n) {
      const disponivel = maior(saldo, ZERO);
      if (paraInteiro(lancamentos.creditoUsado) > paraInteiro(disponivel)) {
        throw new BadRequestException(
          `O cliente tem ${disponivel} de crédito na loja, e o pagamento usa ${lancamentos.creditoUsado}. Nada foi registrado.`,
        );
      }
    }
    if (paraInteiro(lancamentos.crediario) > 0n) {
      if (paraInteiro(limite) === 0n) {
        throw new BadRequestException(
          "Este cliente não tem crediário liberado. Quem administra libera em Contas de clientes. Nada foi registrado.",
        );
      }
      const depois =
        paraInteiro(saldo) -
        paraInteiro(lancamentos.creditoUsado) -
        paraInteiro(lancamentos.crediario);
      if (depois < -paraInteiro(limite)) {
        const cabe =
          paraInteiro(saldo) - paraInteiro(lancamentos.creditoUsado) + paraInteiro(limite);
        throw new BadRequestException(
          `O crediário deste cliente comporta mais ${paraTexto(cabe > 0n ? cabe : 0n)} (limite ${limite}). Nada foi registrado.`,
        );
      }
    }
  }

  // -------------------------------------------------------------------------
  // Gravacao na transacao de quem chama
  // -------------------------------------------------------------------------

  /** A conta precisa existir antes do lancamento: e nela que o gatilho trava. */
  async garantirConta(tx: Executor, ator: Ator, customerId: string): Promise<void> {
    await tx
      .insert(customerAccounts)
      .values({
        companyId: ator.companyId,
        customerId,
        creditLimit: ZERO,
        balance: ZERO,
        createdBy: ator.userId,
        updatedBy: ator.userId,
      })
      .onConflictDoNothing();
  }

  async lancar(
    tx: Executor,
    ator: Ator,
    lancamento: {
      readonly customerId: string;
      readonly kind:
        "exchange_credit" | "receipt" | "store_credit_used" | "account_sale" | "adjust";
      readonly amount: string;
      readonly method?: string | null;
      readonly sessionId?: string | null;
      readonly saleId?: string | null;
      readonly exchangeId?: string | null;
      readonly reason?: string | null;
    },
  ): Promise<void> {
    await this.garantirConta(tx, ator, lancamento.customerId);
    await tx.insert(accountEntries).values({
      id: uuidv7(),
      companyId: ator.companyId,
      customerId: lancamento.customerId,
      kind: lancamento.kind,
      amount: lancamento.amount,
      method: lancamento.method ?? null,
      sessionId: lancamento.sessionId ?? null,
      saleId: lancamento.saleId ?? null,
      exchangeId: lancamento.exchangeId ?? null,
      reason: lancamento.reason ?? null,
      occurredAt: new Date(),
      createdAt: new Date(),
      createdBy: ator.userId,
    });
  }

  /** Grava a troca e os itens; devolve o id para o lancamento e o estoque. */
  async gravarTroca(
    tx: Executor,
    ator: Ator,
    troca: {
      readonly sessionId: string;
      readonly customerId: string | null;
      readonly saleId: string | null;
      readonly devolucao: DevolucaoApurada;
      readonly aplicado: string;
    },
  ): Promise<{ id: string; sobra: string }> {
    const id = uuidv7();
    const sobra = paraTexto(paraInteiro(troca.devolucao.credito) - paraInteiro(troca.aplicado));
    await tx.insert(exchanges).values({
      id,
      companyId: ator.companyId,
      sessionId: troca.sessionId,
      customerId: troca.customerId,
      saleId: troca.saleId,
      creditTotal: troca.devolucao.credito,
      appliedTotal: troca.aplicado,
      surplusTotal: sobra,
      notes: troca.devolucao.notes,
      occurredAt: new Date(),
      createdAt: new Date(),
      createdBy: ator.userId,
    });
    for (const item of troca.devolucao.itens) {
      await tx.insert(exchangeItems).values({
        id: uuidv7(),
        companyId: ator.companyId,
        exchangeId: id,
        productId: item.productId,
        codigo: item.codigo,
        description: item.description,
        unitCode: item.unitCode,
        quantity: item.quantity,
        unitValue: item.unitValue,
        total: item.total,
        defective: item.defective,
      });
    }
    if (paraInteiro(sobra) > 0n) {
      if (!troca.customerId) {
        throw new BadRequestException(
          `Sobram ${sobra} de crédito da troca: identifique o cliente para guardar o crédito na loja.`,
        );
      }
      await this.lancar(tx, ator, {
        customerId: troca.customerId,
        kind: "exchange_credit",
        amount: sobra,
        sessionId: troca.sessionId,
        exchangeId: id,
      });
    }
    await recordAudit(tx, {
      companyId: ator.companyId,
      userId: ator.userId,
      action: "pos.exchange.register",
      entityType: "pos_exchange",
      entityId: id,
      after: {
        credito: troca.devolucao.credito,
        aplicado: troca.aplicado,
        sobra,
        venda: troca.saleId,
        itens: troca.devolucao.itens.map((i) => ({
          codigo: i.codigo,
          quantidade: i.quantity,
          valor: i.unitValue,
          defeito: i.defective,
        })),
      },
      ...(ator.ipAddress ? { ipAddress: ator.ipAddress } : {}),
    });
    return { id, sobra };
  }

  /**
   * Depois da transacao, e sem derrubar a troca: o cliente ja devolveu a peca
   * e o credito ja foi dado. A falha fica no log - e a peca, num canto, ate
   * alguem lancar a entrada a mao. O que voltou com defeito nao volta.
   */
  async devolverAoEstoque(
    ator: Ator,
    warehouseId: string | null,
    exchangeId: string,
    devolucao: DevolucaoApurada,
  ): Promise<void> {
    const itens = devolucao.itens
      .filter((i) => !i.defective)
      .map((i) => ({ productId: i.productId, quantity: i.quantity }));
    if (itens.length === 0) return;
    if (!warehouseId) {
      this.log.error(
        `Troca ${exchangeId}: o terminal não tem depósito, a mercadoria não voltou ao estoque.`,
      );
      return;
    }
    await this.estoque.devolver(ator, { warehouseId, exchangeId, itens }).catch((erro: unknown) => {
      this.log.error(
        `Troca ${exchangeId} registrada, mas a mercadoria não voltou ao estoque: ${
          erro instanceof Error ? erro.message : String(erro)
        }`,
      );
    });
  }

  // -------------------------------------------------------------------------
  // Casos de uso proprios
  // -------------------------------------------------------------------------

  /**
   * A troca em que o cliente nao leva nada: tudo o que voltou vira credito na
   * loja. Com algo levado, a troca entra pela venda (`CaixaService.vender`).
   */
  async devolverParaCredito(
    ator: Ator,
    sessionId: string,
    entrada: {
      readonly customerId: string;
      readonly returned: readonly {
        codigo: string;
        quantity: string;
        unitValue: string;
        defective?: boolean;
      }[];
      readonly notes?: string | null;
    },
  ): Promise<{ exchangeId: string; credito: string; saldo: string }> {
    await this.exigirClienteDaConta(ator, entrada.customerId);
    const devolucao = await this.apurarDevolucao(ator, entrada);

    const { exchangeId, warehouseId } = await withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const terminal = await this.terminalDaSessao(tx, ator, sessionId);
        const troca = await this.gravarTroca(tx, ator, {
          sessionId,
          customerId: entrada.customerId,
          saleId: null,
          devolucao,
          aplicado: ZERO,
        });
        return { exchangeId: troca.id, warehouseId: terminal.warehouseId };
      },
      ator.userId,
    ).catch(traduzirRecusaDoBanco);

    await this.devolverAoEstoque(ator, warehouseId, exchangeId, devolucao);
    const conta = await this.lerConta(ator, entrada.customerId);
    return { exchangeId, credito: devolucao.credito, saldo: conta?.balance ?? ZERO };
  }

  /**
   * O cliente pagando o crediario no caixa.
   *
   * Em dinheiro, o valor entra na GAVETA: grava-se tambem um suprimento, com o
   * motivo dizendo de quem e. Sem isso a conferencia acusaria sobra exatamente
   * do valor recebido. Pix e cartao nao passam pela gaveta.
   *
   * So ate o valor da divida: receber a mais transformaria pagamento em credito
   * sem ninguem perceber, e credito na loja so nasce de troca ou de acerto.
   */
  async receber(
    ator: Ator,
    sessionId: string,
    entrada: { readonly customerId: string; readonly amount: string; readonly method: string },
  ): Promise<ContaDoCliente> {
    const cliente = await this.exigirClienteDaConta(ator, entrada.customerId);
    const conta = await this.lerConta(ator, entrada.customerId);
    const divida = -paraInteiro(conta?.balance ?? ZERO);
    if (divida <= 0n) {
      throw new BadRequestException(`${cliente.name} não deve nada no crediário.`);
    }
    if (paraInteiro(entrada.amount) > divida) {
      throw new BadRequestException(
        `${cliente.name} deve ${paraTexto(divida)} no crediário: receba no máximo esse valor.`,
      );
    }

    await withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        await this.terminalDaSessao(tx, ator, sessionId);
        await this.lancar(tx, ator, {
          customerId: entrada.customerId,
          kind: "receipt",
          amount: paraTexto(paraInteiro(entrada.amount)),
          method: entrada.method,
          sessionId,
        });
        if (entrada.method === "cash") {
          await tx.insert(cashMovements).values({
            id: uuidv7(),
            companyId: ator.companyId,
            sessionId,
            kind: "supply",
            amount: entrada.amount,
            reason: `Recebimento de crediário: ${cliente.name}`,
            occurredAt: new Date(),
            createdAt: new Date(),
            createdBy: ator.userId,
          });
        }
        await recordAudit(tx, {
          companyId: ator.companyId,
          userId: ator.userId,
          action: "pos.account.receive",
          entityType: "pos_customer_account",
          entityId: entrada.customerId,
          after: { valor: entrada.amount, forma: entrada.method, sessao: sessionId },
          ...(ator.ipAddress ? { ipAddress: ator.ipAddress } : {}),
        });
      },
      ator.userId,
    ).catch(traduzirRecusaDoBanco);

    return this.consultar(ator, entrada.customerId);
  }

  async consultar(ator: Ator, customerId: string): Promise<ContaDoCliente> {
    const cliente = await this.catalogo.cliente(ator.companyId, customerId);
    if (!cliente) throw new NotFoundException("Cliente não encontrado nesta empresa.");
    const conta = await this.lerConta(ator, customerId);
    return montarConta(customerId, cliente.name, conta);
  }

  /**
   * As contas com movimento ou crediario liberado.
   *
   * O nome vem do cadastro, um por conta: sao os poucos clientes de confianca
   * e os que tem credito de troca - dezenas, nao milhares.
   */
  async listar(ator: Ator): Promise<readonly ContaDoCliente[]> {
    const linhas = await withTenantTransaction(
      this.db,
      ator.companyId,
      (tx) =>
        tx
          .select()
          .from(customerAccounts)
          .where(eq(customerAccounts.companyId, ator.companyId))
          .orderBy(customerAccounts.balance),
      ator.userId,
    );
    const contas: ContaDoCliente[] = [];
    for (const l of linhas) {
      const cliente = await this.catalogo.cliente(ator.companyId, l.customerId);
      contas.push(montarConta(l.customerId, cliente?.name ?? "(cliente removido do cadastro)", l));
    }
    return contas;
  }

  async extrato(ator: Ator, customerId: string): Promise<readonly LancamentoDaConta[]> {
    return withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const linhas = await tx
          .select()
          .from(accountEntries)
          .where(
            and(
              eq(accountEntries.companyId, ator.companyId),
              eq(accountEntries.customerId, customerId),
            ),
          )
          .orderBy(desc(accountEntries.occurredAt), desc(accountEntries.id));
        return linhas.map((l) => ({
          id: l.id,
          kind: l.kind,
          amount: l.amount,
          method: l.method,
          reason: l.reason,
          saleId: l.saleId,
          exchangeId: l.exchangeId,
          occurredAt: l.occurredAt,
        }));
      },
      ator.userId,
    );
  }

  async definirLimite(ator: Ator, customerId: string, limite: string): Promise<ContaDoCliente> {
    await this.exigirClienteDaConta(ator, customerId);
    await withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        await this.garantirConta(tx, ator, customerId);
        const [antes] = await tx
          .select({ creditLimit: customerAccounts.creditLimit })
          .from(customerAccounts)
          .where(
            and(
              eq(customerAccounts.companyId, ator.companyId),
              eq(customerAccounts.customerId, customerId),
            ),
          )
          .for("update");
        await tx
          .update(customerAccounts)
          .set({ creditLimit: limite, updatedBy: ator.userId })
          .where(
            and(
              eq(customerAccounts.companyId, ator.companyId),
              eq(customerAccounts.customerId, customerId),
            ),
          );
        await recordAudit(tx, {
          companyId: ator.companyId,
          userId: ator.userId,
          action: "pos.account.limit",
          entityType: "pos_customer_account",
          entityId: customerId,
          before: { limite: antes?.creditLimit ?? null },
          after: { limite },
          ...(ator.ipAddress ? { ipAddress: ator.ipAddress } : {}),
        });
      },
      ator.userId,
    );
    return this.consultar(ator, customerId);
  }

  async acertar(
    ator: Ator,
    customerId: string,
    acerto: { readonly amount: string; readonly reason: string },
  ): Promise<ContaDoCliente> {
    await this.exigirClienteDaConta(ator, customerId);
    const negativo = acerto.amount.trim().startsWith("-");
    const valor = paraInteiro(acerto.amount.trim().replace(/^-/, ""));
    await withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        await this.lancar(tx, ator, {
          customerId,
          kind: "adjust",
          amount: paraTexto(negativo ? -valor : valor),
          reason: acerto.reason,
        });
        await recordAudit(tx, {
          companyId: ator.companyId,
          userId: ator.userId,
          action: "pos.account.adjust",
          entityType: "pos_customer_account",
          entityId: customerId,
          after: { valor: acerto.amount, motivo: acerto.reason },
          ...(ator.ipAddress ? { ipAddress: ator.ipAddress } : {}),
        });
      },
      ator.userId,
    );
    return this.consultar(ator, customerId);
  }

  // -------------------------------------------------------------------------
  // Internos
  // -------------------------------------------------------------------------

  private async lerConta(
    ator: Ator,
    customerId: string,
  ): Promise<typeof customerAccounts.$inferSelect | null> {
    const [linha] = await withTenantTransaction(
      this.db,
      ator.companyId,
      (tx) =>
        tx
          .select()
          .from(customerAccounts)
          .where(
            and(
              eq(customerAccounts.companyId, ator.companyId),
              eq(customerAccounts.customerId, customerId),
            ),
          )
          .limit(1),
      ator.userId,
    );
    return linha ?? null;
  }

  /** A sessao aberta e o deposito do terminal dela. */
  async terminalDaSessao(
    tx: Executor,
    ator: Ator,
    sessionId: string,
  ): Promise<{ warehouseId: string | null }> {
    const [linha] = await tx
      .select({ status: sessions.status, warehouseId: terminals.warehouseId })
      .from(sessions)
      .innerJoin(
        terminals,
        and(eq(terminals.companyId, sessions.companyId), eq(terminals.id, sessions.terminalId)),
      )
      .where(and(eq(sessions.companyId, ator.companyId), eq(sessions.id, sessionId)))
      .limit(1);
    if (!linha) throw new NotFoundException("Caixa não encontrado nesta empresa.");
    if (linha.status !== "open") {
      throw new BadRequestException("Este caixa está fechado: abra o caixa para continuar.");
    }
    return { warehouseId: linha.warehouseId };
  }
}

function montarConta(
  customerId: string,
  nome: string,
  conta: { balance: string; creditLimit: string } | null,
): ContaDoCliente {
  const saldo = paraTexto(paraInteiro(conta?.balance ?? ZERO));
  const limite = paraTexto(paraInteiro(conta?.creditLimit ?? ZERO));
  const cabe = paraInteiro(saldo) + paraInteiro(limite);
  return {
    customerId,
    nome,
    saldo,
    limite,
    creditoDisponivel: maior(saldo, ZERO),
    // Credito na loja nao aumenta o crediario: quem tem R$ 10 de credito e
    // limite de R$ 100 pode levar R$ 110 - R$ 10 no credito, R$ 100 na conta.
    crediarioDisponivel:
      paraInteiro(limite) === 0n ? ZERO : menor(paraTexto(cabe > 0n ? cabe : 0n), limite),
  };
}

/**
 * A recusa do gatilho da conta, em frase de gente. A conferencia de antes
 * evita quase sempre; isto e para a corrida que ela nao pega - dois caixas
 * usando o mesmo credito no mesmo segundo.
 */
export function traduzirRecusaDoBanco(erro: unknown): never {
  const mensagem = erro instanceof Error ? erro.message : String(erro);
  const causa = erro instanceof Error && erro.cause instanceof Error ? erro.cause.message : "";
  const texto = `${mensagem} ${causa}`;
  if (texto.includes("nexora_conta: credito na loja insuficiente")) {
    throw new BadRequestException("O crédito na loja do cliente não cobre este valor.");
  }
  if (texto.includes("nexora_conta: limite do crediario")) {
    throw new BadRequestException("O crediário do cliente não comporta este valor.");
  }
  if (texto.includes("nao esta aberta")) {
    throw new BadRequestException("Este caixa está fechado: abra o caixa para continuar.");
  }
  throw erro;
}
