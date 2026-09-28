import { sql } from "drizzle-orm";
import { uuidv7 } from "uuidv7";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Database } from "@nexora/core";
import { bancoAdmin, bancoApp, fecharBancos } from "./support.js";

/**
 * Titulos e baixas: as regras que o BANCO garante.
 *
 * O que estes casos provam nao e que o servico faz a conta certa - isso um
 * teste de unidade provaria. E que NENHUM caminho consegue produzir o estado
 * incoerente, inclusive os que a aplicacao nao usa: SQL direto, baixa
 * simultanea, titulo sem lancamento.
 */

const EMPRESA = "00000000-0000-4000-8000-0000000000b1";

interface Cenario {
  readonly filial: string;
  readonly parceiro: string;
  readonly clientes: string;
  readonly receita: string;
  readonly caixa: string;
}

describe("titulos: o que o banco nao deixa acontecer", () => {
  let admin: Database;
  let app: Database;
  let c: Cenario;

  beforeAll(async () => {
    admin = await bancoAdmin();
    app = await bancoApp();
  });
  afterAll(() => fecharBancos());

  beforeEach(async () => {
    await admin.execute(sql`
      TRUNCATE finance_settlements, finance_documents, finance_bank_accounts,
               finance_entry_lines, finance_entries, finance_accounts,
               finance_cost_centers, registry_partners, branches, companies
      RESTART IDENTITY CASCADE
    `);
    c = await montarCenario(admin);
  });

  it("a baixa parcial move o status, e o total fecha o titulo", async () => {
    const titulo = await emitir(app, c, "100.00");
    expect(await situacao(app, titulo)).toEqual({ baixado: "0.000000", status: "open" });

    await baixar(app, c, titulo, "40.00");
    expect(await situacao(app, titulo)).toEqual({ baixado: "40.000000", status: "partial" });

    await baixar(app, c, titulo, "60.00");
    expect(await situacao(app, titulo)).toEqual({ baixado: "100.000000", status: "settled" });
  });

  it("a baixa que passa do titulo e recusada, e nao trunca em silencio", async () => {
    const titulo = await emitir(app, c, "100.00");
    await baixar(app, c, titulo, "40.00");
    await recusaCom(() => baixar(app, c, titulo, "70.00"), /passa do titulo/);
    expect(await situacao(app, titulo)).toEqual({ baixado: "40.000000", status: "partial" });
  });

  it("duas baixas SIMULTANEAS nao passam do titulo", async () => {
    // Conexoes separadas de proposito: duas transacoes na mesma conexao apenas
    // se enfileiram, e o que precisa ser exercitado e o bloqueio de linha entre
    // conexoes - que e o que acontece quando duas pessoas baixam ao mesmo tempo.
    const titulo = await emitir(app, c, "100.00");
    const outra = await bancoApp();

    const resultados = await Promise.allSettled([
      baixar(app, c, titulo, "60.00"),
      baixar(outra, c, titulo, "60.00"),
    ]);
    const aceitas = resultados.filter((r) => r.status === "fulfilled").length;
    expect(aceitas, "so uma das duas cabe em 100").toBe(1);

    const { baixado } = await situacao(app, titulo);
    expect(baixado).toBe("60.000000");
  });

  it("o titulo nao existe sem o lancamento no razao", async () => {
    await recusaCom(
      () =>
        app.transaction(async (tx) => {
          await tx.execute(sql`SELECT set_config('app.company_id', ${EMPRESA}, true)`);
          await tx.execute(sql`
            INSERT INTO finance_documents
              (id, company_id, branch_id, number, kind, partner_id, issue_date, due_date, amount, account_id)
            VALUES (${uuidv7()}, ${EMPRESA}, ${c.filial}, 'SEM-LC', 'receivable',
                    ${c.parceiro}, '2026-08-01', '2026-09-01', '50.00', ${c.clientes})
          `);
        }),
      /entry_id/,
    );
  });

  it("a baixa nao se apaga nem se altera: o historico e append-only", async () => {
    const titulo = await emitir(app, c, "100.00");
    await baixar(app, c, titulo, "40.00");

    await recusaCom(
      () =>
        app.transaction(async (tx) => {
          await tx.execute(sql`SELECT set_config('app.company_id', ${EMPRESA}, true)`);
          await tx.execute(sql`DELETE FROM finance_settlements WHERE document_id = ${titulo}`);
        }),
      /append-only/,
    );
    await recusaCom(
      () =>
        app.transaction(async (tx) => {
          await tx.execute(sql`SELECT set_config('app.company_id', ${EMPRESA}, true)`);
          await tx.execute(
            sql`UPDATE finance_settlements SET amount = '1.00' WHERE document_id = ${titulo}`,
          );
        }),
      /append-only/,
    );
  });

  it("o valor do titulo nao muda depois de emitido", async () => {
    const titulo = await emitir(app, c, "100.00");
    await recusaCom(
      () =>
        app.transaction(async (tx) => {
          await tx.execute(sql`SELECT set_config('app.company_id', ${EMPRESA}, true)`);
          await tx.execute(sql`UPDATE finance_documents SET amount = '999' WHERE id = ${titulo}`);
        }),
      /nao muda/,
    );
  });

  it("titulo com baixa nao e cancelado, e titulo cancelado nao recebe baixa", async () => {
    const comBaixa = await emitir(app, c, "100.00");
    await baixar(app, c, comBaixa, "10.00");
    await recusaCom(() => cancelar(app, comBaixa), /estorne as baixas/);

    const limpo = await emitir(app, c, "100.00");
    await cancelar(app, limpo);
    await recusaCom(() => baixar(app, c, limpo, "10.00"), /cancelado/);
  });

  it("o estorno da baixa devolve o titulo ao aberto, e so pode acontecer uma vez", async () => {
    const titulo = await emitir(app, c, "100.00");
    const baixa = await baixar(app, c, titulo, "40.00");

    await estornar(app, c, titulo, baixa);
    expect(await situacao(app, titulo)).toEqual({ baixado: "0.000000", status: "open" });

    await recusaCom(() => estornar(app, c, titulo, baixa), /uq_finance_settlement_estorno_unico/);
  });

  /**
   * UM TITULO POR VENDA, garantido pelo banco.
   *
   * O adaptador prometia "idempotencia por (origem, documento)" e fazia uma
   * leitura seguida de uma escrita em outra transacao - duas requisicoes
   * simultaneas passavam pelas duas. O cliente era cobrado duas vezes.
   */
  it("a mesma venda não recebe dois títulos", async () => {
    const venda = uuidv7();
    await emitirDaOrigem(app, c, "sale", venda);
    await recusaCom(() => emitirDaOrigem(app, c, "sale", venda), /uq_finance_document_por_venda/);
  });

  /**
   * A METADE ADVERSARIA, e ela e o motivo de o indice valer SO para venda.
   *
   * Compras emite VARIAS parcelas apontando para o MESMO recebimento, por
   * desenho. O indice que a revisao sugeriu - (empresa, origem, documento) para
   * toda origem - teria quebrado toda compra parcelada.
   */
  it("a compra parcelada continua emitindo várias parcelas do mesmo recebimento", async () => {
    const recebimento = uuidv7();
    await emitirDaOrigem(app, c, "purchase", recebimento);
    await emitirDaOrigem(app, c, "purchase", recebimento);
    await emitirDaOrigem(app, c, "purchase", recebimento);

    const { rows } = await admin.execute<{ n: string }>(sql`
      SELECT count(*)::text AS n FROM finance_documents WHERE reference_id = ${recebimento}
    `);
    expect(rows[0]!.n).toBe("3");
  });

  /**
   * Titulo CANCELADO nao ocupa a vaga: sem isso, uma venda cujo titulo foi
   * cancelado nunca mais reemitia, e a cobranca sumia sem erro nenhum.
   */
  it("depois de cancelado, a venda pode receber um título novo", async () => {
    const venda = uuidv7();
    const primeiro = await emitirDaOrigem(app, c, "sale", venda);
    await admin.execute(sql`
      UPDATE finance_documents SET status = 'cancelled' WHERE id = ${primeiro}
    `);
    await emitirDaOrigem(app, c, "sale", venda);
  });

  it("o razao continua fechando depois de emissao, baixa e estorno", async () => {
    const titulo = await emitir(app, c, "100.00");
    const baixa = await baixar(app, c, titulo, "40.00");
    await estornar(app, c, titulo, baixa);

    const { rows } = await app.transaction(async (tx) => {
      await tx.execute(sql`SELECT set_config('app.company_id', ${EMPRESA}, true)`);
      return tx.execute<{ diferenca: string }>(sql`
        SELECT COALESCE(SUM(
          CASE WHEN side = 'debit' THEN amount ELSE -amount END
        ), 0)::numeric(18,6)::text AS diferenca
        FROM finance_entry_lines
      `);
    });
    expect(rows[0]!.diferenca).toBe("0.000000");
  });
});

