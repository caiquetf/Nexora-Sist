import { dataLocal } from "@nexora/contracts";
import { BadRequestException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import { DATABASE } from "@nexora/api-kit";
import {
  ScopedDb,
  allocateNumber,
  branches,
  recordAudit,
  withTenantTransaction,
  type Database,
  type Executor,
} from "@nexora/core";
import { and, asc, count, desc, eq, gte, inArray, isNull, lte, sql } from "drizzle-orm";
import { uuidv7 } from "uuidv7";
import { ladoOposto, type NaturezaDaConta } from "../domain/conta.js";
import {
  conferirFechamento,
  paraInteiro,
  paraTexto,
  temAsDuasPernas,
  type LinhaParaLancar,
} from "../domain/lancamento.js";
import { accounts, entries, entryLines } from "../schema/finance.js";

export interface Ator {
  readonly companyId: string;
  readonly userId: string;
  readonly ipAddress?: string;
}

export interface EntradaDeLancamento {
  readonly branchId: string;
  readonly entryDate: string;
  readonly memo?: string | null;
  readonly origin?: string;
  readonly referenceId?: string | null;
  readonly lines: readonly LinhaParaLancar[];
}

export interface LinhaDoRazao {
  readonly id: string;
  readonly accountId: string;
  readonly accountCode: string;
  readonly accountName: string;
  readonly costCenterId: string | null;
  readonly partnerId: string | null;
  readonly side: string;
  readonly amount: string;
  readonly memo: string | null;
}

export interface LancamentoDetalhe {
  readonly id: string;
  readonly number: string;
  readonly branchId: string;
  readonly entryDate: string;
  readonly memo: string | null;
  readonly origin: string;
  readonly referenceId: string | null;
  readonly reversesId: string | null;
  readonly createdAt: Date;
  readonly lines: readonly LinhaDoRazao[];
  readonly totalDebito: string;
  readonly totalCredito: string;
}

export interface PaginaDeLancamentos {
  readonly items: readonly {
    id: string;
    number: string;
    entryDate: string;
    memo: string | null;
    origin: string;
    total: string;
  }[];
  readonly page: number;
  readonly pageSize: number;
  readonly total: number;
}

export interface RecorteDoBalancete {
  readonly de?: string;
  readonly ate?: string;
  readonly branchId?: string;
  readonly costCenterId?: string;
  /** Limita a uma subarvore do plano - "1.01." pega a conta e as filhas. */
  readonly caminho?: string;
}

export interface LinhaDoBalancete {
  readonly accountId: string;
  readonly code: string;
  readonly name: string;
  readonly kind: NaturezaDaConta;
  readonly normalSide: string;
  readonly debitos: string;
  readonly creditos: string;
  /** Positivo quando o saldo esta do lado NORMAL da conta. */
  readonly saldo: string;
}

export interface Balancete {
  readonly linhas: readonly LinhaDoBalancete[];
  readonly totalDebito: string;
  readonly totalCredito: string;
  /** Debitos menos creditos. O criterio de saida da fase cobra que seja zero. */
  readonly diferenca: string;
}

/**
 * O razao.
 *
 * Duas coisas nao acontecem aqui, e e de proposito: o servico NAO confere se o
 * lancamento fecha como ultima palavra (o banco confere, por constraint
 * diferida), e o servico NAO altera nem apaga lancamento (o banco recusa). O
 * que ele faz e dar mensagem legivel antes, e montar o estorno.
 */
@Injectable()
export class LancamentosService {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  async lancar(ator: Ator, entrada: EntradaDeLancamento): Promise<LancamentoDetalhe> {
    const id = await withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => this.lancarNaTransacao(tx, ator, entrada),
      ator.userId,
    );
    return this.detalhe(ator, id);
  }

  /**
   * O lancamento DENTRO de uma transacao que ja esta aberta.
   *
   * Existe porque outros casos de uso deste modulo - emitir titulo, baixar
   * titulo - precisam do lancamento e do documento na MESMA transacao: um
   * titulo sem o lancamento dele, ou o inverso, e a divergencia que partidas
   * dobradas existem para nao ter.
   *
   * Chamar `lancar()` de dentro daquelas transacoes seria o defeito que a
   * revisao da Fase 7 encontrou em Vendas: abrir uma segunda transacao pega
   * outra conexao do pool enquanto a primeira ainda esta na mao, e sob carga a
   * API trava inteira. Aqui a transacao e passada, e nao aberta de novo.
   */
  async lancarNaTransacao(tx: Executor, ator: Ator, entrada: EntradaDeLancamento): Promise<string> {
    this.conferir(entrada);
    const escopo = new ScopedDb(tx, { companyId: ator.companyId, userId: ator.userId });
    await this.exigirFilial(tx, ator, entrada.branchId);
    await this.exigirContasLancaveis(
      tx,
      ator,
      entrada.lines.map((l) => l.accountId),
    );

    const numero = await allocateNumber(tx, {
      companyId: ator.companyId,
      branchId: entrada.branchId,
      series: "finance_entry",
      prefix: "LC",
    });

    const novo = uuidv7();
    await escopo.insertInto(entries, {
      id: novo,
      branchId: entrada.branchId,
      number: numero.formatted,
      entryDate: entrada.entryDate,
      memo: entrada.memo ?? null,
      origin: entrada.origin ?? "manual",
      referenceId: entrada.referenceId ?? null,
      createdBy: ator.userId,
    });

    for (const linha of entrada.lines) {
      await escopo.insertInto(entryLines, {
        id: uuidv7(),
        entryId: novo,
        accountId: linha.accountId,
        costCenterId: linha.costCenterId ?? null,
        partnerId: linha.partnerId ?? null,
        side: linha.side,
        amount: linha.amount,
        memo: linha.memo ?? null,
      });
    }

    await recordAudit(tx, {
      companyId: ator.companyId,
      userId: ator.userId,
      action: "finance.entry.post",
      entityType: "finance_entry",
      entityId: novo,
      after: { numero: numero.formatted, linhas: entrada.lines.length },
      ...(ator.ipAddress ? { ipAddress: ator.ipAddress } : {}),
    });

    return novo;
  }

  /**
   * Que documento e dono deste lancamento, se algum?
   *
   * `null` quando o lancamento e avulso - o unico que a rota de estorno pode
   * desfazer sozinha.
   */
  private async donoDoLancamento(
    tx: Executor,
    ator: Ator,
    entryId: string,
  ): Promise<string | null> {
    const { rows } = await tx.execute<{ dono: string }>(sql`
      SELECT 'ao título ' || d.number AS dono
        FROM finance_documents d
       WHERE d.company_id = ${ator.companyId} AND d.entry_id = ${entryId}
      UNION ALL
      SELECT 'a uma baixa do título ' || d.number AS dono
        FROM finance_settlements s
        JOIN finance_documents d ON d.id = s.document_id AND d.company_id = s.company_id
       WHERE s.company_id = ${ator.companyId} AND s.entry_id = ${entryId}
       LIMIT 1
    `);
    return rows[0]?.dono ?? null;
  }

  /**
   * As pernas de um lancamento ja gravado, para quem precisa espelha-las.
   *
   * O estorno de uma baixa desfaz o que FOI feito, e nao o que seria feito
   * hoje: a conta de desconto pode ter mudado desde entao, e remontar as pernas
   * a partir da configuracao atual produziria um estorno que nao cancela o
   * lancamento original - e o balancete guardaria a diferenca para sempre.
   */
  async pernasDe(
    tx: Executor,
    ator: Ator,
    entryId: string,
  ): Promise<
    readonly { accountId: string; side: "debit" | "credit"; amount: string; memo: string }[]
  > {
    const linhas = await tx
      .select({
        accountId: entryLines.accountId,
        side: entryLines.side,
        amount: entryLines.amount,
        memo: entryLines.memo,
      })
      .from(entryLines)
      .where(and(eq(entryLines.companyId, ator.companyId), eq(entryLines.entryId, entryId)));
    return linhas.map((l) => ({
      accountId: l.accountId,
      side: l.side as "debit" | "credit",
      amount: l.amount,
      memo: l.memo ?? "",
    }));
  }

  /** As conferencias amigaveis, antes de o banco dar a palavra final. */
  private conferir(entrada: EntradaDeLancamento): void {
    if (entrada.lines.length === 0) {
      throw new BadRequestException("Um lançamento sem linhas não registra fato nenhum.");
    }
    if (!temAsDuasPernas(entrada.lines)) {
      throw new BadRequestException("Um lançamento precisa de pelo menos um débito e um crédito.");
    }
    // O banco tambem confere, e a garantia e dele. Esta conferencia existe para
    // a pessoa ler "faltam R$ 0,01" com o formulario aberto, em vez de um erro
    // de constraint no COMMIT.
    const desequilibrio = conferirFechamento(entrada.lines);
    if (desequilibrio) {
      throw new BadRequestException(
        `O lançamento não fecha: débitos ${desequilibrio.debitos}, créditos ${desequilibrio.creditos} — diferença de ${desequilibrio.diferenca}.`,
      );
    }
  }

  /**
   * Estorna: lanca o INVERSO, e nao apaga o original.
   *
   * Cada linha vira a mesma linha do lado oposto. O razao e append-only, e quem
   * audita precisa ver o erro E a correcao - apagar esconderia metade da
   * historia. O indice parcial em `reverses_id` garante um estorno so: dois
   * cliques no botao deixariam o razao devendo o valor.
   */
  async estornar(ator: Ator, id: string, motivo: string): Promise<LancamentoDetalhe> {
    const novo = await withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const escopo = new ScopedDb(tx, { companyId: ator.companyId, userId: ator.userId });
        const original = await this.exigirLancamento(tx, ator, id);
        if (original.reversesId) {
          throw new BadRequestException("Este lançamento já é um estorno. Estorne o original.");
        }

        // Lancamento que PERTENCE a um documento nao se estorna por aqui.
        //
        // A rota de estorno avulso aceitava o lancamento de emissao ou de baixa
        // de um titulo: o razao revertia, e `finance_documents` continuava
        // igual. O contas a receber e o balancete passavam a falar numeros
        // diferentes do MESMO dinheiro - exatamente o que esta fase existe para
        // impedir - e o `doctor` nao via, porque ele compara a coluna com as
        // baixas, e as duas seguiam coerentes entre si.
        //
        // A pergunta e sobre o FATO, e nao sobre o rotulo: existe documento
        // apontando para este lancamento? Conferir `origin` seria mais barato e
        // erraria - a emissao manual de um titulo nasce com origem "manual", e
        // passaria pela conferencia.
        const dono = await this.donoDoLancamento(tx, ator, id);
        if (dono) {
          throw new BadRequestException(
            `Este lançamento pertence a ${dono}. Desfaça pelo documento: cancele o título, ou estorne a baixa.`,
          );
        }

        const linhas = await tx
          .select()
          .from(entryLines)
          .where(and(eq(entryLines.companyId, ator.companyId), eq(entryLines.entryId, id)));

        const numero = await allocateNumber(tx, {
          companyId: ator.companyId,
          branchId: original.branchId,
          series: "finance_entry",
          prefix: "LC",
        });

        const estorno = uuidv7();
        await escopo.insertInto(entries, {
          id: estorno,
          branchId: original.branchId,
          number: numero.formatted,
          // A data do estorno e HOJE, e nao a do original: desfazer em agosto
          // um lancamento de marco nao pode reabrir o balancete de marco.
          entryDate: dataLocal(),
          memo: `Estorno de ${original.number}: ${motivo}`,
          origin: original.origin,
          referenceId: original.referenceId,
          reversesId: original.id,
          createdBy: ator.userId,
        });

        for (const linha of linhas) {
          await escopo.insertInto(entryLines, {
            id: uuidv7(),
            entryId: estorno,
            accountId: linha.accountId,
            costCenterId: linha.costCenterId,
            partnerId: linha.partnerId,
            side: ladoOposto(linha.side as "debit" | "credit"),
            amount: linha.amount,
            memo: linha.memo,
          });
        }

        await recordAudit(tx, {
          companyId: ator.companyId,
          userId: ator.userId,
          action: "finance.entry.reverse",
          entityType: "finance_entry",
          entityId: estorno,
          before: { numero: original.number },
          after: { numero: numero.formatted, motivo },
          ...(ator.ipAddress ? { ipAddress: ator.ipAddress } : {}),
        });

        return estorno;
      },
      ator.userId,
    );

    return this.detalhe(ator, novo);
  }

  async detalhe(ator: Ator, id: string): Promise<LancamentoDetalhe> {
    return withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const lancamento = await this.exigirLancamento(tx, ator, id);
        const linhas = await tx
          .select({
            id: entryLines.id,
            accountId: entryLines.accountId,
            accountCode: accounts.code,
            accountName: accounts.name,
            costCenterId: entryLines.costCenterId,
            partnerId: entryLines.partnerId,
            side: entryLines.side,
            amount: entryLines.amount,
            memo: entryLines.memo,
          })
          .from(entryLines)
          .innerJoin(accounts, eq(accounts.id, entryLines.accountId))
          .where(and(eq(entryLines.companyId, ator.companyId), eq(entryLines.entryId, id)))
          .orderBy(desc(entryLines.side), asc(accounts.code));

        const somar = (lado: string) =>
          linhas
            .filter((l) => l.side === lado)
            .reduce((total, l) => total + paraInteiro(l.amount), 0n);

        return {
          id: lancamento.id,
          number: lancamento.number,
          branchId: lancamento.branchId,
          entryDate: lancamento.entryDate,
          memo: lancamento.memo,
          origin: lancamento.origin,
          referenceId: lancamento.referenceId,
          reversesId: lancamento.reversesId,
          createdAt: lancamento.createdAt,
          lines: linhas,
          totalDebito: paraTexto(somar("debit")),
          totalCredito: paraTexto(somar("credit")),
        };
      },
      ator.userId,
    );
  }

  async listar(
    ator: Ator,
    filtro: { de?: string; ate?: string; origin?: string; page?: number; pageSize?: number } = {},
  ): Promise<PaginaDeLancamentos> {
    const page = Math.max(1, filtro.page ?? 1);
    const pageSize = Math.min(200, Math.max(1, filtro.pageSize ?? 25));

    return withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const condicoes = [eq(entries.companyId, ator.companyId)];
        if (filtro.de) condicoes.push(gte(entries.entryDate, filtro.de));
        if (filtro.ate) condicoes.push(lte(entries.entryDate, filtro.ate));
        if (filtro.origin) condicoes.push(eq(entries.origin, filtro.origin));
        const onde = and(...condicoes)!;

        const linhas = await tx
          .select({
            id: entries.id,
            number: entries.number,
            entryDate: entries.entryDate,
            memo: entries.memo,
            origin: entries.origin,
            // O "valor" de um lancamento e a soma de UM dos lados - os dois sao
            // iguais por construcao. Somar os dois daria o dobro.
            total: sql<string>`COALESCE((
              SELECT SUM(l.amount) FROM finance_entry_lines l
               WHERE l.entry_id = ${entries.id} AND l.side = 'debit'
            ), 0)`,
          })
          .from(entries)
          .where(onde)
          .orderBy(desc(entries.entryDate), desc(entries.number))
          .limit(pageSize)
          .offset((page - 1) * pageSize);

        const [contagem] = await tx.select({ total: count() }).from(entries).where(onde);
        return { page, pageSize, total: Number(contagem?.total ?? 0), items: linhas };
      },
      ator.userId,
    );
  }

  /**
   * O BALANCETE - o criterio de saida da fase.
   *
   * Soma debitos e creditos por conta, em QUALQUER recorte: periodo, filial,
   * centro de custo, subarvore do plano. A diferenca tem de ser zero em todos
   * eles, e nao apenas no total geral - porque um recorte que nao fecha e
   * exatamente onde o erro esta escondido.
   *
   * O recorte por centro de custo tem uma sutileza: ele so fecha se as duas
   * pernas do lancamento carregarem o mesmo centro. Lancar debito com centro e
   * credito sem produz um recorte que nao fecha - e o balancete deve mostrar
   * isso, e nao escondê-lo.
   */
  async balancete(ator: Ator, recorte: RecorteDoBalancete = {}): Promise<Balancete> {
    return withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const condicoes = [eq(entryLines.companyId, ator.companyId)];
        if (recorte.de) condicoes.push(gte(entries.entryDate, recorte.de));
        if (recorte.ate) condicoes.push(lte(entries.entryDate, recorte.ate));
        if (recorte.branchId) condicoes.push(eq(entries.branchId, recorte.branchId));
        if (recorte.costCenterId) condicoes.push(eq(entryLines.costCenterId, recorte.costCenterId));
        if (recorte.caminho) {
          condicoes.push(sql`${accounts.path} LIKE ${`${recorte.caminho}%`}`);
        }

        const linhas = await tx
          .select({
            accountId: accounts.id,
            code: accounts.code,
            name: accounts.name,
            kind: accounts.kind,
            normalSide: accounts.normalSide,
            debitos: sql<string>`COALESCE(SUM(${entryLines.amount}) FILTER (WHERE ${entryLines.side} = 'debit'), 0)`,
            creditos: sql<string>`COALESCE(SUM(${entryLines.amount}) FILTER (WHERE ${entryLines.side} = 'credit'), 0)`,
          })
          .from(entryLines)
          .innerJoin(entries, eq(entries.id, entryLines.entryId))
          .innerJoin(accounts, eq(accounts.id, entryLines.accountId))
          .where(and(...condicoes))
          .groupBy(accounts.id, accounts.code, accounts.name, accounts.kind, accounts.normalSide)
          .orderBy(asc(accounts.code));

        let totalDebito = 0n;
        let totalCredito = 0n;
        const resultado = linhas.map((l) => {
          const debitos = paraInteiro(l.debitos);
          const creditos = paraInteiro(l.creditos);
          totalDebito += debitos;
          totalCredito += creditos;
          // O saldo e positivo quando esta do lado NORMAL da conta: caixa com
          // saldo devedor tem dinheiro, e nao divida.
          const saldo = l.normalSide === "debit" ? debitos - creditos : creditos - debitos;
          return {
            accountId: l.accountId,
            code: l.code,
            name: l.name,
            kind: l.kind as NaturezaDaConta,
            normalSide: l.normalSide,
            debitos: paraTexto(debitos),
            creditos: paraTexto(creditos),
            saldo: paraTexto(saldo),
          };
        });

        return {
          linhas: resultado,
          totalDebito: paraTexto(totalDebito),
          totalCredito: paraTexto(totalCredito),
          diferenca: paraTexto(totalDebito - totalCredito),
        };
      },
      ator.userId,
    );
  }

  private async exigirLancamento(
    tx: Executor,
    ator: Ator,
    id: string,
  ): Promise<typeof entries.$inferSelect> {
    const [linha] = await tx
      .select()
      .from(entries)
      .where(and(eq(entries.companyId, ator.companyId), eq(entries.id, id)))
      .limit(1);
    if (!linha) throw new NotFoundException("Lançamento não encontrado nesta empresa.");
    return linha;
  }

  private async exigirFilial(tx: Executor, ator: Ator, branchId: string): Promise<void> {
    const [linha] = await tx
      .select({ id: branches.id })
      .from(branches)
      .where(and(eq(branches.companyId, ator.companyId), eq(branches.id, branchId)))
      .limit(1);
    if (!linha) throw new NotFoundException("Filial não encontrada nesta empresa.");
  }

  /**
   * As contas existem, estao ativas, e sao ANALITICAS.
   *
   * Lancar numa conta sintetica e o erro que faz o balancete somar em dobro: o
   * valor aparece na conta e de novo no grupo que a soma.
   */
  private async exigirContasLancaveis(
    tx: Executor,
    ator: Ator,
    accountIds: readonly string[],
  ): Promise<void> {
    const unicos = [...new Set(accountIds)];
    const encontradas = await tx
      .select({ id: accounts.id, code: accounts.code, isPostable: accounts.isPostable })
      .from(accounts)
      .where(
        and(
          eq(accounts.companyId, ator.companyId),
          inArray(accounts.id, unicos),
          eq(accounts.isActive, true),
          isNull(accounts.deletedAt),
        ),
      );

    if (encontradas.length !== unicos.length) {
      throw new NotFoundException("Conta não encontrada, ou inativa, nesta empresa.");
    }
    const sintetica = encontradas.find((c) => !c.isPostable);
    if (sintetica) {
      throw new BadRequestException(
        `A conta ${sintetica.code} é sintética: ela apenas soma as filhas. Lance numa conta analítica.`,
      );
    }
  }
}
