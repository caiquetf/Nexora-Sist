import { Inject, Injectable } from "@nestjs/common";
import { DATABASE } from "@nexora/api-kit";
import { withTenantTransaction, type Database } from "@nexora/core";
import { sql } from "drizzle-orm";
import { paraInteiro, paraTexto } from "../domain/lancamento.js";
import type { Ator } from "./lancamentos.service.js";
import { ORIGENS_DE_TITULO, type OrigensDeTitulo } from "./ports.js";

export interface LinhaDoCaixa {
  /** `YYYY-MM-DD`, ou `YYYY-MM` quando agrupado por mes. */
  readonly periodo: string;
  readonly entradas: string;
  readonly saidas: string;
  readonly saldo: string;
}

export interface FluxoDeCaixa {
  /** O que JA aconteceu: baixas registradas. */
  readonly realizado: readonly LinhaDoCaixa[];
  /** O que ESTA por acontecer: titulos em aberto, por vencimento. */
  readonly previsto: readonly LinhaDoCaixa[];
  readonly totalRealizado: string;
  readonly totalPrevisto: string;
}

export interface AchadoDoDoctor {
  readonly tipo: string;
  readonly gravidade: "erro" | "aviso";
  readonly entidade: string;
  readonly id: string;
  readonly descricao: string;
  readonly conserto: string;
}

export interface RelatorioDoDoctor {
  readonly achados: readonly AchadoDoDoctor[];
  readonly conferido: readonly string[];
}

/**
 * Fluxo de caixa e o `doctor` financeiro.
 *
 * O `doctor` confere invariantes que o BANCO ja garante, e isso nao e
 * redundancia inutil: gatilho desabilitado numa restauracao, migracao de dados
 * de sistema antigo, e `psql` na mao sao caminhos reais por onde um banco chega
 * a producao com dado que as regras de hoje nao deixariam entrar. Um relatorio
 * que sempre da zero e a resposta certa - e o dia em que nao der, ele diz ONDE.
 */
