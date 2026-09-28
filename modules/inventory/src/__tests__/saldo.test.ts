import { randomInt } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { uuidv7 } from "uuidv7";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  branches,
  companies,
  createDatabase,
  createPool,
  withTenantTransaction,
  type Database,
} from "@nexora/core";
import { SaldosService } from "../application/saldos.service.js";
import type { CatalogoDeProdutos } from "../application/ports.js";
import { balances, moves, warehouses } from "../schema/index.js";
import { bancoAdmin, fecharBancos, limparTudo, urlDoApp } from "./support.js";

/**
 * O CRITERIO DE SAIDA da Fase 6.
 *
 * "O saldo materializado e sempre igual a soma dos movimentos - provado por
 * teste de propriedade com movimentacao concorrente."
 *
 * Nao e um teste de exemplo. Ele sorteia sequencias de movimentos, aplica em
 * paralelo por conexoes DIFERENTES - que e o que acontece quando duas pessoas
 * lancam ao mesmo tempo, e o unico jeito de exercitar o bloqueio de linha do
 * PostgreSQL - e depois compara o saldo com a soma do livro.
 *
 * O caminho errado, que este teste existe para impedir, e o obvio: ler o saldo,
 * somar na aplicacao e gravar de volta. Ele passa em qualquer teste sequencial
 * e perde movimento assim que dois chegam juntos - em producao, no dia de
 * movimento alto, e sem nada acusar.
 */
