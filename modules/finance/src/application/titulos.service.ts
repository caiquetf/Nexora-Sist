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
import { and, asc, count, eq, gte, isNull, lte, ne } from "drizzle-orm";
import { uuidv7 } from "uuidv7";
import { paraInteiro, paraTexto } from "../domain/lancamento.js";
import {
  espelhar,
  pernasDaBaixa,
  pernasDaEmissao,
  type ContasDaBaixa,
  type EspecieDoTitulo,
} from "../domain/titulo.js";
import { bankAccounts, documents, settlements } from "../schema/finance.js";
import { LancamentosService, type Ator } from "./lancamentos.service.js";

export interface EntradaDeTitulo {
  readonly branchId: string;
  readonly kind: EspecieDoTitulo;
  readonly partnerId: string;
  readonly description?: string | null;
  readonly issueDate: string;
  readonly dueDate: string;
  readonly amount: string;
  /** A conta do titulo: Clientes, ou Fornecedores. */
  readonly accountId: string;
  /** A contrapartida da emissao: a receita, ou a despesa. */
  readonly counterAccountId: string;
  readonly costCenterId?: string | null;
  readonly origin?: string;
  readonly referenceId?: string | null;
}

export interface EntradaDeBaixa {
  readonly settlementDate: string;
  /** Quanto do PRINCIPAL amortizar. */
  readonly amount: string;
  readonly discount?: string | null;
  readonly interest?: string | null;
  readonly bankAccountId?: string | null;
  /** Quando nao ha conta bancaria: a conta contabil de onde o dinheiro sai. */
  readonly financialAccountId?: string | null;
  readonly discountAccountId?: string | null;
  readonly interestAccountId?: string | null;
  readonly notes?: string | null;
}

export interface TituloResumo {
  readonly id: string;
  readonly number: string;
  readonly kind: EspecieDoTitulo;
  readonly partnerId: string;
  readonly description: string | null;
  readonly issueDate: string;
  readonly dueDate: string;
  readonly amount: string;
  readonly settledAmount: string;
  /** O que falta receber ou pagar. Derivado, para a tela nao subtrair sozinha. */
  readonly openAmount: string;
  readonly status: string;
  readonly entryId: string;
}

export interface BaixaRegistrada {
  readonly id: string;
  readonly kind: string;
  readonly settlementDate: string;
  readonly amount: string;
  readonly discount: string;
  readonly interest: string;
  readonly entryId: string;
  readonly notes: string | null;
  readonly reversesId: string | null;
}

export interface TituloDetalhe extends TituloResumo {
  readonly branchId: string;
  readonly accountId: string;
  readonly costCenterId: string | null;
  readonly origin: string;
  readonly referenceId: string | null;
  readonly cancelledAt: Date | null;
  readonly cancelReason: string | null;
  readonly baixas: readonly BaixaRegistrada[];
}

export interface PaginaDeTitulos {
  readonly items: readonly TituloResumo[];
  readonly page: number;
  readonly pageSize: number;
  readonly total: number;
}

/**
 * Contas a pagar e a receber.
 *
 * A regra que o modulo inteiro existe para sustentar: **titulo e baixa nascem
 * junto com o lancamento no razao, na MESMA transacao**. Nao ha caminho que
 * crie um sem o outro - a coluna `entry_id` e `NOT NULL`, e o banco recusa.
 *
 * Sem isso, o contas a receber e o balancete seriam dois numeros sobre o mesmo
 * dinheiro, livres para divergir. E quando divergem, ninguem sabe qual esta
 * certo, porque os dois foram escritos pela mesma aplicacao que errou.
 */