// ---------------------------------------------------------------------------

async function recusaCom(acao: () => Promise<unknown>, esperado: RegExp): Promise<void> {
  let capturado: unknown;
  try {
    await acao();
  } catch (erro) {
    capturado = erro;
  }
  expect(capturado, "a operacao deveria ter sido recusada").toBeDefined();
  const mensagens: string[] = [];
  for (let atual = capturado; atual instanceof Error; atual = atual.cause) {
    mensagens.push(atual.message);
  }
  expect(mensagens.join(" | ")).toMatch(esperado);
}

async function montarCenario(db: Database): Promise<Cenario> {
  await db.execute(sql`
    INSERT INTO companies (id, legal_name, trade_name, document, base_currency)
    VALUES (${EMPRESA}, 'Empresa', 'Empresa', '11222333000181', 'BRL')
  `);
  const filial = uuidv7();
  await db.execute(sql`
    INSERT INTO branches (id, company_id, code, name, is_headquarters)
    VALUES (${filial}, ${EMPRESA}, '001', 'Matriz', true)
  `);
  const parceiro = uuidv7();
  await db.execute(sql`
    INSERT INTO registry_partners (id, company_id, roles, person_type, legal_name, document)
    VALUES (${parceiro}, ${EMPRESA}, ARRAY['customer'], 'company', 'Cliente LTDA', '11444777000161')
  `);

  const contas: Record<string, string> = {};
  for (const [chave, code, name, path, kind, side] of [
    ["clientes", "1.02", "Clientes", "1.02.", "asset", "debit"],
    ["receita", "3.01", "Receita", "3.01.", "revenue", "credit"],
    ["caixa", "1.01", "Caixa", "1.01.", "asset", "debit"],
  ] as const) {
    const id = uuidv7();
    await db.execute(sql`
      INSERT INTO finance_accounts (id, company_id, code, name, path, kind, normal_side)
      VALUES (${id}, ${EMPRESA}, ${code}, ${name}, ${path}, ${kind}, ${side})
    `);
    contas[chave] = id;
  }

  return {
    filial,
    parceiro,
    clientes: contas.clientes!,
    receita: contas.receita!,
    caixa: contas.caixa!,
  };
}

