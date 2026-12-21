import { boolean, index, pgTable, text, uniqueIndex, varchar } from "drizzle-orm/pg-core";
import { auditColumns, companies, idRef, primaryId, softDelete } from "@nexora/core";

/**
 * Parceiro: cliente, fornecedor, ou os dois.
 *
 * UMA tabela para os dois papeis. A mesma empresa e cliente e fornecedor com
 * frequencia - a grafica que imprime o talao e compra papel -, e duas tabelas
 * obrigariam a cadastrar a mesma pessoa duas vezes, com dois enderecos que
 * divergem no primeiro mes.
 *
 * `companyId` esta aqui porque toda leitura passa pelo `ScopedDb`, que exige a
 * coluna no TIPO. Uma tabela de negocio sem ela nem compila do lado do
 * repositorio - e essa e a primeira das duas barreiras do isolamento; a
 * segunda e a policy de RLS na propria tabela.
 */
export const partners = pgTable(
  "registry_partners",
  {
    id: primaryId(),
    companyId: idRef("company_id")
      .notNull()
      .references(() => companies.id),
    /** `customer`, `supplier`, ou os dois. Nunca vazio (CHECK no banco). */
    roles: text("roles").array().notNull().$type<PartnerRole[]>(),
    personType: varchar("person_type", { length: 16 }).notNull().$type<PersonType>(),
    legalName: text("legal_name").notNull(),
    tradeName: text("trade_name"),
    /** Sem pontuacao, maiusculas. Alfanumerico: o CNPJ passou a ser. */
    document: varchar("document", { length: 14 }),
    stateRegistration: varchar("state_registration", { length: 32 }),
    municipalRegistration: varchar("municipal_registration", { length: 32 }),
    /** Decide a tributacao da nota na Fase 11. Coletado desde ja. */
    icmsTaxpayer: varchar("icms_taxpayer", { length: 16 })
      .notNull()
      .default("not_contributor")
      .$type<IcmsTaxpayer>(),
    email: varchar("email", { length: 320 }),
    phone: varchar("phone", { length: 32 }),
    notes: text("notes"),
    isActive: boolean("is_active").notNull().default(true),
    /**
     * Tabela de preco do cliente. Muda por rota propria, com a permissao de
     * quem mexe em preco: dar a tabela de revenda a um cliente e dar desconto.
     */
    priceTableId: idRef("price_table_id"),
    ...auditColumns,
    ...softDelete,
  },
  (t) => [
    uniqueIndex("uq_registry_partner_document").on(t.companyId, t.document),
    index("ix_registry_partner_roles").on(t.roles),
  ],
);

export const PARTNER_ROLES = ["customer", "supplier"] as const;
export type PartnerRole = (typeof PARTNER_ROLES)[number];

/**
 * `foreign` existe desde agora.
 *
 * Cliente do exterior nao tem CPF nem CNPJ, e um sistema que so conhece os dois
 * obriga a inventar um documento falso para conseguir cadastrar - que e o que
 * se ve em ERP brasileiro, e o que quebra na primeira exportacao.
 */
export const PERSON_TYPES = ["individual", "company", "foreign"] as const;
export type PersonType = (typeof PERSON_TYPES)[number];

export const ICMS_TAXPAYERS = ["contributor", "exempt", "not_contributor"] as const;
export type IcmsTaxpayer = (typeof ICMS_TAXPAYERS)[number];

/** Endereco do parceiro. Varios: entrega e cobranca divergem o tempo todo. */
export const partnerAddresses = pgTable(
  "registry_partner_addresses",
  {
    id: primaryId(),
    companyId: idRef("company_id")
      .notNull()
      .references(() => companies.id),
    partnerId: idRef("partner_id")
      .notNull()
      .references(() => partners.id, { onDelete: "cascade" }),
    label: text("label"),
    kind: varchar("kind", { length: 16 }).notNull().default("main").$type<AddressKind>(),
    zipCode: varchar("zip_code", { length: 16 }),
    street: text("street").notNull(),
    number: varchar("number", { length: 32 }),
    complement: text("complement"),
    district: text("district"),
    city: text("city").notNull(),
    state: varchar("state", { length: 2 }).notNull(),
    country: varchar("country", { length: 2 }).notNull().default("BR"),
    /** Um por parceiro, garantido por indice unico parcial. */
    isDefault: boolean("is_default").notNull().default(false),
    ...auditColumns,
  },
  (t) => [index("ix_registry_partner_address_partner").on(t.companyId, t.partnerId)],
);

export const ADDRESS_KINDS = ["main", "billing", "shipping"] as const;
export type AddressKind = (typeof ADDRESS_KINDS)[number];

/** A pessoa com quem se fala dentro do parceiro. */
export const partnerContacts = pgTable(
  "registry_partner_contacts",
  {
    id: primaryId(),
    companyId: idRef("company_id")
      .notNull()
      .references(() => companies.id),
    partnerId: idRef("partner_id")
      .notNull()
      .references(() => partners.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    role: text("role"),
    email: varchar("email", { length: 320 }),
    phone: varchar("phone", { length: 32 }),
    notes: text("notes"),
    ...auditColumns,
  },
  (t) => [index("ix_registry_partner_contact_partner").on(t.companyId, t.partnerId)],
);