@Injectable()
export class TitulosService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly lancamentos: LancamentosService,
  ) {}

  async emitir(ator: Ator, entrada: EntradaDeTitulo): Promise<TituloDetalhe> {
    const id = await withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => this.emitirNaTransacao(tx, ator, entrada),
      ator.userId,
    );
    return this.detalhe(ator, id);
  }

  /**
   * Varios titulos numa transacao SO - as parcelas de uma condicao de pagamento.
   *
   * Existe porque um plano de parcelas e tudo ou nada. Emitindo uma por vez,
   * cada uma com a propria transacao, uma falha no meio deixa um plano PARCIAL:
   * a primeira parcela existe, a terceira nao, e nada no sistema sabe que
   * faltam duas - a conferencia por documento de origem acha a primeira e
   * conclui que o recebimento ja tem titulo. A divida some pela metade, sem
   * erro nenhum.
   */
  async emitirLote(ator: Ator, entradas: readonly EntradaDeTitulo[]): Promise<readonly string[]> {
    if (entradas.length === 0) return [];
    return withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const ids: string[] = [];
        for (const entrada of entradas) {
          ids.push(await this.emitirNaTransacao(tx, ator, entrada));
        }
        return ids;
      },
      ator.userId,
    );
  }

  /**
   * O mesmo, dentro de uma transacao ja aberta.
   *
   * Recebe a transacao em vez de abrir a propria (CLAUDE.md, defeito 2): quem
   * emite um lote precisa das N escritas na MESMA transacao, e abrir uma por
   * titulo pegaria N conexoes do pool em sequencia - alem de nao ser atomico.
   */
  async emitirNaTransacao(tx: Executor, ator: Ator, entrada: EntradaDeTitulo): Promise<string> {
    if (entrada.dueDate < entrada.issueDate) {
      throw new BadRequestException("O vencimento não pode ser anterior à emissão.");
    }

    const escopo = new ScopedDb(tx, { companyId: ator.companyId, userId: ator.userId });

    // O lancamento PRIMEIRO, na mesma transacao: o titulo aponta para ele,
    // e `entry_id NOT NULL` faz o banco recusar a ordem inversa.
    const entryId = await this.lancamentos.lancarNaTransacao(tx, ator, {
      branchId: entrada.branchId,
      entryDate: entrada.issueDate,
      memo: entrada.description ?? null,
      origin: entrada.origin ?? "manual",
      referenceId: entrada.referenceId ?? null,
      lines: pernasDaEmissao(
        entrada.kind,
        entrada.accountId,
        entrada.counterAccountId,
        entrada.amount,
      ).map((p) => ({
        ...p,
        partnerId: entrada.partnerId,
        costCenterId: entrada.costCenterId,
      })),
    });

    const numero = await allocateNumber(tx, {
      companyId: ator.companyId,
      branchId: entrada.branchId,
      series: entrada.kind === "receivable" ? "finance_receivable" : "finance_payable",
      prefix: entrada.kind === "receivable" ? "REC" : "PAG",
    });

    const novo = uuidv7();
    await escopo.insertInto(documents, {
      id: novo,
      branchId: entrada.branchId,
      number: numero.formatted,
      kind: entrada.kind,
      partnerId: entrada.partnerId,
      description: entrada.description ?? null,
      issueDate: entrada.issueDate,
      dueDate: entrada.dueDate,
      amount: entrada.amount,
      accountId: entrada.accountId,
      costCenterId: entrada.costCenterId ?? null,
      origin: entrada.origin ?? "manual",
      referenceId: entrada.referenceId ?? null,
      entryId,
      createdBy: ator.userId,
    });

    await recordAudit(tx, {
      companyId: ator.companyId,
      userId: ator.userId,
      action: `finance.document.${entrada.kind}.create`,
      entityType: "finance_document",
      entityId: novo,
      after: { numero: numero.formatted, valor: entrada.amount, vencimento: entrada.dueDate },
      ...(ator.ipAddress ? { ipAddress: ator.ipAddress } : {}),
    });

    return novo;
  }

  /**
   * Baixa, total ou parcial.
   *
   * Quanto ainda cabe e conferido pelo BANCO, no gatilho, com `FOR UPDATE` no
   * titulo: duas baixas simultaneas do mesmo titulo leriam o mesmo total e as
   * duas passariam, deixando um titulo de 100 com 150 baixados. A conferencia
   * aqui existe para a mensagem ser legivel, e nao para ser a garantia.
   */
  async baixar(ator: Ator, id: string, entrada: EntradaDeBaixa): Promise<TituloDetalhe> {
    await withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => this.baixarNaTransacao(tx, ator, id, entrada),
      ator.userId,
    );

    return this.detalhe(ator, id);
  }

  /**
   * Emite o titulo e ja baixa parte dele, numa transacao so.
   *
   * O caso e o sinal de encomenda: a venda sai com parte paga antes. Emitir e
   * baixar em transacoes separadas deixaria uma janela em que o titulo existe
   * cheio - e se a baixa falhasse, a retomada acharia o titulo ja emitido e
   * nao completaria, cobrando do cliente o que ele ja pagou.
   */
  async emitirComBaixas(
    ator: Ator,
    entrada: EntradaDeTitulo,
    baixas: readonly EntradaDeBaixa[],
  ): Promise<string> {
    return withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const id = await this.emitirNaTransacao(tx, ator, entrada);
        for (const baixa of baixas) await this.baixarNaTransacao(tx, ator, id, baixa);
        return id;
      },
      ator.userId,
    );
  }

  private async baixarNaTransacao(
    tx: Executor,
    ator: Ator,
    id: string,
    entrada: EntradaDeBaixa,
  ): Promise<void> {
    const escopo = new ScopedDb(tx, { companyId: ator.companyId, userId: ator.userId });
    const titulo = await this.exigirTitulo(tx, ator, id, true);

    if (titulo.status === "cancelled") {
      throw new BadRequestException("Este título foi cancelado: não recebe baixa.");
    }
    const emAberto = paraInteiro(titulo.amount) - paraInteiro(titulo.settledAmount);
    if (paraInteiro(entrada.amount) > emAberto) {
      throw new BadRequestException(
        `A baixa passa do título: restam ${paraTexto(emAberto)} em aberto.`,
      );
    }

    const contas = await this.contasDaBaixa(tx, ator, titulo.accountId, entrada);
    const pernas = pernasDaBaixa(titulo.kind as EspecieDoTitulo, contas, {
      principal: entrada.amount,
      desconto: entrada.discount,
      juros: entrada.interest,
    });

    const entryId = await this.lancamentos.lancarNaTransacao(tx, ator, {
      branchId: titulo.branchId,
      entryDate: entrada.settlementDate,
      memo: `Baixa do título ${titulo.number}`,
      origin: "settlement",
      referenceId: titulo.id,
      lines: pernas.map((p) => ({
        ...p,
        partnerId: titulo.partnerId,
        costCenterId: titulo.costCenterId,
      })),
    });

    await escopo.insertInto(settlements, {
      id: uuidv7(),
      documentId: titulo.id,
      kind: "settlement",
      settlementDate: entrada.settlementDate,
      amount: entrada.amount,
      discount: entrada.discount ?? "0",
      interest: entrada.interest ?? "0",
      bankAccountId: entrada.bankAccountId ?? null,
      entryId,
      notes: entrada.notes ?? null,
      createdBy: ator.userId,
    });

    await recordAudit(tx, {
      companyId: ator.companyId,
      userId: ator.userId,
      action: "finance.document.settle",
      entityType: "finance_document",
      entityId: titulo.id,
      after: { valor: entrada.amount, data: entrada.settlementDate },
      ...(ator.ipAddress ? { ipAddress: ator.ipAddress } : {}),
    });
  }

  /**
   * Estorna uma baixa: lanca o inverso, e nao apaga.
   *
   * A baixa original fica no historico. "Por que este titulo voltou a estar em
   * aberto" e uma pergunta que aparece, e uma baixa apagada some com a resposta.
   */
  async estornarBaixa(
    ator: Ator,
    id: string,
    settlementId: string,
    motivo: string,
  ): Promise<TituloDetalhe> {
    await withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const escopo = new ScopedDb(tx, { companyId: ator.companyId, userId: ator.userId });
        const titulo = await this.exigirTitulo(tx, ator, id, true);

        const [baixa] = await tx
          .select()
          .from(settlements)
          .where(
            and(
              eq(settlements.companyId, ator.companyId),
              eq(settlements.id, settlementId),
              eq(settlements.documentId, id),
            ),
          )
          .limit(1);
        if (!baixa) throw new NotFoundException("Baixa não encontrada neste título.");
        if (baixa.kind === "reversal") {
          throw new BadRequestException("Esta linha já é um estorno.");
        }

        // As pernas do estorno sao as da baixa, espelhadas. Recalcula-las a
        // partir do lancamento ORIGINAL, e nao remonta-las das contas de hoje:
        // a conta de desconto pode ter mudado desde entao, e o estorno tem de
        // desfazer o que foi feito, nao o que seria feito agora.
        const pernasOriginais = await this.lancamentos.pernasDe(tx, ator, baixa.entryId);
        const entryId = await this.lancamentos.lancarNaTransacao(tx, ator, {
          branchId: titulo.branchId,
          entryDate: new Date().toISOString().slice(0, 10),
          memo: `Estorno da baixa de ${titulo.number}: ${motivo}`,
          origin: "settlement",
          referenceId: titulo.id,
          lines: espelhar(pernasOriginais).map((p) => ({
            ...p,
            partnerId: titulo.partnerId,
            costCenterId: titulo.costCenterId,
          })),
        });

        await escopo.insertInto(settlements, {
          id: uuidv7(),
          documentId: titulo.id,
          kind: "reversal",
          reversesId: baixa.id,
          settlementDate: new Date().toISOString().slice(0, 10),
          amount: baixa.amount,
          discount: baixa.discount,
          interest: baixa.interest,
          bankAccountId: baixa.bankAccountId,
          entryId,
          notes: motivo,
          createdBy: ator.userId,
        });

        await recordAudit(tx, {
          companyId: ator.companyId,
          userId: ator.userId,
          action: "finance.document.settle.reverse",
          entityType: "finance_document",
          entityId: titulo.id,
          before: { baixa: baixa.id, valor: baixa.amount },
          after: { motivo },
          ...(ator.ipAddress ? { ipAddress: ator.ipAddress } : {}),
        });
      },
      ator.userId,
    );

    return this.detalhe(ator, id);
  }

  /** Cancela o titulo. O banco recusa se houver baixa nao estornada. */
  async cancelar(ator: Ator, id: string, motivo: string): Promise<TituloDetalhe> {
    await withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const escopo = new ScopedDb(tx, { companyId: ator.companyId, userId: ator.userId });
        const titulo = await this.exigirTitulo(tx, ator, id, true);
        if (titulo.cancelledAt) throw new BadRequestException("Este título já foi cancelado.");

        // O CANCELAMENTO ESTORNA A EMISSAO, na mesma transacao.
        //
        // Sem isto, o titulo ficava `cancelled` e a divida do cliente e a
        // receita continuavam no balancete: o documento dizia que nao existe
        // mais, e o razao continuava afirmando que alguem deve. Cancelar um
        // titulo e desfazer o fato inteiro, e o fato inclui o lancamento.
        //
        // Espelha as pernas do lancamento ORIGINAL, e nao remonta a partir das
        // contas de hoje - a conta de receita pode ter mudado desde a emissao.
        const pernasDaEmissao = await this.lancamentos.pernasDe(tx, ator, titulo.entryId);
        await this.lancamentos.lancarNaTransacao(tx, ator, {
          branchId: titulo.branchId,
          entryDate: new Date().toISOString().slice(0, 10),
          memo: `Cancelamento do título ${titulo.number}: ${motivo}`,
          origin: titulo.origin,
          referenceId: titulo.id,
          lines: espelhar(pernasDaEmissao).map((p) => ({
            ...p,
            partnerId: titulo.partnerId,
            costCenterId: titulo.costCenterId,
          })),
        });

        await escopo.update(
          documents,
          {
            cancelledAt: new Date(),
            cancelReason: motivo,
            status: "cancelled",
            updatedBy: ator.userId,
          },
          eq(documents.id, id),
        );

        await recordAudit(tx, {
          companyId: ator.companyId,
          userId: ator.userId,
          action: "finance.document.cancel",
          entityType: "finance_document",
          entityId: id,
          after: { motivo },
          ...(ator.ipAddress ? { ipAddress: ator.ipAddress } : {}),
        });
      },
      ator.userId,
    );

    return this.detalhe(ator, id);
  }

  async detalhe(ator: Ator, id: string): Promise<TituloDetalhe> {
    return withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const titulo = await this.exigirTitulo(tx, ator, id, false);
        const baixas = await tx
          .select({
            id: settlements.id,
            kind: settlements.kind,
            settlementDate: settlements.settlementDate,
            amount: settlements.amount,
            discount: settlements.discount,
            interest: settlements.interest,
            entryId: settlements.entryId,
            notes: settlements.notes,
            reversesId: settlements.reversesId,
          })
          .from(settlements)
          .where(and(eq(settlements.companyId, ator.companyId), eq(settlements.documentId, id)))
          .orderBy(asc(settlements.createdAt));

        return { ...paraResumo(titulo), ...paraDetalhe(titulo), baixas };
      },
      ator.userId,
    );
  }

  async listar(
    ator: Ator,
    filtro: {
      kind?: EspecieDoTitulo;
      status?: string;
      partnerId?: string;
      venceAte?: string;
      venceDe?: string;
      page?: number;
      pageSize?: number;
    } = {},
  ): Promise<PaginaDeTitulos> {
    const page = Math.max(1, filtro.page ?? 1);
    const pageSize = Math.min(200, Math.max(1, filtro.pageSize ?? 25));

    return withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const condicoes = [eq(documents.companyId, ator.companyId)];
        if (filtro.kind) condicoes.push(eq(documents.kind, filtro.kind));
        if (filtro.status) condicoes.push(eq(documents.status, filtro.status));
        if (filtro.partnerId) condicoes.push(eq(documents.partnerId, filtro.partnerId));
        if (filtro.venceDe) condicoes.push(gte(documents.dueDate, filtro.venceDe));
        if (filtro.venceAte) condicoes.push(lte(documents.dueDate, filtro.venceAte));
        const onde = and(...condicoes)!;

        const linhas = await tx
          .select()
          .from(documents)
          .where(onde)
          .orderBy(asc(documents.dueDate), asc(documents.number))
          .limit(pageSize)
          .offset((page - 1) * pageSize);

        const [contagem] = await tx.select({ total: count() }).from(documents).where(onde);
        return {
          page,
          pageSize,
          total: Number(contagem?.total ?? 0),
          items: linhas.map(paraResumo),
        };
      },
      ator.userId,
    );
  }

  /**
   * O titulo que veio DESTE documento de origem, se ja existir.
   *
   * E a idempotencia da emissao automatica: a retomada da baixa de uma venda
   * chama a ponte de novo, e um segundo titulo cobraria o cliente duas vezes.
   */
  async daOrigem(ator: Ator, origin: string, referenceId: string): Promise<string | null> {
    return withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const [linha] = await tx
          .select({ id: documents.id })
          .from(documents)
          .where(
            and(
              eq(documents.companyId, ator.companyId),
              eq(documents.origin, origin),
              eq(documents.referenceId, referenceId),
              // Cancelado nao conta. Sem isto, uma venda cujo titulo automatico
              // foi cancelado nunca mais reemitia - e o `doctor` tambem nao a
              // apontava, porque enxergava um documento com aquele documento de
              // origem. A cobranca simplesmente sumia, sem erro nenhum.
              ne(documents.status, "cancelled"),
            ),
          )
          .limit(1);
        return linha?.id ?? null;
      },
      ator.userId,
    );
  }

  async criarContaBancaria(
    ator: Ator,
    entrada: {
      branchId: string;
      name: string;
      accountId: string;
      bankCode?: string | null;
      agency?: string | null;
      number?: string | null;
    },
  ): Promise<{ id: string }> {
    return withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const escopo = new ScopedDb(tx, { companyId: ator.companyId, userId: ator.userId });
        const id = uuidv7();
        await escopo.insertInto(bankAccounts, {
          id,
          branchId: entrada.branchId,
          name: entrada.name,
          accountId: entrada.accountId,
          bankCode: entrada.bankCode ?? null,
          agency: entrada.agency ?? null,
          number: entrada.number ?? null,
          createdBy: ator.userId,
        });
        return { id };
      },
      ator.userId,
    );
  }

  async listarContasBancarias(ator: Ator) {
    return withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) =>
        tx
          .select({
            id: bankAccounts.id,
            name: bankAccounts.name,
            accountId: bankAccounts.accountId,
            bankCode: bankAccounts.bankCode,
            agency: bankAccounts.agency,
            number: bankAccounts.number,
          })
          .from(bankAccounts)
          .where(
            and(
              eq(bankAccounts.companyId, ator.companyId),
              eq(bankAccounts.isActive, true),
              isNull(bankAccounts.deletedAt),
            ),
          )
          .orderBy(asc(bankAccounts.name)),
      ator.userId,
    );
  }

  /** A conta financeira sai da conta bancaria, quando ha uma. */
  private async contasDaBaixa(
    tx: Executor,
    ator: Ator,
    contaDoTitulo: string,
    entrada: EntradaDeBaixa,
  ): Promise<ContasDaBaixa> {
    let contaFinanceira = entrada.financialAccountId ?? null;
    if (entrada.bankAccountId) {
      const [banco] = await tx
        .select({ accountId: bankAccounts.accountId })
        .from(bankAccounts)
        .where(
          and(
            eq(bankAccounts.companyId, ator.companyId),
            eq(bankAccounts.id, entrada.bankAccountId),
            isNull(bankAccounts.deletedAt),
          ),
        )
        .limit(1);
      if (!banco) throw new NotFoundException("Conta bancária não encontrada nesta empresa.");
      contaFinanceira = banco.accountId;
    }
    if (!contaFinanceira) {
      throw new BadRequestException(
        "Informe a conta bancária, ou a conta contábil de onde o dinheiro sai.",
      );
    }
    return {
      contaDoTitulo,
      contaFinanceira,
      contaDeDesconto: entrada.discountAccountId ?? null,
      contaDeJuros: entrada.interestAccountId ?? null,
    };
  }

  private async exigirTitulo(
    tx: Executor,
    ator: Ator,
    id: string,
    travar: boolean,
  ): Promise<typeof documents.$inferSelect> {
    // `FOR UPDATE` na baixa: sem ele, duas baixas simultaneas leriam o mesmo
    // valor em aberto. O gatilho tambem trava, e ter as duas travas e de
    // proposito - esta da a mensagem boa, aquela da a garantia.
    const consulta = tx
      .select()
      .from(documents)
      .where(and(eq(documents.companyId, ator.companyId), eq(documents.id, id)))
      .limit(1);
    const [linha] = await (travar ? consulta.for("update") : consulta);
    if (!linha) throw new NotFoundException("Título não encontrado nesta empresa.");
    return linha;
  }
}

function paraResumo(linha: typeof documents.$inferSelect): TituloResumo {
  return {
    id: linha.id,
    number: linha.number,
    kind: linha.kind as EspecieDoTitulo,
    partnerId: linha.partnerId,
    description: linha.description,
    issueDate: linha.issueDate,
    dueDate: linha.dueDate,
    amount: linha.amount,
    settledAmount: linha.settledAmount,
    openAmount: paraTexto(paraInteiro(linha.amount) - paraInteiro(linha.settledAmount)),
    status: linha.status,
    entryId: linha.entryId,
  };
}

function paraDetalhe(linha: typeof documents.$inferSelect) {
  return {
    branchId: linha.branchId,
    accountId: linha.accountId,
    costCenterId: linha.costCenterId,
    origin: linha.origin,
    referenceId: linha.referenceId,
    cancelledAt: linha.cancelledAt,
    cancelReason: linha.cancelReason,
  };
}
