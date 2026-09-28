import { BadRequestException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import { DATABASE } from "@nexora/api-kit";
import {
  ScopedDb,
  recordAudit,
  withTenantTransaction,
  type Database,
  type Executor,
} from "@nexora/core";
import { and, asc, eq, gte, isNull, lte, sql } from "drizzle-orm";
import { uuidv7 } from "uuidv7";
import { lerCsv, lerOfx, type ErroDeLeitura, type MapeamentoDeCsv } from "../domain/extrato.js";
import { paraInteiro } from "../domain/lancamento.js";
import { bankAccounts, statementLines } from "../schema/finance.js";
import type { Ator } from "./lancamentos.service.js";

export interface ResultadoDaImportacao {
  readonly lidas: number;
  readonly importadas: number;
  /** Ja existiam: a reimportacao do mesmo arquivo nao duplica. */
  readonly repetidas: number;
  readonly casadasAutomaticamente: number;
  readonly erros: readonly ErroDeLeitura[];
}

export interface LinhaPendente {
  readonly id: string;
  readonly externalId: string;
  readonly postedAt: string;
  readonly amount: string;
  readonly description: string;
  /** Baixas que batem em data e valor, para a tela oferecer sem adivinhar. */
  readonly candidatas: readonly {
    settlementId: string;
    documentNumber: string;
    settlementDate: string;
    amount: string;
  }[];
}

export interface BaixaSemExtrato {
  readonly settlementId: string;
  readonly documentNumber: string;
  readonly settlementDate: string;
  readonly amount: string;
}

export interface RelatorioDaConciliacao {
  readonly doBancoSemLancamento: readonly LinhaPendente[];
  readonly lancadoSemExtrato: readonly BaixaSemExtrato[];
  readonly conciliadas: number;
}

/**
 * Conciliacao bancaria.
 *
 * O casamento automatico e DELIBERADAMENTE conservador: so casa quando existe
 * exatamente UMA baixa com o mesmo valor dentro da janela de dias. Duas
 * candidatas ficam pendentes para alguem escolher.
 *
 * A alternativa - casar com a "mais provavel" - erra silenciosamente, e o erro
 * so aparece meses depois num saldo que nao bate, sem rastro de qual decisao
 * automatica o causou. Numa conciliacao bancaria, deixar pendente e barato;
 * casar errado custa a confianca no numero inteiro.
 */
@Injectable()
export class ConciliacaoService {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  /**
   * Dias de folga entre a data do banco e a da baixa.
   *
   * Interpolada no SQL como literal, e nao como parametro ligado: em
   * `data - $1` o PostgreSQL infere `$1` como `date` (porque `date - date`
   * existe), e a consulta morre com "cannot be coerced". E constante do codigo,
   * nunca dado de requisicao, entao interpolar aqui nao abre nada.
   */
  private static readonly JANELA_DE_DIAS = 3;

  async importar(
    ator: Ator,
    bankAccountId: string,
    arquivo: {
      formato: "ofx" | "csv";
      conteudo: string;
      mapeamento?: MapeamentoDeCsv;
      separador?: string;
    },
  ): Promise<ResultadoDaImportacao> {
    if (arquivo.formato === "csv" && !arquivo.mapeamento) {
      throw new BadRequestException("Aponte quais colunas do CSV são a data e o valor.");
    }

    const lido =
      arquivo.formato === "ofx"
        ? lerOfx(arquivo.conteudo)
        : lerCsv(arquivo.conteudo, arquivo.mapeamento!, arquivo.separador ?? ";");

    return withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        await this.exigirConta(tx, ator, bankAccountId);

        let importadas = 0;
        let repetidas = 0;
        for (const linha of lido.linhas) {
          // `ON CONFLICT DO NOTHING` sobre a unicidade de (empresa, conta,
          // identificador externo): a idempotencia mora no BANCO, e nao numa
          // consulta previa - duas importacoes simultaneas do mesmo arquivo
          // passariam as duas por uma verificacao feita antes.
          const gravada = await tx.execute<{ id: string }>(sql`
            INSERT INTO finance_statement_lines
              (id, company_id, bank_account_id, external_id, posted_at, amount, description, imported_by)
            VALUES (${uuidv7()}, ${ator.companyId}, ${bankAccountId}, ${linha.identificador},
                    ${linha.data}, ${linha.valor}, ${linha.descricao}, ${ator.userId})
            ON CONFLICT (company_id, bank_account_id, external_id) DO NOTHING
            RETURNING id
          `);
          if (gravada.rows.length > 0) importadas++;
          else repetidas++;
        }

        const casadas = await this.casarAutomaticamente(tx, ator, bankAccountId);

        await recordAudit(tx, {
          companyId: ator.companyId,
          userId: ator.userId,
          action: "finance.statement.import",
          entityType: "finance_bank_account",
          entityId: bankAccountId,
          after: {
            lidas: lido.linhas.length,
            importadas,
            repetidas,
            casadas,
            erros: lido.erros.length,
          },
          ...(ator.ipAddress ? { ipAddress: ator.ipAddress } : {}),
        });

        return {
          lidas: lido.linhas.length,
          importadas,
          repetidas,
          casadasAutomaticamente: casadas,
          erros: lido.erros,
        };
      },
      ator.userId,
    );
  }

  /**
   * Casa o que e inequivoco, e deixa o resto pendente.
   *
   * "Inequivoco" tem definicao estreita: exatamente UMA baixa nao conciliada,
   * do mesmo valor absoluto, dentro da janela de dias. Duas candidatas nao
   * casam - a tela oferece as duas e alguem decide.
   */
  private async casarAutomaticamente(
    tx: Executor,
    ator: Ator,
    bankAccountId: string,
  ): Promise<number> {
    const casadas = await tx.execute<{ id: string }>(sql`
      WITH candidatas AS (
        SELECT sl.id AS linha_id,
               (SELECT s.id
                  FROM finance_settlements s
                  JOIN finance_documents d
                    ON d.id = s.document_id AND d.company_id = s.company_id
                 WHERE s.company_id = sl.company_id
                   AND s.bank_account_id = sl.bank_account_id
                   AND s.kind = 'settlement'
                   -- O SINAL importa: entrada do banco casa com titulo A
                   -- RECEBER, saida com titulo A PAGAR. Comparando so o valor
                   -- absoluto, uma tarifa de -500 conciliava com um recebimento
                   -- de +500 - e a conciliacao dizia que estava tudo certo
                   -- justamente onde havia duas pendencias.
                   AND (CASE WHEN d.kind = 'receivable' THEN 1 ELSE -1 END)
                       * (s.amount - s.discount + s.interest) = sl.amount
                   AND s.settlement_date
                       BETWEEN sl.posted_at - ${sql.raw(String(ConciliacaoService.JANELA_DE_DIAS))}
                           AND sl.posted_at + ${sql.raw(String(ConciliacaoService.JANELA_DE_DIAS))}
                   AND NOT EXISTS (
                     SELECT 1 FROM finance_statement_lines outra
                      WHERE outra.company_id = s.company_id AND outra.settlement_id = s.id
                   )
                 LIMIT 1) AS baixa_id,
               (SELECT COUNT(*)
                  FROM finance_settlements s
                  JOIN finance_documents d
                    ON d.id = s.document_id AND d.company_id = s.company_id
                 WHERE s.company_id = sl.company_id
                   AND s.bank_account_id = sl.bank_account_id
                   AND s.kind = 'settlement'
                   -- O SINAL importa: entrada do banco casa com titulo A
                   -- RECEBER, saida com titulo A PAGAR. Comparando so o valor
                   -- absoluto, uma tarifa de -500 conciliava com um recebimento
                   -- de +500 - e a conciliacao dizia que estava tudo certo
                   -- justamente onde havia duas pendencias.
                   AND (CASE WHEN d.kind = 'receivable' THEN 1 ELSE -1 END)
                       * (s.amount - s.discount + s.interest) = sl.amount
                   AND s.settlement_date
                       BETWEEN sl.posted_at - ${sql.raw(String(ConciliacaoService.JANELA_DE_DIAS))}
                           AND sl.posted_at + ${sql.raw(String(ConciliacaoService.JANELA_DE_DIAS))}
                   AND NOT EXISTS (
                     SELECT 1 FROM finance_statement_lines outra
                      WHERE outra.company_id = s.company_id AND outra.settlement_id = s.id
                   )) AS quantas
          FROM finance_statement_lines sl
         WHERE sl.company_id = ${ator.companyId}
           AND sl.bank_account_id = ${bankAccountId}
           AND sl.settlement_id IS NULL
      )
      UPDATE finance_statement_lines sl
         SET settlement_id = c.baixa_id,
             matched_at = now(),
             matched_by = ${ator.userId}
        FROM candidatas c
       WHERE sl.id = c.linha_id
         AND sl.company_id = ${ator.companyId}
         -- UMA candidata, e nao "a mais provavel": casar errado numa
         -- conciliacao custa a confianca no numero inteiro.
         AND c.quantas = 1
         AND c.baixa_id IS NOT NULL
         -- E UMA LINHA PARA A BAIXA, o sentido que faltava.
         --
         -- quantas = 1 garante uma baixa por linha do extrato, mas nao o
         -- inverso: o NOT EXISTS das subconsultas roda contra o retrato do
         -- inicio da instrucao, e duas linhas do MESMO extrato - duas entradas
         -- de 100,00 na mesma janela, com uma baixa de 100,00 no sistema -
         -- recebiam as duas a mesma baixa. O indice
         -- uq_finance_statement_baixa_unica recusava, e como isto roda
         -- dentro da transacao de importar, a recusa desfazia a importacao
         -- INTEIRA: nenhuma linha entrava, e reimportar o mesmo arquivo dava o
         -- mesmo erro. A conta ficava sem como ser conciliada.
         --
         -- Duas linhas disputando uma baixa e ambiguo do mesmo jeito que duas
         -- baixas para uma linha: nenhuma casa sozinha, as duas ficam
         -- pendentes, e a tela oferece para alguem decidir.
         AND (
           SELECT COUNT(*) FROM candidatas c2
            WHERE c2.baixa_id = c.baixa_id AND c2.quantas = 1
         ) = 1
      RETURNING sl.id
    `);
    return casadas.rows.length;
  }

  /** Casamento manual, quando havia mais de uma candidata. */
  async casar(ator: Ator, statementLineId: string, settlementId: string): Promise<void> {
    await withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const escopo = new ScopedDb(tx, { companyId: ator.companyId, userId: ator.userId });
        const [linha] = await tx
          .select()
          .from(statementLines)
          .where(
            and(
              eq(statementLines.companyId, ator.companyId),
              eq(statementLines.id, statementLineId),
            ),
          )
          .limit(1);
        if (!linha) throw new NotFoundException("Linha do extrato não encontrada.");
        if (linha.settlementId) {
          throw new BadRequestException("Esta linha do extrato já foi conciliada.");
        }

        // A baixa PRECISA bater com a linha. O casamento manual existe para
        // desempatar entre candidatas, e nao para casar qualquer coisa com
        // qualquer coisa: sem estas conferencias, alguem "concilia" a conta
        // inteira clicando, e o relatorio para de apontar as pendencias que
        // existem de verdade - que e o unico motivo de ele existir.
        //
        // A versao anterior lia o valor da baixa e nunca o usava.
        const conferencia = await tx.execute<{
          bank_account_id: string | null;
          kind: string;
          liquido: string;
        }>(sql`
          SELECT s.bank_account_id, s.kind,
                 ((CASE WHEN d.kind = 'receivable' THEN 1 ELSE -1 END)
                  * (s.amount - s.discount + s.interest))::text AS liquido
            FROM finance_settlements s
            JOIN finance_documents d ON d.id = s.document_id AND d.company_id = s.company_id
           WHERE s.company_id = ${ator.companyId} AND s.id = ${settlementId}
           LIMIT 1
        `);
        const baixa = conferencia.rows[0];
        if (!baixa) throw new NotFoundException("Baixa não encontrada nesta empresa.");
        if (baixa.kind !== "settlement") {
          throw new BadRequestException("Um estorno de baixa não concilia com o extrato.");
        }
        if (baixa.bank_account_id !== linha.bankAccountId) {
          throw new BadRequestException("Esta baixa foi registrada em outra conta bancária.");
        }
        if (paraInteiro(baixa.liquido) !== paraInteiro(linha.amount)) {
          throw new BadRequestException(
            `Os valores não batem: o extrato traz ${linha.amount} e a baixa, ${baixa.liquido}.`,
          );
        }

        await escopo.update(
          statementLines,
          { settlementId, matchedAt: new Date(), matchedBy: ator.userId },
          eq(statementLines.id, statementLineId),
        );
      },
      ator.userId,
    );
  }

  /** Desfaz o casamento: a linha volta a pendente, e nada mais muda. */
  async descasar(ator: Ator, statementLineId: string): Promise<void> {
    await withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const escopo = new ScopedDb(tx, { companyId: ator.companyId, userId: ator.userId });
        await escopo.update(
          statementLines,
          { settlementId: null, matchedAt: null, matchedBy: null },
          eq(statementLines.id, statementLineId),
        );
      },
      ator.userId,
    );
  }

  /**
   * O relatorio, nos DOIS sentidos.
   *
   * Um sistema que so mostra "o que ainda nao conciliei" responde metade da
   * pergunta. A outra metade - o que o banco cobrou e ninguem lancou - e onde
   * mora a tarifa nao combinada e o debito indevido.
   */
  async relatorio(
    ator: Ator,
    bankAccountId: string,
    periodo: { de?: string; ate?: string } = {},
  ): Promise<RelatorioDaConciliacao> {
    const de = periodo.de ?? "1900-01-01";
    const ate = periodo.ate ?? "9999-12-31";

    return withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const pendentes = await tx
          .select()
          .from(statementLines)
          .where(
            and(
              eq(statementLines.companyId, ator.companyId),
              eq(statementLines.bankAccountId, bankAccountId),
              isNull(statementLines.settlementId),
              gte(statementLines.postedAt, de),
              lte(statementLines.postedAt, ate),
            ),
          )
          .orderBy(asc(statementLines.postedAt));

        // As candidatas de cada linha, numa consulta so: uma por linha seriam
        // duzentas idas ao banco numa conciliacao de duzentas pendencias.
        const candidatas = await tx.execute<{
          linha_id: string;
          settlement_id: string;
          document_number: string;
          settlement_date: string;
          amount: string;
        }>(sql`
          SELECT sl.id AS linha_id, s.id AS settlement_id, d.number AS document_number,
                 s.settlement_date::text, (s.amount - s.discount + s.interest)::text AS amount
            FROM finance_statement_lines sl
            JOIN finance_settlements s
              ON s.company_id = sl.company_id
             AND s.bank_account_id = sl.bank_account_id
             AND s.kind = 'settlement'
             AND s.settlement_date BETWEEN sl.posted_at - ${sql.raw(String(ConciliacaoService.JANELA_DE_DIAS))}
                                       AND sl.posted_at + ${sql.raw(String(ConciliacaoService.JANELA_DE_DIAS))}
            -- O documento entra ANTES da comparacao de sinal: referenciar
            -- d.kind na condicao do JOIN anterior nao e SQL valido.
            JOIN finance_documents d
              ON d.id = s.document_id AND d.company_id = s.company_id
             AND (CASE WHEN d.kind = 'receivable' THEN 1 ELSE -1 END)
                 * (s.amount - s.discount + s.interest) = sl.amount
           WHERE sl.company_id = ${ator.companyId}
             AND sl.bank_account_id = ${bankAccountId}
             AND sl.settlement_id IS NULL
             AND NOT EXISTS (
               SELECT 1 FROM finance_statement_lines outra
                WHERE outra.company_id = s.company_id AND outra.settlement_id = s.id
             )
        `);

        const porLinha = new Map<string, LinhaPendente["candidatas"][number][]>();
        for (const c of candidatas.rows) {
          const lista = porLinha.get(c.linha_id) ?? [];
          lista.push({
            settlementId: c.settlement_id,
            documentNumber: c.document_number,
            settlementDate: c.settlement_date,
            amount: c.amount,
          });
          porLinha.set(c.linha_id, lista);
        }

        const semExtrato = await tx.execute<{
          settlement_id: string;
          document_number: string;
          settlement_date: string;
          amount: string;
        }>(sql`
          SELECT s.id AS settlement_id, d.number AS document_number,
                 s.settlement_date::text, (s.amount - s.discount + s.interest)::text AS amount
            FROM finance_settlements s
            JOIN finance_documents d ON d.id = s.document_id AND d.company_id = s.company_id
           WHERE s.company_id = ${ator.companyId}
             AND s.bank_account_id = ${bankAccountId}
             AND s.kind = 'settlement'
             AND s.settlement_date BETWEEN ${de} AND ${ate}
             AND NOT EXISTS (
               SELECT 1 FROM finance_statement_lines sl
                WHERE sl.company_id = s.company_id AND sl.settlement_id = s.id
             )
           ORDER BY s.settlement_date
        `);

        const [conciliadas] = await tx
          .select({ total: sql<number>`COUNT(*)::int` })
          .from(statementLines)
          .where(
            and(
              eq(statementLines.companyId, ator.companyId),
              eq(statementLines.bankAccountId, bankAccountId),
              sql`${statementLines.settlementId} IS NOT NULL`,
              gte(statementLines.postedAt, de),
              lte(statementLines.postedAt, ate),
            ),
          );

        return {
          doBancoSemLancamento: pendentes.map((l) => ({
            id: l.id,
            externalId: l.externalId,
            postedAt: l.postedAt,
            amount: l.amount,
            description: l.description,
            candidatas: porLinha.get(l.id) ?? [],
          })),
          lancadoSemExtrato: semExtrato.rows.map((s) => ({
            settlementId: s.settlement_id,
            documentNumber: s.document_number,
            settlementDate: s.settlement_date,
            amount: s.amount,
          })),
          conciliadas: Number(conciliadas?.total ?? 0),
        };
      },
      ator.userId,
    );
  }

  private async exigirConta(tx: Executor, ator: Ator, bankAccountId: string): Promise<void> {
    const [conta] = await tx
      .select({ id: bankAccounts.id })
      .from(bankAccounts)
      .where(
        and(
          eq(bankAccounts.companyId, ator.companyId),
          eq(bankAccounts.id, bankAccountId),
          isNull(bankAccounts.deletedAt),
        ),
      )
      .limit(1);
    if (!conta) throw new NotFoundException("Conta bancária não encontrada nesta empresa.");
  }
}
