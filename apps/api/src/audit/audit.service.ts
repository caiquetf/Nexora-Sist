import { Inject, Injectable } from "@nestjs/common";
import type { AuditPage, AuditRecord, ListAuditQuery } from "@nexora/contracts";
import { auditLog, users, type Database } from "@nexora/core";
import { and, count, desc, eq, gte, like, lte, type SQL } from "drizzle-orm";
import { DATABASE } from "../persistence/database.module";

/**
 * Consulta da trilha de auditoria.
 *
 * `audit_log` fica FORA da Row Level Security, e a razao esta no 0001: ela
 * registra tentativa de login que falhou, que por definicao nao tem empresa
 * resolvida. A consequencia importa muito aqui: **nao ha segunda barreira**, e
 * duas coisas precisam ser garantidas pela aplicacao, sem excecao.
 *
 * 1. Toda consulta filtra por `company_id = <empresa do contexto>`.
 * 2. Linhas com `company_id` NULO nunca aparecem para um inquilino. Sao os
 *    eventos anteriores a resolucao da empresa - login falho, e-mail
 *    desconhecido - e entregar essa lista a uma empresa mostraria a ela
 *    tentativas de acesso as contas de outra.
 *
 * A condicao de igualdade ja exclui o nulo em SQL, mas isso e coincidencia
 * favoravel de semantica de tres valores, e nao uma decisao: o teste afirma o
 * comportamento para que a proxima mudanca de filtro nao o perca.
 */
@Injectable()
export class AuditService {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  async list(companyId: string, query: ListAuditQuery): Promise<AuditPage> {
    const onde = this.filtros(companyId, query);

    const [total] = await this.db.select({ total: count() }).from(auditLog).where(onde);

    const linhas = await this.db
      .select({
        id: auditLog.id,
        occurredAt: auditLog.occurredAt,
        action: auditLog.action,
        entityType: auditLog.entityType,
        entityId: auditLog.entityId,
        outcome: auditLog.outcome,
        userId: auditLog.userId,
        userName: users.name,
        userEmail: users.email,
        ipAddress: auditLog.ipAddress,
        before: auditLog.before,
        after: auditLog.after,
      })
      .from(auditLog)
      // `leftJoin`, e nao `innerJoin`: o ator pode ser o proprio sistema (rotina
      // agendada), e um `innerJoin` esconderia justamente esses eventos.
      .leftJoin(users, eq(users.id, auditLog.userId))
      .where(onde)
      .orderBy(desc(auditLog.occurredAt), desc(auditLog.id))
      .limit(query.pageSize)
      .offset((query.page - 1) * query.pageSize);

    return {
      items: linhas.map((l): AuditRecord => ({
        id: l.id,
        occurredAt: l.occurredAt.toISOString(),
        action: l.action,
        entityType: l.entityType,
        entityId: l.entityId,
        outcome: l.outcome,
        userId: l.userId,
        userName: l.userName,
        userEmail: l.userEmail,
        ipAddress: l.ipAddress,
        before: l.before,
        after: l.after,
      })),
      total: total?.total ?? 0,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  private filtros(companyId: string, query: ListAuditQuery): SQL | undefined {
    const partes: SQL[] = [eq(auditLog.companyId, companyId)];

    // Prefixo: `core.user` traz `core.user.create` e `core.user.update`, que e
    // como alguem investiga "o que andou acontecendo com usuarios".
    if (query.action) partes.push(like(auditLog.action, `${query.action}%`));
    if (query.entityType) partes.push(eq(auditLog.entityType, query.entityType));
    if (query.entityId) partes.push(eq(auditLog.entityId, query.entityId));
    if (query.userId) partes.push(eq(auditLog.userId, query.userId));
    if (query.outcome) partes.push(eq(auditLog.outcome, query.outcome));
    if (query.from) partes.push(gte(auditLog.occurredAt, new Date(query.from)));
    if (query.to) partes.push(lte(auditLog.occurredAt, new Date(query.to)));

    return and(...partes);
  }

  /**
   * A mesma consulta, em CSV.
   *
   * Existe porque exportar precisa funcionar em QUALQUER estado de licenca
   * (LICENSING.md 6.3 regra 2), e uma promessa dessas so vale se houver um
   * caminho real que a cumpra. Sem paginacao: exportacao parcial nao serve a
   * quem precisa entregar a trilha inteira a um auditor.
   */
  async exportCsv(companyId: string, query: ListAuditQuery): Promise<string> {
    const onde = this.filtros(companyId, query);

    const linhas = await this.db
      .select({
        occurredAt: auditLog.occurredAt,
        action: auditLog.action,
        entityType: auditLog.entityType,
        entityId: auditLog.entityId,
        outcome: auditLog.outcome,
        userEmail: users.email,
        ipAddress: auditLog.ipAddress,
        before: auditLog.before,
        after: auditLog.after,
      })
      .from(auditLog)
      .leftJoin(users, eq(users.id, auditLog.userId))
      .where(onde)
      .orderBy(desc(auditLog.occurredAt));

    const cabecalho = [
      "occurred_at",
      "action",
      "entity_type",
      "entity_id",
      "outcome",
      "user_email",
      "ip_address",
      "before",
      "after",
    ];

    return [
      cabecalho.join(","),
      ...linhas.map((l) =>
        [
          l.occurredAt.toISOString(),
          l.action,
          l.entityType ?? "",
          l.entityId ?? "",
          l.outcome,
          l.userEmail ?? "",
          l.ipAddress ?? "",
          l.before === null ? "" : JSON.stringify(l.before),
          l.after === null ? "" : JSON.stringify(l.after),
        ]
          .map(csvField)
          .join(","),
      ),
    ].join("\n");
  }
}

/**
 * Um campo CSV seguro.
 *
 * Aspas duplicadas e envolvidas sempre que houver separador, aspa ou quebra de
 * linha - sem isso, um nome com virgula desloca todas as colunas seguintes da
 * linha, e quem abrir a planilha le dados trocados sem perceber.
 *
 * O prefixo com apostrofo diante de `= + - @` neutraliza a INJECAO DE FORMULA:
 * uma celula iniciada por `=` e executada como formula ao abrir o arquivo no
 * Excel ou no LibreOffice, e o conteudo aqui vem de campos que um usuario
 * preencheu. A trilha de auditoria e exatamente o arquivo que alguem abre com
 * privilegio administrativo.
 */
function csvField(value: string): string {
  const perigoso = /^[=+\-@\t\r]/.test(value);
  const conteudo = perigoso ? `'${value}` : value;
  return /[",\n\r]/.test(conteudo) ? `"${conteudo.replace(/"/g, '""')}"` : conteudo;
}