/** Um lancamento fechado, e o id dele. */
async function lancar(
  tx: { execute: Database["execute"] },
  c: Cenario,
  numero: string,
  debito: string,
  credito: string,
  valor: string,
): Promise<string> {
  const id = uuidv7();
  await tx.execute(sql`
    INSERT INTO finance_entries (id, company_id, branch_id, number, entry_date)
    VALUES (${id}, ${EMPRESA}, ${c.filial}, ${numero}, '2026-08-01')
  `);
  for (const [conta, lado] of [
    [debito, "debit"],
    [credito, "credit"],
  ] as const) {
    await tx.execute(sql`
      INSERT INTO finance_entry_lines (id, company_id, entry_id, account_id, side, amount)
      VALUES (${uuidv7()}, ${EMPRESA}, ${id}, ${conta}, ${lado}, ${valor})
    `);
  }
  return id;
}

async function emitir(db: Database, c: Cenario, valor: string): Promise<string> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`SELECT set_config('app.company_id', ${EMPRESA}, true)`);
    const entryId = await lancar(tx, c, `EM-${uuidv7().slice(-8)}`, c.clientes, c.receita, valor);
    const id = uuidv7();
    await tx.execute(sql`
      INSERT INTO finance_documents
        (id, company_id, branch_id, number, kind, partner_id, issue_date, due_date, amount, account_id, entry_id)
      VALUES (${id}, ${EMPRESA}, ${c.filial}, ${`REC-${uuidv7().slice(-8)}`}, 'receivable',
              ${c.parceiro}, '2026-08-01', '2026-09-01', ${valor}, ${c.clientes}, ${entryId})
    `);
    return id;
  });
}

