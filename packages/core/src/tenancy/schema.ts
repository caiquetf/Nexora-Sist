import type { RegimeTributario, UnidadeDaFederacao } from "@nexora/contracts";
import { boolean, index, pgTable, text, uniqueIndex, varchar } from "drizzle-orm/pg-core";
import { auditColumns, idRef, instant, primaryId, softDelete } from "../persistence/columns.js";

/**
 * Empresa. A raiz de todo dado de negocio.
 *
 * Uma instalacao do NEXORA atende uma ou mais empresas conforme a edicao
 * licenciada. O modelo ja e multiempresa aqui dentro, o que mantem a porta
 * aberta para o SaaS futuro sem custo nenhum agora (ARCHITECTURE.md 5.3).
 */
export const companies = pgTable(
  "companies",
  {
    id: primaryId(),
    legalName: text("legal_name").notNull(),
    tradeName: text("trade_name"),
    /** CNPJ ou CPF, apenas digitos. */
    document: varchar("document", { length: 32 }).notNull(),
    /** Moeda dos livros. Toda conversao cambial aterrissa nela. */
    baseCurrency: varchar("base_currency", { length: 3 }).notNull().default("BRL"),
    /**
     * CRT da NF-e - e o regime decide a TRIBUTACAO inteira, nao um campo do XML.
     *
     * No Simples a mercadoria sai com CSOSN e sem ICMS destacado; fora dele,
     * com CST e ICMS destacado. Errar aqui nao produz numero errado: produz
     * nota que a SEFAZ autoriza e o fisco glosa depois.
     *
     * Nulo enquanto a empresa nao emite nota: quem exige e a emissao, e nao o
     * cadastro de quem nem chegou na Fase 11.
     */
    taxRegime: varchar("tax_regime", { length: 1 }).$type<RegimeTributario>(),
    isActive: boolean("is_active").notNull().default(true),
    ...auditColumns,
    ...softDelete,
  },
  (t) => [uniqueIndex("uq_companies_document").on(t.document)],
);

/**
 * Filial. Onde as operacoes acontecem.
 *
 * Documento, estoque e caixa pertencem a uma filial, nao a empresa: e a filial
 * que tem serie de numeracao, deposito e responsavel.
 */
export const branches = pgTable(
  "branches",
  {
    id: primaryId(),
    companyId: idRef("company_id")
      .notNull()
      .references(() => companies.id),
    code: varchar("code", { length: 16 }).notNull(),
    name: text("name").notNull(),
    document: varchar("document", { length: 32 }),

    /**
     * O ESTABELECIMENTO emitente. Mora na filial, e nao na empresa.
     *
     * Quem emite a nota e o estabelecimento, e duas filiais tem enderecos,
     * inscricoes e municipios diferentes - e o municipio determina a aliquota
     * interna do ICMS e o DIFAL da operacao interestadual.
     */
    stateRegistration: varchar("state_registration", { length: 20 }),
    municipalRegistration: varchar("municipal_registration", { length: 20 }),
    /** Inscricao de substituto tributario na UF de destino. */
    stRegistration: varchar("st_registration", { length: 20 }),
    cnae: varchar("cnae", { length: 7 }),

    zipCode: varchar("zip_code", { length: 8 }),
    street: text("street"),
    number: varchar("number", { length: 60 }),
    complement: text("complement"),
    district: text("district"),
    /** `cMun` do IBGE. O nome e acompanhamento: "Santa Luzia" existe em oito UFs. */
    cityCode: varchar("city_code", { length: 7 }),
    city: text("city"),
    state: varchar("state", { length: 2 }).$type<UnidadeDaFederacao>(),
    phone: varchar("phone", { length: 20 }),

    isHeadquarters: boolean("is_headquarters").notNull().default(false),
    isActive: boolean("is_active").notNull().default(true),
    ...auditColumns,
    ...softDelete,
  },
  (t) => [
    uniqueIndex("uq_branches_company_code").on(t.companyId, t.code),
    index("ix_branches_company").on(t.companyId),
  ],
);

/**
 * Configuracao hierarquica: sistema -> empresa -> filial -> usuario.
 *
 * A resolucao pega o valor mais especifico que existir. Guardar cada nivel como
 * uma linha, em vez de um blob por empresa, permite saber QUEM definiu um valor
 * e em que nivel - o que importa quando o cliente pergunta por que uma filial
 * se comporta diferente da outra.
 */
export const settings = pgTable(
  "settings",
  {
    id: primaryId(),
    companyId: idRef("company_id").references(() => companies.id),
    branchId: idRef("branch_id").references(() => branches.id),
    // A foreign key e criada em 0006_settings_user_fk.sql: declara-la aqui
    // exigiria importar `users`, que por sua vez importa este arquivo.
    userId: idRef("user_id"),
    key: varchar("key", { length: 128 }).notNull(),
    value: text("value").notNull(),
    updatedAt: instant("updated_at").notNull().defaultNow(),
    updatedBy: idRef("updated_by"),
  },
  (t) => [
    // Ver 0002_unique_nulls_not_distinct.sql: o indice real usa NULLS NOT
    // DISTINCT, porque NULL aqui e o nivel sistema, nao ausencia de valor.
    uniqueIndex("uq_settings_scope").on(t.key, t.companyId, t.branchId, t.userId),
    index("ix_settings_company_key").on(t.companyId, t.key),
  ],
);
