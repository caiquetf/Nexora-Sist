import { boolean, pgTable, text, uniqueIndex, varchar } from "drizzle-orm/pg-core";
import { idRef, instant, primaryId } from "../persistence/columns.js";

/**
 * Identidade da instalacao e a licenca ATIVA (LICENSING.md 3 e 8).
 *
 * Uma linha, sempre. `singleton` existe so para carregar um indice unico que
 * torna a segunda linha impossivel NO BANCO - a alternativa seria confiar em
 * codigo que sempre lembra de conferir antes de inserir, e duas identidades numa
 * instalacao significariam duas licencas validas e um cliente com metade do
 * sistema respondendo por cada uma.
 *
 * Sem `company_id`: a instalacao e anterior a qualquer empresa e vale para todas
 * elas. Por isso tambem fica fora da Row Level Security, como `users` - o escopo
 * de empresa nao se aplica a algo que existe antes da primeira empresa e que a
 * partida precisa ler antes de haver requisicao.
 */
export const installation = pgTable(
  "installation",
  {
    id: primaryId(),
    /** `NXR-XXXX-XXXX-XXXX`. E o que a licenca vincula. */
    code: varchar("code", { length: 20 }).notNull(),
    /**
     * Envelope da licenca ativa, como veio: `<payload>.<assinatura>`.
     *
     * Guardado no BANCO, e nao apenas em arquivo, por tres razoes: acompanha o
     * backup do cliente, sobrevive a um contentor recriado com sistema de
     * arquivos somente leitura, e da uma unica fonte de verdade em execucao.
     * O arquivo em `LICENSE_FILE_PATH` continua sendo um canal de ENTRADA
     * (LICENSING.md 8), adotado na partida quando o banco ainda nao tem licenca.
     */
    licenseEnvelope: text("license_envelope"),
    licenseAppliedAt: instant("license_applied_at"),
    /** Quem aplicou. Nulo quando veio do arquivo na partida, sem pessoa envolvida. */
    licenseAppliedBy: idRef("license_applied_by"),
    createdAt: instant("created_at").notNull().defaultNow(),
    /**
     * Sempre `true`, e o unico valor que a restricao CHECK do
     * 0009_installation.sql aceita. Combinada com o indice unico abaixo, e o que
     * torna a segunda linha impossivel: nao ha valor diferente para inserir.
     */
    singleton: boolean("singleton").notNull().default(true),
  },
  (t) => [uniqueIndex("uq_installation_singleton").on(t.singleton)],
);

/**
 * Historico de licencas aplicadas.
 *
 * Toda aplicacao fica registrada, inclusive a que foi substituida. Numa disputa
 * comercial - ou num chamado de suporte do tipo "isso funcionava semana passada"
 * - a pergunta e sempre qual licenca estava valendo e desde quando, e essa
 * resposta precisa existir sem depender de log rotacionado.
 *
 * Nunca apaga: um registro removido daqui e exatamente a evidencia que faltaria.
 */
export const licenseHistory = pgTable("license_history", {
  id: primaryId(),
  licenseId: varchar("license_id", { length: 64 }).notNull(),
  envelope: text("envelope").notNull(),
  /** `file`, `api` ou `heartbeat`. */
  source: varchar("source", { length: 16 }).notNull(),
  appliedAt: instant("applied_at").notNull().defaultNow(),
  appliedBy: idRef("applied_by"),
});