describe("criterio de saida: o saldo nunca discorda do livro", () => {
  let admin: Database;
  let empresa: string;
  let deposito: string;
  let produto: string;
  const usuario = uuidv7();

  beforeAll(async () => {
    admin = await bancoAdmin();
  });
  afterAll(fecharBancos);

  beforeEach(async () => {
    await limparTudo(admin);
    const [criada] = await admin
      .insert(companies)
      .values({ legalName: "Mercado Teste Ltda", document: "11111111000111" })
      .returning();
    empresa = criada!.id;

    const [filial] = await admin
      .insert(branches)
      .values({ companyId: empresa, code: "001", name: "Matriz", isHeadquarters: true })
      .returning();

    deposito = uuidv7();
    await admin.insert(warehouses).values({
      id: deposito,
      companyId: empresa,
      branchId: filial!.id,
      code: "CD",
      name: "Centro de distribuição",
      isDefault: true,
      isActive: true,
      // Politica de saldo negativo LIGADA de proposito: o que este arquivo
      // prova e a identidade aritmetica - saldo igual a soma do livro -, e ela
      // vale para qualquer sequencia de movimentos, inclusive as que passam
      // pelo zero. Com a politica bloqueando, o teste sortearia sequencias que
      // o banco recusa e passaria a medir a politica, e nao a identidade.
      // Que a politica bloqueia esta provado em `politica.test.ts`.
      allowNegative: true,
    });

    // Unidade e produto direto nas tabelas do Cadastros: aqui o que se prova e
    // a aritmetica do estoque, e passar pela API do outro modulo so
    // acrescentaria uma peca que pode falhar por outro motivo.
    const unidade = uuidv7();
    await admin.execute(sql`
      INSERT INTO registry_units (id, company_id, code, name, decimals)
      VALUES (${unidade}, ${empresa}, 'UN', 'Unidade', 0)
    `);

    produto = uuidv7();
    await admin.execute(sql`
      INSERT INTO registry_products (id, company_id, sku, name, unit_id, search_text)
      VALUES (${produto}, ${empresa}, 'TESTE-1', 'Produto de teste', ${unidade}, 'produto de teste')
    `);
  });

  /** A soma do livro, feita pelo banco - a mesma conta da reconciliacao. */
  async function somaDoLivro(): Promise<string> {
    const { rows } = await admin.execute<{ soma: string | null }>(sql`
      SELECT SUM(CASE WHEN kind IN ('in', 'adjust_in', 'transfer_in')
                      THEN quantity ELSE -quantity END) AS soma
      FROM inventory_moves
      WHERE company_id = ${empresa} AND warehouse_id = ${deposito} AND product_id = ${produto}
    `);
    return rows[0]?.soma ?? "0";
  }

  async function saldoMaterializado(): Promise<string> {
    const [linha] = await admin
      .select({ quantity: balances.quantity })
      .from(balances)
      .where(and(eq(balances.companyId, empresa), eq(balances.productId, produto)))
      .limit(1);
    return linha?.quantity ?? "0";
  }

  it("uma sequencia qualquer de movimentos deixa saldo igual a soma", async () => {
    // Propriedade, e nao exemplo: a cada execucao os movimentos sao outros.
    // Trinta sequencias de ate quinze movimentos cobrem bem mais casos do que
    // uma lista escrita a mao, e nenhum deles foi escolhido por quem escreveu o
    // codigo - que e o ponto.
    for (let rodada = 0; rodada < 30; rodada += 1) {
      await limparCenario();
      const quantos = 1 + randomInt(15);
      for (let i = 0; i < quantos; i += 1) {
        await lancar(sorteioDeTipo(), String(1 + randomInt(50)));
      }
      expect(Number(await saldoMaterializado())).toBe(Number(await somaDoLivro()));
    }
  });

  it("cem lancamentos SIMULTANEOS, por conexoes diferentes, tambem fecham", async () => {
    // O caso que so aparece com concorrencia de verdade: ler-somar-gravar
    // perderia lancamentos aqui, e a diferenca seria silenciosa. Conexoes
    // separadas porque uma transacao por conexao e o que serializa no bloqueio
    // da linha de saldo - `Promise.all` sobre a MESMA conexao apenas enfileira.
    const CONCORRENTES = 10;
    const POR_CONEXAO = 10;

    const conexoes = Array.from({ length: CONCORRENTES }, () => createPool(urlDoApp(), 1));
    try {
      await Promise.all(
        conexoes.map(async (pool) => {
          const db = createDatabase(pool);
          for (let i = 0; i < POR_CONEXAO; i += 1) {
            // O MESMO caminho da producao: `withTenantTransaction` abre a
            // transacao e publica o escopo com `SET LOCAL`, que e o que a
            // policy de RLS le.
            await withTenantTransaction(
              db,
              empresa,
              (tx) =>
                tx.insert(moves).values({
                  id: uuidv7(),
                  companyId: empresa,
                  warehouseId: deposito,
                  productId: produto,
                  kind: "in",
                  quantity: "1",
                  occurredAt: new Date(),
                  createdAt: new Date(),
                }),
              usuario,
            );
          }
        }),
      );
    } finally {
      await Promise.all(conexoes.map((p) => p.end()));
    }

    const esperado = CONCORRENTES * POR_CONEXAO;
    expect(Number(await somaDoLivro())).toBe(esperado);
    expect(Number(await saldoMaterializado())).toBe(esperado);
  });

  it("entradas e saidas simultaneas no mesmo produto fecham em zero", async () => {
    // O caso mais cruel: metade somando e metade subtraindo ao mesmo tempo. Uma
    // atualizacao perdida aqui deixa o saldo POSITIVO ou negativo, e ninguem
    // consegue dizer qual movimento faltou.
    await lancar("in", "500");

    const pares = 12;
    const conexoes = Array.from({ length: pares * 2 }, () => createPool(urlDoApp(), 1));
    try {
      await Promise.all(
        conexoes.map(async (pool, indice) => {
          const db = createDatabase(pool);
          await withTenantTransaction(
            db,
            empresa,
            (tx) =>
              tx.insert(moves).values({
                id: uuidv7(),
                companyId: empresa,
                warehouseId: deposito,
                productId: produto,
                kind: indice % 2 === 0 ? "in" : "out",
                quantity: "7",
                occurredAt: new Date(),
                createdAt: new Date(),
              }),
            usuario,
          );
        }),
      );
    } finally {
      await Promise.all(conexoes.map((p) => p.end()));
    }

    expect(Number(await saldoMaterializado())).toBe(500);
    expect(Number(await somaDoLivro())).toBe(500);
  });

  it("a correcao da reconciliacao nao grava soma velha por cima de movimento novo", async () => {
    // A corrida que a reconciliacao tinha: ela somava o livro, e so DEPOIS
    // gravava a soma no saldo. Um movimento confirmado no meio aplicava o
    // proprio delta, e a gravacao de numero velho o apagava - o movimento
    // ficava no livro sem efeito no saldo, e a proxima execucao acusava a
    // mesma divergencia que esta acabara de "corrigir".
    //
    // Deterministico, e nao sorteado: uma conexao segura o movimento aberto
    // (o gatilho ja travou a linha de saldo) enquanto a reconciliacao roda, e
    // o teste so o confirma quando ve a reconciliacao ESPERANDO pela trava.
    await lancar("in", "10");
    await admin.execute(sql`
      UPDATE inventory_balances SET quantity = 999
       WHERE company_id = ${empresa} AND product_id = ${produto}
    `);

    const conexaoDoMovimento = createPool(urlDoApp(), 1);
    const conexaoDaRotina = createPool(urlDoApp(), 1);
    try {
      let confirmar!: () => void;
      const segurando = new Promise<void>((resolver) => (confirmar = resolver));
      let gravou!: () => void;
      const gravado = new Promise<void>((resolver) => (gravou = resolver));

      const movimento = withTenantTransaction(
        createDatabase(conexaoDoMovimento),
        empresa,
        async (tx) => {
          await tx.insert(moves).values({
            id: uuidv7(),
            companyId: empresa,
            warehouseId: deposito,
            productId: produto,
            kind: "in",
            quantity: "3",
            occurredAt: new Date(),
            createdAt: new Date(),
          });
          gravou();
          await segurando;
        },
        usuario,
      );
      await gravado;

      // A porta de produtos nao participa da reconciliacao; se passar a
      // participar, o teste quer saber.
      const semCatalogo = {} as CatalogoDeProdutos;
      const saldos = new SaldosService(createDatabase(conexaoDaRotina), semCatalogo);
      const rotina = saldos.reconciliar({ companyId: empresa, userId: usuario }, true);

      await ateAlguemEsperarPorTrava();
      confirmar();
      await movimento;
      const relatorio = await rotina;

      expect(relatorio.corrigidos).toBe(1);
      expect(relatorio.divergentes[0]?.saldoMaterializado).toBe("999.000000");
    } finally {
      await conexaoDoMovimento.end();
      await conexaoDaRotina.end();
    }

    expect(Number(await somaDoLivro())).toBe(13);
    expect(Number(await saldoMaterializado())).toBe(13);
  });

  /**
   * Espera ate alguma sessao deste banco estar parada numa trava de linha.
   *
   * E o que torna a corrida acima deterministica: sem isto, o teste
   * confirmaria o movimento antes de a reconciliacao chegar na escrita, e
   * passaria nos dois codigos - o certo e o errado.
   */
  async function ateAlguemEsperarPorTrava(): Promise<void> {
    for (let tentativa = 0; tentativa < 200; tentativa += 1) {
      const { rows } = await admin.execute<{ esperando: number }>(sql`
        SELECT count(*)::int AS esperando FROM pg_stat_activity
         WHERE datname = current_database() AND wait_event_type = 'Lock'
      `);
      if ((rows[0]?.esperando ?? 0) > 0) return;
      await new Promise((resolver) => setTimeout(resolver, 25));
    }
    throw new Error("a reconciliacao nunca chegou a esperar pela trava do saldo");
  }

  it("o custo medio acompanha o que entrou, e a saida nao o move", async () => {
    // Media ponderada: 10 a R$ 2,00 e 10 a R$ 4,00 dao R$ 3,00. A saida consome
    // a media e NAO a altera - se alterasse, vender barato baratearia o estoque
    // que sobrou, e o custo do inventario derreteria a cada venda.
    await lancar("in", "10", "2.00");
    await lancar("in", "10", "4.00");
    expect(Number(await custoMedio())).toBeCloseTo(3, 6);

    await lancar("out", "15");
    expect(Number(await custoMedio())).toBeCloseTo(3, 6);
    expect(Number(await saldoMaterializado())).toBe(5);
  });

  it("entrada SEM custo nao puxa a media para zero", async () => {
    // O modo de falha que este caso impede: um custo em branco entrando na
    // media como zero, e o custo do estoque inteiro se perdendo de uma vez.
    await lancar("in", "10", "5.00");
    await lancar("in", "10");
    expect(Number(await custoMedio())).toBeCloseTo(5, 6);
  });

  it("o livro nao aceita UPDATE nem DELETE - nem pelo dono do banco", async () => {
    // Append-only garantido pelo BANCO, e nao por disciplina de quem escreve o
    // codigo. Um `UPDATE` numa linha passada mudaria o saldo sem deixar rastro,
    // e a auditoria do estoque perderia o unico documento que ela tem.
    const id = await lancar("in", "10");

    // A mensagem do banco vem uma camada abaixo: o Drizzle embrulha a falha
    // numa mensagem sobre a CONSULTA e guarda o erro do driver em `cause`.
    // Conferir so o embrulho passaria verde com qualquer erro de SQL.
    expect(
      await motivoDaRecusa(
        admin.execute(sql`UPDATE inventory_moves SET quantity = 999 WHERE id = ${id}`),
      ),
    ).toMatch(/append-only/i);

    expect(
      await motivoDaRecusa(admin.execute(sql`DELETE FROM inventory_moves WHERE id = ${id}`)),
    ).toMatch(/append-only/i);

    expect(Number(await saldoMaterializado())).toBe(10);
  });

  /** O motivo REAL de uma recusa do banco, seguindo a cadeia de `cause`. */
  async function motivoDaRecusa(promessa: Promise<unknown>): Promise<string> {
    try {
      await promessa;
      return "a operacao NAO foi recusada";
    } catch (erro) {
      const partes: string[] = [];
      let atual: unknown = erro;
      while (atual instanceof Error) {
        partes.push(atual.message);
        atual = atual.cause;
      }
      return partes.join(" | ");
    }
  }

  async function custoMedio(): Promise<string> {
    const [linha] = await admin
      .select({ averageCost: balances.averageCost })
      .from(balances)
      .where(and(eq(balances.companyId, empresa), eq(balances.productId, produto)))
      .limit(1);
    return linha?.averageCost ?? "0";
  }

  /** Um movimento, pelo dono do banco: o cenario e o que importa aqui. */
  async function lancar(kind: string, quantidade: string, custo?: string): Promise<string> {
    const id = uuidv7();
    await admin.insert(moves).values({
      id,
      companyId: empresa,
      warehouseId: deposito,
      productId: produto,
      kind,
      quantity: quantidade,
      unitCost: custo ?? null,
      occurredAt: new Date(),
      createdAt: new Date(),
      createdBy: usuario,
    });
    return id;
  }

  /** Sorteia um tipo, com peso: entra mais do que sai, como num estoque real. */
  function sorteioDeTipo(): string {
    const tipos = ["in", "in", "in", "adjust_in", "out", "out", "adjust_out", "transfer_out"];
    return tipos[randomInt(tipos.length)]!;
  }

  /** Zera apenas o livro e o saldo, preservando empresa, deposito e produto. */
  async function limparCenario(): Promise<void> {
    await admin.execute(sql`DELETE FROM inventory_balances WHERE company_id = ${empresa}`);
    await admin.execute(sql`ALTER TABLE inventory_moves DISABLE TRIGGER livro_imutavel`);
    await admin.execute(sql`DELETE FROM inventory_moves WHERE company_id = ${empresa}`);
    await admin.execute(sql`ALTER TABLE inventory_moves ENABLE TRIGGER livro_imutavel`);
  }
});
