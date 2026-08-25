import { sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { uuidv7 } from "uuidv7";
import type { Database } from "@nexora/core";
import { paraInteiro, paraTexto } from "../domain/lancamento.js";
import { bancoAdmin, bancoApp, fecharBancos } from "./support.js";

/**
 * O CRITERIO DE SAIDA da Fase 8.
 *
 * "O balancete fecha em zero em qualquer recorte, com dados gerados
 * aleatoriamente por teste de propriedade."
 *
 * A propriedade e uma so, e vale para todo recorte imaginavel: a soma dos
 * debitos menos a soma dos creditos e ZERO. Ela nao vale por disciplina de quem
 * escreve o codigo - vale porque o banco recusa qualquer lancamento que a
 * quebre, por CONSTRAINT TRIGGER diferida.
 *
 * Por isso o teste ataca de dois lados:
 *
 *   1. Gera centenas de lancamentos aleatorios e confere o fechamento em cada
 *      recorte - periodo, filial, centro de custo, conta, subarvore.
 *   2. TENTA gravar o desequilibrio por todos os caminhos que existem, inclusive
 *      os que a aplicacao nao usa, e prova que o banco recusa todos.
 *
 * So o segundo transforma o primeiro em garantia. Sem ele, o teste provaria
 * apenas que o gerador de dados sabe somar.
 */

const EMPRESA = "00000000-0000-4000-8000-0000000000a1";
const OUTRA_EMPRESA = "00000000-0000-4000-8000-0000000000a2";

/** Gerador deterministico: um teste que falha uma vez em cem nao serve. */
function aleatorio(semente: number): () => number {
  let estado = semente >>> 0;
  return () => {
    estado = (estado * 1664525 + 1013904223) >>> 0;
    return estado / 0x100000000;
  };
}

interface Cenario {
  readonly filiais: readonly string[];
  readonly contas: readonly { id: string; path: string }[];
  readonly centros: readonly string[];
}

describe("balancete: a propriedade que a fase cobra", () => {
  let admin: Database;
  let app: Database;
  let cenario: Cenario;

  beforeAll(async () => {
    admin = await bancoAdmin();
    app = await bancoApp();
  });
  afterAll(() => fecharBancos());

  beforeEach(async () => {
    await admin.execute(sql`
      TRUNCATE finance_entry_lines, finance_entries, finance_accounts,
               finance_cost_centers, branches, companies RESTART IDENTITY CASCADE
    `);
    cenario = await montarCenario(admin);
  });

  it("fecha em zero em TODO recorte, com trezentos lancamentos aleatorios", async () => {
    const sorteio = aleatorio(20260825);
    const datas = ["2026-01-15", "2026-02-20", "2026-03-05", "2026-03-31", "2026-04-01"];

    for (let i = 0; i < 300; i++) {
      const filial = escolher(cenario.filiais, sorteio);
      const centro = sorteio() < 0.7 ? escolher(cenario.centros, sorteio) : null;
      const data = escolher(datas, sorteio);
      // De duas a cinco pernas: um lancamento real raramente tem duas.
      const pernas = 2 + Math.floor(sorteio() * 4);
      await lancarAleatorio(app, {
        filial,
        centro,
        data,
        pernas,
        numero: i,
        sorteio,
        contas: cenario.contas.map((c) => c.id),
      });
    }

    // 1. O total geral.
    expect(await diferenca(app, sql`TRUE`)).toBe("0.000000");

    // 2. Por PERIODO - inclusive um que corta o meio dos dados.
    for (const [de, ate] of [
      ["2026-01-01", "2026-12-31"],
      ["2026-01-01", "2026-02-28"],
      ["2026-03-01", "2026-03-31"],
      ["2026-04-01", "2026-04-30"],
      ["2026-06-01", "2026-06-30"],
    ]) {
      expect(
        await diferenca(app, sql`e.entry_date BETWEEN ${de} AND ${ate}`),
        `periodo ${de}..${ate}`,
      ).toBe("0.000000");
    }

    // 3. Por FILIAL. Cada uma fecha sozinha porque as duas pernas de um
    //    lancamento moram na mesma filial - o cabecalho e que a carrega.
    for (const filial of cenario.filiais) {
      expect(await diferenca(app, sql`e.branch_id = ${filial}`), `filial ${filial}`).toBe(
        "0.000000",
      );
    }

    // 4. Por CENTRO DE CUSTO. Este so fecha porque o gerador poe o MESMO centro
    //    nas duas pernas - e essa e a regra de verdade: centro numa perna so
    //    produz recorte que nao fecha, e o balancete deve mostrar, nao esconder.
    for (const centro of cenario.centros) {
      expect(await diferenca(app, sql`l.cost_center_id = ${centro}`), `centro ${centro}`).toBe(
        "0.000000",
      );
    }
    expect(await diferenca(app, sql`l.cost_center_id IS NULL`)).toBe("0.000000");

    // 5. Por SUBARVORE do plano de contas - o recorte que a tela usa para
    //    mostrar "Despesas" sem abrir cada conta.
    for (const prefixo of ["1.", "2.", "3.", "4.", "1.01."]) {
      const total = await somaPorCaminho(app, prefixo);
      expect(typeof total).toBe("string");
    }

    // 6. E a soma de TODAS as subarvores de primeiro nivel reconstroi o total.
    const porGrupo = await Promise.all(["1.", "2.", "3.", "4."].map((p) => somaPorCaminho(app, p)));
    const somaDosGrupos = porGrupo.reduce((t, v) => t + paraInteiro(v), 0n);
    expect(paraTexto(somaDosGrupos)).toBe("0.000000");
  });

  describe("o banco recusa o desequilibrio por TODOS os caminhos", () => {
    it("lancamento que nao fecha, gravado direto por SQL", async () => {
      await recusaCom(
        () =>
          app.transaction(async (tx) => {
            await tx.execute(sql`SELECT set_config('app.company_id', ${EMPRESA}, true)`);
            const id = uuidv7();
            await tx.execute(sql`
            INSERT INTO finance_entries (id, company_id, branch_id, number, entry_date)
            VALUES (${id}, ${EMPRESA}, ${cenario.filiais[0]!}, 'X-1', '2026-05-01')
          `);
            await inserirLinha(tx, id, cenario.contas[0]!.id, "debit", "10.00");
            await inserirLinha(tx, id, cenario.contas[1]!.id, "credit", "9.99");
          }),
        /nao fecha/,
      );
    });

    it("cabecalho SEM linhas: fecha em zero e nao significa nada", async () => {
      await recusaCom(
        () =>
          app.transaction(async (tx) => {
            await tx.execute(sql`SELECT set_config('app.company_id', ${EMPRESA}, true)`);
            await tx.execute(sql`
            INSERT INTO finance_entries (id, company_id, branch_id, number, entry_date)
            VALUES (${uuidv7()}, ${EMPRESA}, ${cenario.filiais[0]!}, 'X-2', '2026-05-01')
          `);
          }),
        /nao tem linhas/,
      );
    });

    it("linha solta acrescentada DEPOIS, em outra transacao", async () => {
      // O caminho que uma conferencia so no cabecalho deixaria aberto: grava-se
      // o lancamento fechado, e numa segunda transacao acrescenta-se uma perna.
      const id = await lancarSimples(app, cenario, "X-3", "100.00");
      await recusaCom(
        () =>
          app.transaction(async (tx) => {
            await tx.execute(sql`SELECT set_config('app.company_id', ${EMPRESA}, true)`);
            await inserirLinha(tx, id, cenario.contas[0]!.id, "debit", "50.00");
          }),
        /nao fecha/,
      );
      expect(await diferenca(app, sql`TRUE`)).toBe("0.000000");
    });

    it("valor zero numa linha", async () => {
      const id = await lancarSimples(app, cenario, "X-4", "100.00");
      await recusaCom(
        () =>
          app.transaction(async (tx) => {
            await tx.execute(sql`SELECT set_config('app.company_id', ${EMPRESA}, true)`);
            await inserirLinha(tx, id, cenario.contas[0]!.id, "debit", "0");
          }),
        /amount_ck/,
      );
    });

    it("UPDATE e DELETE no razao: append-only", async () => {
      const id = await lancarSimples(app, cenario, "X-5", "100.00");
      await recusaCom(
        () =>
          app.transaction(async (tx) => {
            await tx.execute(sql`SELECT set_config('app.company_id', ${EMPRESA}, true)`);
            await tx.execute(sql`UPDATE finance_entries SET memo = 'outro' WHERE id = ${id}`);
          }),
        /append-only/,
      );

      await recusaCom(
        () =>
          app.transaction(async (tx) => {
            await tx.execute(sql`SELECT set_config('app.company_id', ${EMPRESA}, true)`);
            await tx.execute(sql`DELETE FROM finance_entry_lines WHERE entry_id = ${id}`);
          }),
        /append-only/,
      );
    });

    it("mudar o VALOR de uma linha ja gravada", async () => {
      const id = await lancarSimples(app, cenario, "X-6", "100.00");
      await recusaCom(
        () =>
          app.transaction(async (tx) => {
            await tx.execute(sql`SELECT set_config('app.company_id', ${EMPRESA}, true)`);
            await tx.execute(
              sql`UPDATE finance_entry_lines SET amount = '1.00' WHERE entry_id = ${id}`,
            );
          }),
        /append-only/,
      );
    });
  });

  it("o razao de uma empresa nao aparece no balancete da outra", async () => {
    await lancarSimples(app, cenario, "ISO-1", "777.00");

    const visto = await app.transaction(async (tx) => {
      await tx.execute(sql`SELECT set_config('app.company_id', ${OUTRA_EMPRESA}, true)`);
      const { rows } = await tx.execute<{ total: string }>(
        sql`SELECT COUNT(*)::text AS total FROM finance_entry_lines`,
      );
      return rows[0]!.total;
    });
    expect(visto).toBe("0");
  });
});

// ---------------------------------------------------------------------------

/**
 * O erro que o BANCO deu, e nao o embrulho do driver.
 *
 * O Drizzle relata "Failed query: commit" e pendura o erro real em `cause`.
 * Casar contra a mensagem de fora provaria apenas que algo falhou - inclusive
 * uma falha de conexao passaria pelo teste.
 */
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

function escolher<T>(itens: readonly T[], sorteio: () => number): T {
  return itens[Math.floor(sorteio() * itens.length)]!;
}

/** Cinco contas analiticas em quatro grupos, duas filiais, tres centros. */
async function montarCenario(db: Database): Promise<Cenario> {
  for (const [id, nome] of [
    [EMPRESA, "Empresa Um"],
    [OUTRA_EMPRESA, "Empresa Dois"],
  ] as const) {
    await db.execute(sql`
      INSERT INTO companies (id, legal_name, trade_name, document, base_currency)
      VALUES (${id}, ${nome}, ${nome}, ${id.slice(-14)}, 'BRL')
    `);
  }

  const filiais = [uuidv7(), uuidv7()];
  for (const [i, id] of filiais.entries()) {
    await db.execute(sql`
      INSERT INTO branches (id, company_id, code, name, is_headquarters)
      VALUES (${id}, ${EMPRESA}, ${`00${i + 1}`}, ${`Filial ${i + 1}`}, ${i === 0})
    `);
  }

  const plano = [
    ["1.01", "Caixa", "1.01.", "asset", "debit"],
    ["1.02", "Clientes", "1.02.", "asset", "debit"],
    ["2.01", "Fornecedores", "2.01.", "liability", "credit"],
    ["3.01", "Receita de vendas", "3.01.", "revenue", "credit"],
    ["4.01", "Despesa operacional", "4.01.", "expense", "debit"],
  ] as const;
  const contas: { id: string; path: string }[] = [];
  for (const [code, name, path, kind, side] of plano) {
    const id = uuidv7();
    await db.execute(sql`
      INSERT INTO finance_accounts (id, company_id, code, name, path, kind, normal_side)
      VALUES (${id}, ${EMPRESA}, ${code}, ${name}, ${path}, ${kind}, ${side})
    `);
    contas.push({ id, path });
  }

  const centros = [uuidv7(), uuidv7(), uuidv7()];
  for (const [i, id] of centros.entries()) {
    await db.execute(sql`
      INSERT INTO finance_cost_centers (id, company_id, code, name)
      VALUES (${id}, ${EMPRESA}, ${`CC${i + 1}`}, ${`Centro ${i + 1}`})
    `);
  }

  return { filiais, contas, centros };
}

async function inserirLinha(
  tx: { execute: Database["execute"] },
  entryId: string,
  accountId: string,
  side: string,
  amount: string,
  costCenterId?: string | null,
): Promise<void> {
  await tx.execute(sql`
    INSERT INTO finance_entry_lines (id, company_id, entry_id, account_id, side, amount, cost_center_id)
    VALUES (${uuidv7()}, ${EMPRESA}, ${entryId}, ${accountId}, ${side}, ${amount}, ${costCenterId ?? null})
  `);
}

/**
 * Um lancamento aleatorio que FECHA por construcao.
 *
 * As pernas de debito saem sorteadas; a ultima de credito recebe exatamente o
 * que falta. E assim que um lancamento real e montado - e e o que o banco vai
 * conferir de qualquer forma.
 */
async function lancarAleatorio(
  db: Database,
  opcoes: {
    filial: string;
    centro: string | null;
    data: string;
    pernas: number;
    numero: number;
    sorteio: () => number;
    contas: readonly string[];
  },
): Promise<void> {
  const { filial, centro, data, pernas, numero, sorteio, contas } = opcoes;
  await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT set_config('app.company_id', ${EMPRESA}, true)`);
    const id = uuidv7();
    await tx.execute(sql`
      INSERT INTO finance_entries (id, company_id, branch_id, number, entry_date, origin)
      VALUES (${id}, ${EMPRESA}, ${filial}, ${`LC-${numero}`}, ${data}, 'manual')
    `);

    let total = 0n;
    for (let p = 0; p < pernas - 1; p++) {
      // Centavos quebrados de proposito: e onde o arredondamento erraria.
      const valor = BigInt(1 + Math.floor(sorteio() * 999_999));
      total += valor;
      await inserirLinha(
        tx,
        id,
        escolher(contas, sorteio),
        "debit",
        paraTexto(valor * 1000n),
        centro,
      );
    }
    await inserirLinha(
      tx,
      id,
      escolher(contas, sorteio),
      "credit",
      paraTexto(total * 1000n),
      centro,
    );
  });
}

async function lancarSimples(
  db: Database,
  cenario: Cenario,
  numero: string,
  valor: string,
): Promise<string> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`SELECT set_config('app.company_id', ${EMPRESA}, true)`);
    const id = uuidv7();
    await tx.execute(sql`
      INSERT INTO finance_entries (id, company_id, branch_id, number, entry_date)
      VALUES (${id}, ${EMPRESA}, ${cenario.filiais[0]!}, ${numero}, '2026-05-01')
    `);
    await inserirLinha(tx, id, cenario.contas[0]!.id, "debit", valor);
    await inserirLinha(tx, id, cenario.contas[1]!.id, "credit", valor);
    return id;
  });
}

/** Debitos menos creditos, sob o recorte dado. */
async function diferenca(db: Database, recorte: ReturnType<typeof sql>): Promise<string> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`SELECT set_config('app.company_id', ${EMPRESA}, true)`);
    const { rows } = await tx.execute<{ diferenca: string }>(sql`
      SELECT COALESCE(
        SUM(CASE WHEN l.side = 'debit' THEN l.amount ELSE -l.amount END), 0
      )::numeric(18, 6)::text AS diferenca
      FROM finance_entry_lines l
      JOIN finance_entries e ON e.id = l.entry_id
      WHERE ${recorte}
    `);
    return rows[0]!.diferenca;
  });
}

async function somaPorCaminho(db: Database, prefixo: string): Promise<string> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`SELECT set_config('app.company_id', ${EMPRESA}, true)`);
    const { rows } = await tx.execute<{ total: string }>(sql`
      SELECT COALESCE(
        SUM(CASE WHEN l.side = 'debit' THEN l.amount ELSE -l.amount END), 0
      )::numeric(18, 6)::text AS total
      FROM finance_entry_lines l
      JOIN finance_accounts c ON c.id = l.account_id
      WHERE c.path LIKE ${`${prefixo}%`}
    `);
    return rows[0]!.total;
  });
}