/** Um titulo amarrado a um documento de origem - como a emissao automatica faz. */
async function emitirDaOrigem(
  db: Database,
  c: Cenario,
  origem: "sale" | "purchase",
  documento: string,
  valor = "10",
): Promise<string> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`SELECT set_config('app.company_id', ${EMPRESA}, true)`);
    const entryId = await lancar(tx, c, `EM-${uuidv7().slice(-8)}`, c.clientes, c.receita, valor);
    const id = uuidv7();
    await tx.execute(sql`
      INSERT INTO finance_documents
        (id, company_id, branch_id, number, kind, partner_id, issue_date, due_date, amount,
         account_id, entry_id, origin, reference_id)
      VALUES (${id}, ${EMPRESA}, ${c.filial}, ${`REC-${uuidv7().slice(-8)}`}, 'receivable',
              ${c.parceiro}, '2026-08-01', '2026-09-01', ${valor}, ${c.clientes}, ${entryId},
              ${origem}, ${documento})
    `);
    return id;
  });
}

async function baixar(db: Database, c: Cenario, titulo: string, valor: string): Promise<string> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`SELECT set_config('app.company_id', ${EMPRESA}, true)`);
    const entryId = await lancar(tx, c, `BX-${uuidv7().slice(-8)}`, c.caixa, c.clientes, valor);
    const id = uuidv7();
    await tx.execute(sql`
      INSERT INTO finance_settlements
        (id, company_id, document_id, settlement_date, amount, entry_id)
      VALUES (${id}, ${EMPRESA}, ${titulo}, '2026-08-10', ${valor}, ${entryId})
    `);
    return id;
  });
}

async function estornar(db: Database, c: Cenario, titulo: string, baixa: string): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT set_config('app.company_id', ${EMPRESA}, true)`);
    const { rows } = await tx.execute<{ amount: string }>(
      sql`SELECT amount::text FROM finance_settlements WHERE id = ${baixa}`,
    );
    const valor = rows[0]!.amount;
    const entryId = await lancar(tx, c, `ES-${uuidv7().slice(-8)}`, c.clientes, c.caixa, valor);
    await tx.execute(sql`
      INSERT INTO finance_settlements
        (id, company_id, document_id, kind, reverses_id, settlement_date, amount, entry_id)
      VALUES (${uuidv7()}, ${EMPRESA}, ${titulo}, 'reversal', ${baixa}, '2026-08-12', ${valor}, ${entryId})
    `);
  });
}

async function cancelar(db: Database, titulo: string): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT set_config('app.company_id', ${EMPRESA}, true)`);
    await tx.execute(sql`
      UPDATE finance_documents
         SET cancelled_at = now(), cancel_reason = 'teste', status = 'cancelled'
       WHERE id = ${titulo}
    `);
  });
}

async function situacao(
  db: Database,
  titulo: string,
): Promise<{ baixado: string; status: string }> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`SELECT set_config('app.company_id', ${EMPRESA}, true)`);
    const { rows } = await tx.execute<{ baixado: string; status: string }>(sql`
      SELECT settled_amount::text AS baixado, status FROM finance_documents WHERE id = ${titulo}
    `);
    return rows[0]!;
  });
}
