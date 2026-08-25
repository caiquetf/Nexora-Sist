import { z } from "zod";
import { NATUREZAS } from "../domain/conta.js";

const texto = (max: number) => z.string().trim().min(1).max(max);
const opcional = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .transform((v) => (v === "" ? undefined : v));

/**
 * Valor monetario como TEXTO, e nunca `number`.
 *
 * `z.number()` passaria por double antes de chegar ao banco, e e exatamente o
 * que a aritmetica em BigInt existe para evitar. O texto atravessa intacto.
 */
const valor = z
  .string()
  .trim()
  .regex(/^\d+(\.\d{1,6})?$/, "use um valor positivo, com até 6 casas decimais")
  // Zero passava o formato e morria no CHECK `amount > 0` do banco: a pessoa
  // via 500 em vez de uma mensagem dizendo o que esta errado. O banco continua
  // sendo a garantia; isto e a mensagem.
  .refine((v) => Number.parseFloat(v) > 0, "o valor precisa ser maior que zero");

/** `YYYY-MM-DD`. A data do FATO, que nao e a data em que alguem digitou. */
const dataDoFato = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "use o formato AAAA-MM-DD");

export const createAccountSchema = z.object({
  code: texto(20),
  name: texto(120),
  kind: z.enum(NATUREZAS),
  parentId: z.uuid().optional(),
  isPostable: z.boolean().default(true),
});
export type CreateAccountInput = z.infer<typeof createAccountSchema>;

export const createCostCenterSchema = z.object({
  code: texto(20),
  name: texto(120),
});
export type CreateCostCenterInput = z.infer<typeof createCostCenterSchema>;

export const entryLineSchema = z.object({
  accountId: z.uuid(),
  side: z.enum(["debit", "credit"]),
  amount: valor,
  costCenterId: z.uuid().optional(),
  partnerId: z.uuid().optional(),
  memo: opcional(200),
});

export const createEntrySchema = z.object({
  branchId: z.uuid(),
  entryDate: dataDoFato,
  memo: opcional(400),
  // Duas linhas e o minimo aritmetico de uma partida dobrada. O `min(2)` aqui
  // recusa cedo o que o banco recusaria no COMMIT.
  lines: z.array(entryLineSchema).min(2).max(200),
});
export type CreateEntryInput = z.infer<typeof createEntrySchema>;

export const reverseEntrySchema = z.object({
  // Obrigatorio: "por que este lancamento foi estornado" e a pergunta que
  // aparece meses depois, e sem o campo a resposta nao existe em lugar nenhum.
  reason: texto(200),
});
export type ReverseEntryInput = z.infer<typeof reverseEntrySchema>;

export const listEntriesSchema = z.object({
  de: dataDoFato.optional(),
  ate: dataDoFato.optional(),
  origin: z.string().trim().max(16).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(25),
});
export type ListEntriesQuery = z.infer<typeof listEntriesSchema>;

export const trialBalanceSchema = z.object({
  de: dataDoFato.optional(),
  ate: dataDoFato.optional(),
  branchId: z.uuid().optional(),
  costCenterId: z.uuid().optional(),
  caminho: z.string().trim().max(200).optional(),
});
export type TrialBalanceQuery = z.infer<typeof trialBalanceSchema>;

export const createDocumentSchema = z
  .object({
    branchId: z.uuid(),
    kind: z.enum(["receivable", "payable"]),
    partnerId: z.uuid(),
    description: opcional(400),
    issueDate: dataDoFato,
    dueDate: dataDoFato,
    amount: valor,
    accountId: z.uuid(),
    counterAccountId: z.uuid(),
    costCenterId: z.uuid().optional(),
  })
  .refine((d) => d.dueDate >= d.issueDate, {
    message: "o vencimento não pode ser anterior à emissão",
    path: ["dueDate"],
  })
  // A conta do titulo e a contrapartida iguais fariam o lancamento debitar e
  // creditar a MESMA conta: ele fecha, nao muda nada, e some do balancete.
  .refine((d) => d.accountId !== d.counterAccountId, {
    message: "a contrapartida tem de ser outra conta",
    path: ["counterAccountId"],
  });
