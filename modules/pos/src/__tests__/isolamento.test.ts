import { eq, sql } from "drizzle-orm";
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
import { cashMovements, payments, sessions, terminals } from "../schema/index.js";
import { bancoAdmin, bancoApp, fecharBancos, limparTudo, urlDoApp } from "./support.js";

/**
 * As barreiras nas tabelas do PDV, e as tres que so este modulo tem.
 *
 * Alem do isolamento multiempresa, o caixa depende de garantias que nao sao
 * sobre escopo e sim sobre a INTEGRIDADE DO TURNO:
 *
 *   1. Uma sessao aberta por terminal - senao as vendas se dividem entre duas
 *      gavetas do mesmo caixa e nenhuma fecha.
 *   2. Gaveta fechada nao recebe mais nada - senao o numero que o operador
 *      conferiu deixa de ser o numero que o sistema mostra.
 *   3. O lancamento e imutavel - senao alguem muda um numero ja assinado.
 *
 * As tres estao no BANCO, e nao so na aplicacao. Um teste que passasse pela
 * aplicacao nao provaria nenhuma delas.
 */
describe("isolamento e integridade do turno", () => {
  let admin: Database;
  let db: Database;
  let acme: string;
  let globex: string;
  let cenarioAcme: Cenario;
  let cenarioGlobex: Cenario;
  const usuario = uuidv7();

  interface Cenario {
    filial: string;
    deposito: string;
    terminal: string;
    produto: string;
    cliente: string;
  }

  beforeAll(async () => {
    admin = await bancoAdmin();
    db = await bancoApp();
  });
  afterAll(fecharBancos);

  beforeEach(async () => {
    await limparTudo(admin);
    const criadas = await admin
      .insert(companies)
      .values([
        { legalName: "Acme Ltda", document: "11111111000111" },
        { legalName: "Globex S/A", document: "22222222000122" },
      ])
      .returning();
    acme = criadas[0]!.id;
    globex = criadas[1]!.id;
    cenarioAcme = await montarEmpresa(acme, "Acme");
    cenarioGlobex = await montarEmpresa(globex, "Globex");
  });

  it("a sessão de uma empresa não aparece para a outra", async () => {
    await abrirSessao(acme, cenarioAcme);

    const daGlobex = await withTenantTransaction(
      db,
      globex,
      (tx) => tx.select().from(sessions),
      usuario,
    );
    expect(daGlobex).toHaveLength(0);
    const daAcme = await withTenantTransaction(
      db,
      acme,
      (tx) => tx.select().from(sessions),
      usuario,
    );
    expect(daAcme).toHaveLength(1);
  });

  it("sem escopo publicado, a leitura devolve VAZIO - e não tudo", async () => {
    await abrirSessao(acme, cenarioAcme);
    expect(await db.select().from(sessions)).toHaveLength(0);
    expect(await db.select().from(cashMovements)).toHaveLength(0);
    expect(await db.select().from(payments)).toHaveLength(0);
  });

  it("um terminal NÃO pode apontar para o depósito ou a filial de outra empresa", async () => {
    // A chave estrangeira comum garantiria que o deposito existe; nao que ele e
    // da mesma empresa. A linha estaria no escopo certo, e a RLS nao teria nada
    // a reclamar.
    await expect(
      admin.insert(terminals).values({
        id: uuidv7(),
        companyId: acme,
        branchId: cenarioAcme.filial,
        code: "CX2",
        name: "Caixa 2",
        warehouseId: cenarioGlobex.deposito,
        isActive: true,
      }),
    ).rejects.toThrow();

    await expect(
      admin.insert(terminals).values({
        id: uuidv7(),
        companyId: acme,
        branchId: cenarioGlobex.filial,
        code: "CX3",
        name: "Caixa 3",
        isActive: true,
      }),
    ).rejects.toThrow();
  });

  describe("uma sessão aberta por terminal", () => {
    it("a segunda abertura no mesmo terminal é recusada pelo BANCO", async () => {
      // Dois cliques simultaneos leriam os dois "nao ha sessao aberta". A partir
      // dali as vendas se dividiriam entre duas gavetas do mesmo caixa, e
      // nenhuma das duas fecharia.
      await abrirSessao(acme, cenarioAcme);
      await expect(abrirSessao(acme, cenarioAcme)).rejects.toThrow();
    });

    it("mas o mesmo terminal abre de novo depois de fechar", async () => {
      const primeira = await abrirSessao(acme, cenarioAcme);
      await fecharSessao(primeira);
      await expect(abrirSessao(acme, cenarioAcme)).resolves.toBeDefined();
    });

    it("e dois terminais abrem ao mesmo tempo", async () => {
      // A restricao e por TERMINAL, e nao por filial: duas gavetas no mesmo
      // balcao sao dois caixas.
      const outro = uuidv7();
      await admin.insert(terminals).values({
        id: outro,
        companyId: acme,
        branchId: cenarioAcme.filial,
        code: "CX2",
        name: "Caixa 2",
        warehouseId: cenarioAcme.deposito,
        isActive: true,
      });
      await abrirSessao(acme, cenarioAcme);
      await expect(abrirSessao(acme, { ...cenarioAcme, terminal: outro })).resolves.toBeDefined();
    });
  });

  describe("a gaveta fechada não recebe mais nada", () => {
    it("recusa sangria em sessão fechada", async () => {
      // Uma venda ou sangria atrasada mudaria o esperado de um turno cuja
      // diferenca ja foi apurada e assinada.
      const sessao = await abrirSessao(acme, cenarioAcme);
      await fecharSessao(sessao);
      // A mensagem do gatilho vem na CAUSA: o drizzle embrulha o erro do driver
      // num "Failed query", e conferir so a de fora aceitaria qualquer falha -
      // uma chave estrangeira, um tipo errado - como se fosse a barreira.
      await expect(sangrar(acme, sessao, "50")).rejects.toThrow();
      expect(await motivoDaFalha(sangrar(acme, sessao, "50"))).toMatch(/nao esta aberta/);
    });

    it("recusa pagamento em sessão fechada", async () => {
      const sessao = await abrirSessao(acme, cenarioAcme);
      const venda = await criarVenda(acme, cenarioAcme);
      await fecharSessao(sessao);
      expect(await motivoDaFalha(pagar(acme, sessao, venda, "cash", "10"))).toMatch(
        /nao esta aberta/,
      );
    });

    it("aceita enquanto está aberta", async () => {
      const sessao = await abrirSessao(acme, cenarioAcme);
      await expect(sangrar(acme, sessao, "50")).resolves.toBeDefined();
    });
  });

  /**
   * A corrida entre pagar e fechar - e por que ela precisa do BANCO.
   *
   * O fechamento trava a sessao com `FOR UPDATE`, soma os pagamentos e grava o
   * esperado. Um pagamento que chegue nesse intervalo lia `status = 'open'` com
   * `SELECT` simples - que nao espera pelo `FOR UPDATE` - e entrava. O dinheiro
   * ficava na gaveta e fora da conta, e a diferenca que o operador assina
   * acusava uma sobra que ninguem explica.
   *
   * A migration 0003 fez o gatilho ler `FOR SHARE`. Este caso exercita as duas
   * conexoes de verdade: na mesma conexao, duas transacoes apenas se enfileiram
   * e nada seria provado.
   */
  /**
   * Espera o INSERT ficar de fato BLOQUEADO, em vez de dormir um numero magico.
   *
   * O que este caso precisa provar e que o gatilho ESPERA pela trava do
   * fechamento. Um `setTimeout` fixo nao prova isso: se a maquina estiver
   * lenta, o tempo acaba antes de o INSERT sequer sair, e o teste passa a
   * medir a carga do CI. Aqui a condicao e observada no proprio PostgreSQL -
   * ha uma conexao esperando por `Lock` na consulta que toca a tabela.
   *
   * Se o bloqueio NAO acontecer, falha dizendo isso: seguir em frente
   * produziria um verde que nao testou a janela nenhuma.
   */
  async function esperarBloqueadoEm(tabela: string, limiteMs = 10_000): Promise<void> {
    const limite = Date.now() + limiteMs;
    while (Date.now() < limite) {
      const { rows } = await admin.execute<{ total: string }>(sql`
        SELECT count(*)::text AS total
        FROM pg_stat_activity
        WHERE datname = current_database()
          AND wait_event_type = 'Lock'
          AND query ILIKE ${`%${tabela}%`}
      `);
      if (Number(rows[0]?.total ?? "0") > 0) return;
      await new Promise((r) => setTimeout(r, 25));
    }
    throw new Error(
      `Nada ficou bloqueado em "${tabela}" em ${limiteMs} ms. ` +
        "Sem o bloqueio, este caso nao exercita a janela que ele existe para cobrir.",
    );
  }

  describe("pagar e fechar ao mesmo tempo", () => {
    it("o pagamento espera o fechamento, e é recusado", async () => {
      const sessao = await abrirSessao(acme, cenarioAcme);
      const venda = await criarVenda(acme, cenarioAcme);

      const poolQueFecha = createPool(urlDoApp(), 2);
      const poolQuePaga = createPool(urlDoApp(), 2);
      try {
        const queFecha = createDatabase(poolQueFecha);
        const quePaga = createDatabase(poolQuePaga);

        // Abre o fechamento e SEGURA a transacao: trava a sessao com
        // `FOR UPDATE` e ainda nao commitou, que e exatamente a janela.
        //
        // Os dois portoes abaixo existem porque a JANELA precisa ser montada, e
        // nao esperada. A primeira versao disparava as duas transacoes e dormia
        // 250 ms; sob carga o pagamento chegava ao gatilho ANTES de o
        // fechamento pegar o `FOR UPDATE`, lia `open` legitimamente, entrava, e
        // o caso reprovava sem que nada estivesse errado no produto - foi assim
        // que ele quebrou no CI depois de passar aqui. Um teste de concorrencia
        // que depende de quem chega primeiro nao testa concorrencia: testa a
        // carga da maquina.
        let travou!: () => void;
        const travado = new Promise<void>((resolve) => {
          travou = resolve;
        });
        let liberar!: () => void;
        const portao = new Promise<void>((resolve) => {
          liberar = resolve;
        });

        const fechamento = withTenantTransaction(
          queFecha,
          acme,
          async (tx) => {
            await tx.execute(sql`SELECT status FROM pos_sessions WHERE id = ${sessao} FOR UPDATE`);
            travou();
            await portao;
            await tx.execute(sql`
              UPDATE pos_sessions
              SET status = 'closed', closed_at = now(),
                  counted_amount = 0, expected_amount = 0, difference_amount = 0
              WHERE id = ${sessao}
            `);
          },
          usuario,
        );

        // So depois de a trava estar NA MAO o pagamento tenta entrar.
        await travado;

        const pagamento = withTenantTransaction(
          quePaga,
          acme,
          async (tx) =>
            tx.execute(sql`
              INSERT INTO pos_payments
                (id, company_id, session_id, sale_id, method, amount, change_amount,
                 occurred_at, created_at)
              VALUES (${uuidv7()}, ${acme}, ${sessao}, ${venda}, 'cash', 10, 0,
                      now(), now())
            `),
          usuario,
        );

        await esperarBloqueadoEm("pos_payments");
        liberar();
        await fechamento;

        // Recusado, e nao aceito calado: o pagamento acordou depois do commit,
        // leu `closed` e caiu. Sem o `FOR SHARE`, ele teria lido `open` e
        // entrado numa sessao cujo esperado ja estava gravado.
        await expect(pagamento).rejects.toThrow();

        const { rows } = await admin.execute<{ total: string }>(
          sql`SELECT count(*)::text AS total FROM pos_payments WHERE session_id = ${sessao}`,
        );
        expect(rows[0]!.total).toBe("0");
      } finally {
        await Promise.all([poolQueFecha.end(), poolQuePaga.end()]);
      }
    });
  });

  describe("o lançamento é imutável", () => {
    it("sangria não muda nem some", async () => {
      const sessao = await abrirSessao(acme, cenarioAcme);
      const movimento = await sangrar(acme, sessao, "50");

      expect(
        await motivoDaFalha(
          admin.update(cashMovements).set({ amount: "10" }).where(eq(cashMovements.id, movimento)),
        ),
      ).toMatch(/conferencia do turno/);
      expect(
        await motivoDaFalha(admin.delete(cashMovements).where(eq(cashMovements.id, movimento))),
      ).toMatch(/conferencia do turno/);
    });

    it("pagamento também não", async () => {
      const sessao = await abrirSessao(acme, cenarioAcme);
      const venda = await criarVenda(acme, cenarioAcme);
      const pagamento = await pagar(acme, sessao, venda, "cash", "10");

      expect(
        await motivoDaFalha(
          admin.update(payments).set({ amount: "999" }).where(eq(payments.id, pagamento)),
        ),
      ).toMatch(/conferencia do turno/);
    });
  });

  describe("o que o banco recusa por definição", () => {
    it("sangria com valor negativo ou zero", async () => {
      const sessao = await abrirSessao(acme, cenarioAcme);
      await expect(sangrar(acme, sessao, "0")).rejects.toThrow();
      await expect(sangrar(acme, sessao, "-50")).rejects.toThrow();
    });

    it("troco em pagamento que não é dinheiro", async () => {
      // Um cartao com troco seria uma sangria silenciosa que nao aparece em
      // movimento nenhum.
      const sessao = await abrirSessao(acme, cenarioAcme);
      const venda = await criarVenda(acme, cenarioAcme);
      await expect(pagar(acme, sessao, venda, "debit", "50", "10")).rejects.toThrow();
      await expect(pagar(acme, sessao, venda, "cash", "50", "10")).resolves.toBeDefined();
    });

    it("uma sessão fechada sem a conferência apurada", async () => {
      // A migration 0002 fechou a metade que faltava: a leitura da sessao
      // fechada devolve o esperado e a diferenca GRAVADOS, e com a coluna
      // podendo ser nula a tela mostraria zero - que significa "bateu" - para
      // um turno cuja conferencia nao existe.
      const sessao = await abrirSessao(acme, cenarioAcme);
      await expect(
        admin.execute(sql`
          UPDATE pos_sessions
          SET status = 'closed', closed_at = now(), counted_amount = 100
          WHERE id = ${sessao}
        `),
      ).rejects.toThrow();
    });

    it("uma sessão fechada sem contagem", async () => {
      // Fechar sem conferir e o mesmo que nao ter fechado.
      const sessao = await abrirSessao(acme, cenarioAcme);
      await expect(
        admin
          .update(sessions)
          .set({ status: "closed", closedAt: new Date(), countedAmount: null })
          .where(eq(sessions.id, sessao)),
      ).rejects.toThrow();
    });

    it("um pagamento apontando para a venda de OUTRA empresa", async () => {
      const sessao = await abrirSessao(acme, cenarioAcme);
      const daGlobex = await criarVenda(globex, cenarioGlobex);
      await expect(pagar(acme, sessao, daGlobex, "cash", "10")).rejects.toThrow();
    });
  });

  /** A mensagem que o PostgreSQL de fato deu, por baixo do embrulho do drizzle. */
  async function motivoDaFalha(promessa: PromiseLike<unknown>): Promise<string> {
    try {
      await promessa;
      return "";
    } catch (erro) {
      const causa = (erro as { cause?: { message?: string } }).cause;
      return causa?.message ?? (erro as Error).message;
    }
  }

  async function abrirSessao(companyId: string, cenario: Cenario): Promise<string> {
    const id = uuidv7();
    await admin.insert(sessions).values({
      id,
      companyId,
      branchId: cenario.filial,
      terminalId: cenario.terminal,
      number: `CX-${id}`,
      openedBy: usuario,
      status: "open",
      openedAt: new Date(),
      openingAmount: "100",
    });
    return id;
  }

  async function fecharSessao(sessionId: string): Promise<void> {
    await admin
      .update(sessions)
      .set({
        status: "closed",
        closedAt: new Date(),
        closedBy: usuario,
        expectedAmount: "100",
        countedAmount: "100",
        differenceAmount: "0",
      })
      .where(eq(sessions.id, sessionId));
  }

  async function sangrar(companyId: string, sessionId: string, valor: string): Promise<string> {
    const id = uuidv7();
    await admin.insert(cashMovements).values({
      id,
      companyId,
      sessionId,
      kind: "withdrawal",
      amount: valor,
      reason: "Depósito no banco",
      occurredAt: new Date(),
      createdAt: new Date(),
    });
    return id;
  }

  async function pagar(
    companyId: string,
    sessionId: string,
    saleId: string,
    method: string,
    valor: string,
    troco = "0",
  ): Promise<string> {
    const id = uuidv7();
    await admin.insert(payments).values({
      id,
      companyId,
      sessionId,
      saleId,
      method,
      amount: valor,
      changeAmount: troco,
      occurredAt: new Date(),
      createdAt: new Date(),
    });
    return id;
  }

  /** Uma venda do modulo de VENDAS: o PDV nao guarda documento proprio. */
  async function criarVenda(companyId: string, cenario: Cenario): Promise<string> {
    const id = uuidv7();
    await admin.execute(sql`
      INSERT INTO sales_orders
        (id, company_id, branch_id, customer_id, status, items_total, discount, addition, freight, total, issued_at)
      VALUES
        (${id}, ${companyId}, ${cenario.filial}, ${cenario.cliente}, 'fulfilled', 100, 0, 0, 0, 100, now())
    `);
    return id;
  }

  async function montarEmpresa(companyId: string, nome: string): Promise<Cenario> {
    const [filial] = await admin
      .insert(branches)
      .values({ companyId, code: "001", name: `Matriz ${nome}`, isHeadquarters: true })
      .returning();

    const cliente = uuidv7();
    await admin.execute(sql`
      INSERT INTO registry_partners (id, company_id, roles, person_type, legal_name)
      VALUES (${cliente}, ${companyId}, ARRAY['customer']::text[], 'company', ${`Cliente ${nome}`})
    `);

    const unidade = uuidv7();
    await admin.execute(sql`
      INSERT INTO registry_units (id, company_id, code, name, decimals)
      VALUES (${unidade}, ${companyId}, 'UNT', 'Unidade', 0)
    `);
    const produto = uuidv7();
    await admin.execute(sql`
      INSERT INTO registry_products (id, company_id, sku, name, unit_id, search_text)
      VALUES (${produto}, ${companyId}, 'SKU-1', ${`Produto ${nome}`}, ${unidade}, 'produto')
    `);

    const deposito = uuidv7();
    await admin.execute(sql`
      INSERT INTO inventory_warehouses (id, company_id, branch_id, code, name, is_active)
      VALUES (${deposito}, ${companyId}, ${filial!.id}, 'DEP', ${`Deposito ${nome}`}, true)
    `);

    const terminal = uuidv7();
    await admin.insert(terminals).values({
      id: terminal,
      companyId,
      branchId: filial!.id,
      code: "CX1",
      name: "Caixa 1",
      warehouseId: deposito,
      isActive: true,
    });

    return { filial: filial!.id, deposito, terminal, produto, cliente };
  }
});