@Injectable()
export class RelatoriosService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(ORIGENS_DE_TITULO) private readonly origens: OrigensDeTitulo,
  ) {}

  /**
   * Fluxo de caixa: realizado e previsto.
   *
   * Realizado sai das BAIXAS, e nao do razao: o razao tem lancamentos que nao
   * sao caixa - depreciacao, provisao -, e some-los daria um "caixa" que nao
   * corresponde a extrato nenhum.
   *
   * Previsto sai dos titulos EM ABERTO por vencimento. Os dois somam entradas e
   * saidas separadamente, porque "saldo do mes" esconde um mes em que entraram
   * cem mil e sairam cem mil.
   */
  async fluxoDeCaixa(
    ator: Ator,
    filtro: { de?: string; ate?: string; porMes?: boolean } = {},
  ): Promise<FluxoDeCaixa> {
    const de = filtro.de ?? "1900-01-01";
    const ate = filtro.ate ?? "9999-12-31";
    const formato = filtro.porMes ? "YYYY-MM" : "YYYY-MM-DD";

    return withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        // Entrada e saida vem da ESPECIE do titulo: receber entra, pagar sai. O
        // estorno inverte, e por isso o sinal acompanha o `kind` da baixa.
        const realizado = await tx.execute<{
          periodo: string;
          entradas: string;
          saidas: string;
        }>(sql`
          SELECT to_char(s.settlement_date, ${formato}) AS periodo,
                 COALESCE(SUM(
                   CASE WHEN d.kind = 'receivable'
                        THEN (CASE WHEN s.kind = 'settlement' THEN 1 ELSE -1 END)
                             * (s.amount - s.discount + s.interest)
                        ELSE 0 END
                 ), 0)::numeric(18,6)::text AS entradas,
                 COALESCE(SUM(
                   CASE WHEN d.kind = 'payable'
                        THEN (CASE WHEN s.kind = 'settlement' THEN 1 ELSE -1 END)
                             * (s.amount - s.discount + s.interest)
                        ELSE 0 END
                 ), 0)::numeric(18,6)::text AS saidas
            FROM finance_settlements s
            JOIN finance_documents d ON d.id = s.document_id AND d.company_id = s.company_id
           WHERE s.company_id = ${ator.companyId}
             AND s.settlement_date BETWEEN ${de} AND ${ate}
           GROUP BY 1 ORDER BY 1
        `);

        const previsto = await tx.execute<{
          periodo: string;
          entradas: string;
          saidas: string;
        }>(sql`
          SELECT to_char(d.due_date, ${formato}) AS periodo,
                 COALESCE(SUM(CASE WHEN d.kind = 'receivable'
                                   THEN d.amount - d.settled_amount ELSE 0 END
                 ), 0)::numeric(18,6)::text AS entradas,
                 COALESCE(SUM(CASE WHEN d.kind = 'payable'
                                   THEN d.amount - d.settled_amount ELSE 0 END
                 ), 0)::numeric(18,6)::text AS saidas
            FROM finance_documents d
           WHERE d.company_id = ${ator.companyId}
             AND d.status IN ('open', 'partial')
             AND d.due_date BETWEEN ${de} AND ${ate}
           GROUP BY 1 ORDER BY 1
        `);

        const comSaldo = (
          linhas: readonly { periodo: string; entradas: string; saidas: string }[],
        ) =>
          linhas.map((l) => ({
            ...l,
            saldo: paraTexto(paraInteiro(l.entradas) - paraInteiro(l.saidas)),
          }));

        const somar = (linhas: readonly { entradas: string; saidas: string }[]) =>
          paraTexto(
            linhas.reduce(
              (total, l) => total + paraInteiro(l.entradas) - paraInteiro(l.saidas),
              0n,
            ),
          );

        return {
          realizado: comSaldo(realizado.rows),
          previsto: comSaldo(previsto.rows),
          totalRealizado: somar(realizado.rows),
          totalPrevisto: somar(previsto.rows),
        };
      },
      ator.userId,
    );
  }

  /**
   * O `doctor`: procura o que nao deveria existir.
   *
   * Cada consulta corresponde a uma invariante que o banco garante hoje. Todas
   * devem devolver zero linhas numa instalacao saudavel, e a lista do que foi
   * CONFERIDO vai na resposta - um relatorio vazio sem dizer o que olhou nao
   * distingue "esta tudo certo" de "nao olhei nada".
   */
  async doctor(ator: Ator): Promise<RelatorioDoDoctor> {
    const parcial = await withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const achados: AchadoDoDoctor[] = [];

        // 1. Lancamento que nao fecha. A constraint diferida impede - a menos
        //    que alguem a tenha desabilitado, ou que o dado tenha vindo de fora.
        const desbalanceados = await tx.execute<{
          id: string;
          number: string;
          diferenca: string;
        }>(sql`
          SELECT e.id, e.number,
                 COALESCE(SUM(CASE WHEN l.side = 'debit' THEN l.amount ELSE -l.amount END), 0)
                   ::numeric(18,6)::text AS diferenca
            FROM finance_entries e
            LEFT JOIN finance_entry_lines l
                   ON l.entry_id = e.id AND l.company_id = e.company_id
           WHERE e.company_id = ${ator.companyId}
           GROUP BY e.id, e.number
          HAVING COALESCE(SUM(CASE WHEN l.side = 'debit' THEN l.amount ELSE -l.amount END), 0) <> 0
        `);
        for (const linha of desbalanceados.rows) {
          achados.push({
            tipo: "lancamento_desbalanceado",
            gravidade: "erro",
            entidade: "finance_entry",
            id: linha.id,
            descricao: `O lançamento ${linha.number} tem diferença de ${linha.diferenca} entre débitos e créditos.`,
            conserto:
              "Lance o ajuste que zera a diferença. O razão é append-only: não altere o lançamento.",
          });
        }

        // 2. Lancamento sem linha nenhuma: "fecha" em zero e nao significa nada.
        const vazios = await tx.execute<{ id: string; number: string }>(sql`
          SELECT e.id, e.number FROM finance_entries e
           WHERE e.company_id = ${ator.companyId}
             AND NOT EXISTS (
               SELECT 1 FROM finance_entry_lines l
                WHERE l.entry_id = e.id AND l.company_id = e.company_id
             )
        `);
        for (const linha of vazios.rows) {
          achados.push({
            tipo: "lancamento_sem_linhas",
            gravidade: "erro",
            entidade: "finance_entry",
            id: linha.id,
            descricao: `O lançamento ${linha.number} não tem linhas: ele soma zero e não registra fato nenhum.`,
            conserto: "Estorne-o e lance de novo com as linhas corretas.",
          });
        }

        // 3. A coluna do titulo discordando da soma das baixas. O gatilho a
        //    mantem; se divergiu, alguem escreveu por fora.
        const baixaDivergente = await tx.execute<{
          id: string;
          number: string;
          coluna: string;
          somado: string;
        }>(sql`
          SELECT d.id, d.number,
                 d.settled_amount::text AS coluna,
                 COALESCE((
                   SELECT SUM(CASE WHEN s.kind = 'settlement' THEN s.amount ELSE -s.amount END)
                     FROM finance_settlements s
                    WHERE s.document_id = d.id AND s.company_id = d.company_id
                 ), 0)::numeric(18,6)::text AS somado
            FROM finance_documents d
           WHERE d.company_id = ${ator.companyId}
             AND d.settled_amount <> COALESCE((
                   SELECT SUM(CASE WHEN s.kind = 'settlement' THEN s.amount ELSE -s.amount END)
                     FROM finance_settlements s
                    WHERE s.document_id = d.id AND s.company_id = d.company_id
                 ), 0)
        `);
        for (const linha of baixaDivergente.rows) {
          achados.push({
            tipo: "baixa_divergente",
            gravidade: "erro",
            entidade: "finance_document",
            id: linha.id,
            descricao: `O título ${linha.number} diz ${linha.coluna} baixado, mas as baixas somam ${linha.somado}.`,
            conserto:
              "A coluna é mantida por gatilho: a divergência veio de fora do sistema. Confira a origem do dado importado.",
          });
        }

        // 4. Os ids de origem que JA tem titulo, POR ORIGEM. Quem sabe quais
        //    documentos deveriam ter e o modulo dono deles, e a comparacao
        //    acontece fora desta transacao - porta nao se chama de dentro de
        //    transacao.
        //
        //    Por origem, e nao so `'sale'`: enquanto o filtro era fixo em
        //    vendas, um recebimento de compra sem titulo a pagar era invisivel
        //    para este relatorio - e tres comentarios no modulo de Compras
        //    prometiam que ele apareceria aqui. A revisao da Fase 9 encontrou a
        //    promessa e o codigo discordando.
        const origens = this.origens.origens();
        const comTitulo =
          origens.length === 0
            ? { rows: [] as { origin: string; reference_id: string }[] }
            : await tx.execute<{ origin: string; reference_id: string }>(sql`
                SELECT DISTINCT d.origin, d.reference_id
                  FROM finance_documents d
                 WHERE d.company_id = ${ator.companyId}
                   AND d.origin IN (${sql.join(
                     origens.map((o) => sql`${o.origem}`),
                     sql`, `,
                   )})
                   AND d.reference_id IS NOT NULL
                   -- Cancelado nao conta como "tem titulo": o documento continua
                   -- sem cobranca, e e disso que o relatorio precisa avisar.
                   AND d.status <> 'cancelled'
              `);

        const idsPorOrigem = new Map<string, string[]>();
        for (const linha of comTitulo.rows) {
          const lista = idsPorOrigem.get(linha.origin) ?? [];
          lista.push(linha.reference_id);
          idsPorOrigem.set(linha.origin, lista);
        }

        return {
          achados,
          idsPorOrigem,
          conferido: [
            "lançamentos que não fecham",
            "lançamentos sem linhas",
            "títulos cuja coluna de baixado discorda das baixas",
            ...origens.map((o) => `${o.rotulo.toLowerCase()} sem título`),
          ],
        };
      },
      ator.userId,
    );

    // A pergunta ao modulo de origem acontece DEPOIS da transacao: a porta abre
    // a transacao dela, e chama-la de dentro desta pegaria uma segunda conexao
    // do pool com a primeira ainda na mao.
    const achados = [...parcial.achados];
    for (const origem of this.origens.origens()) {
      const semTitulo = await this.origens.concluidosSemTitulo(
        ator.companyId,
        origem.origem,
        parcial.idsPorOrigem.get(origem.origem) ?? [],
      );
      for (const doc of semTitulo) {
        achados.push({
          tipo: origem.tipo,
          gravidade: "aviso" as const,
          entidade: origem.entidade,
          id: doc.id,
          descricao: `${origem.rotulo} ${doc.numero}, de ${doc.total}, não gerou título.`,
          conserto: origem.conserto,
        });
      }
    }

    return { achados, conferido: parcial.conferido };
  }
}