export type CreateDocumentInput = z.infer<typeof createDocumentSchema>;

export const settleDocumentSchema = z
  .object({
    settlementDate: dataDoFato,
    amount: valor,
    discount: valor.optional(),
    interest: valor.optional(),
    bankAccountId: z.uuid().optional(),
    financialAccountId: z.uuid().optional(),
    discountAccountId: z.uuid().optional(),
    interestAccountId: z.uuid().optional(),
    notes: opcional(400),
  })
  .refine((d) => d.bankAccountId || d.financialAccountId, {
    message: "informe a conta bancária, ou a conta contábil de onde o dinheiro sai",
    path: ["bankAccountId"],
  });
export type SettleDocumentInput = z.infer<typeof settleDocumentSchema>;

export const reverseSettlementSchema = z.object({
  settlementId: z.uuid(),
  reason: texto(200),
});
export type ReverseSettlementInput = z.infer<typeof reverseSettlementSchema>;

export const cancelDocumentSchema = z.object({ reason: texto(200) });
export type CancelDocumentInput = z.infer<typeof cancelDocumentSchema>;

export const listDocumentsSchema = z.object({
  kind: z.enum(["receivable", "payable"]).optional(),
  status: z.enum(["open", "partial", "settled", "cancelled"]).optional(),
  partnerId: z.uuid().optional(),
  venceDe: dataDoFato.optional(),
  venceAte: dataDoFato.optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(25),
});
export type ListDocumentsQuery = z.infer<typeof listDocumentsSchema>;

export const createBankAccountSchema = z.object({
  branchId: z.uuid(),
  name: texto(120),
  accountId: z.uuid(),
  bankCode: opcional(8),
  agency: opcional(16),
  number: opcional(24),
});
export type CreateBankAccountInput = z.infer<typeof createBankAccountSchema>;

export const defaultAccountsSchema = z.object({
  clientes: z.uuid().optional(),
  fornecedores: z.uuid().optional(),
  receitaDeVendas: z.uuid().optional(),
  caixa: z.uuid().optional(),
  /** A contrapartida da compra, usada pelo recebimento de mercadoria. */
  estoque: z.uuid().optional(),
});
export type DefaultAccountsInput = z.infer<typeof defaultAccountsSchema>;

export const cashFlowSchema = z.object({
  de: dataDoFato.optional(),
  ate: dataDoFato.optional(),
  porMes: z
    .enum(["true", "false"])
    .optional()
    .transform((v) => v === "true"),
});
export type CashFlowQuery = z.infer<typeof cashFlowSchema>;

export const importStatementSchema = z
  .object({
    formato: z.enum(["ofx", "csv"]),
    // O conteudo viaja como TEXTO no corpo, e nao como upload multipart: o
    // arquivo e lido no navegador e mandado ja decodificado, como a importacao
    // de produtos da Fase 5 faz. Um caminho so para importar e menos superficie.
    conteudo: z.string().min(1).max(20_000_000),
    separador: z.string().length(1).optional(),
    mapeamento: z
      .object({
        identificador: z.string().trim().max(120).optional(),
        data: z.string().trim().min(1).max(120),
        valor: z.string().trim().min(1).max(120),
        descricao: z.string().trim().max(120).optional(),
      })
      .optional(),
  })
  .refine((d) => d.formato !== "csv" || d.mapeamento, {
    message: "aponte quais colunas do CSV são a data e o valor",
    path: ["mapeamento"],
  });
export type ImportStatementInput = z.infer<typeof importStatementSchema>;

export const matchStatementSchema = z.object({
  statementLineId: z.uuid(),
  settlementId: z.uuid(),
});
export type MatchStatementInput = z.infer<typeof matchStatementSchema>;

export const reconciliationSchema = z.object({
  de: dataDoFato.optional(),
  ate: dataDoFato.optional(),
});
export type ReconciliationQuery = z.infer<typeof reconciliationSchema>;
