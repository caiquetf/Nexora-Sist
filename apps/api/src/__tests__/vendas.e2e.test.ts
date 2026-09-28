import { branches, companyModules } from "@nexora/core";
import { sql } from "drizzle-orm";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createHarness, seedUser, type Harness } from "./app.harness";

const api = "/api/v1";

/**
 * O CRITERIO DE SAIDA da Fase 7.
 *
 * "O fluxo login -> cadastrar cliente -> cadastrar produto -> criar venda ->
 * baixar estoque -> registrar pagamento roda ponta a ponta."
 *
 * E o unico teste que prova que os tres modulos conversam: Vendas nao importa
 * Cadastros nem Estoque - fala com os dois por PORTAS, e quem as liga e a
 * aplicacao. Um fio solto ali nao aparece em nenhum teste de modulo.
 *
 * (O pagamento em si e da Fase 8; aqui o fluxo termina na baixa de estoque e no
 * valor a receber calculado, que e o que existe hoje.)
 */
describe("vendas, de ponta a ponta", () => {
  let h: Harness;
  let auth: string;
  let companyId: string;
  let branchId: string;
  let cliente: string;
  let produto: string;
  let deposito: string;

  beforeAll(async () => {
    h = await createHarness();
  });
  afterAll(() => h.close());

  beforeEach(async () => {
    await h.reset();
    const user = await seedUser(h.db, { role: "owner" });
    companyId = user.companyId;

    const [filial] = await h.db
      .insert(branches)
      .values({ companyId, code: "001", name: "Matriz", isHeadquarters: true })
      .returning();
    branchId = filial!.id;

    const { body } = await request(h.app.getHttpServer())
      .post(`${api}/auth/login`)
      .send({ email: user.email, password: user.password })
      .expect(200);
    auth = `Bearer ${body.accessToken}`;

    for (const moduleId of ["registry", "inventory", "sales"]) {
      await h.db.insert(companyModules).values({
        companyId,
        moduleId,
        isActive: true,
        activatedAt: new Date(),
      });
    }
  });

  /** O cenario do criterio: cliente, produto com preco, deposito com saldo. */
  async function prepararCatalogo(): Promise<void> {
    const parceiro = await request(h.app.getHttpServer())
      .post(`${api}/registry/partners`)
      .set("Authorization", auth)
      .send({
        roles: ["customer"],
        personType: "company",
        legalName: "Padaria Central LTDA",
        document: "11222333000181",
      })
      .expect(201);
    cliente = parceiro.body.id;

    const unidade = await request(h.app.getHttpServer())
      .post(`${api}/registry/units`)
      .set("Authorization", auth)
      .send({ code: "UN", name: "Unidade", decimals: 0 })
      .expect(201);

    const item = await request(h.app.getHttpServer())
      .post(`${api}/registry/products`)
      .set("Authorization", auth)
      .send({ sku: "ARR-005", name: "Arroz 5kg", unitId: unidade.body.id, salePrice: "27.90" })
      .expect(201);
    produto = item.body.id;

    const cd = await request(h.app.getHttpServer())
      .post(`${api}/inventory/warehouses`)
      .set("Authorization", auth)
      .send({ branchId, code: "CD", name: "Central", isDefault: true })
      .expect(201);
    deposito = cd.body.id;

    await request(h.app.getHttpServer())
      .post(`${api}/inventory/moves`)
      .set("Authorization", auth)
      .send({
        warehouseId: deposito,
        productId: produto,
        kind: "in",
        quantity: "100",
        unitCost: "21.10",
      })
      .expect(201);
  }

  const criarVenda = (corpo: Record<string, unknown> = {}) =>
    request(h.app.getHttpServer())
      .post(`${api}/sales/orders`)
      .set("Authorization", auth)
      .send({
        branchId,
        customerId: cliente,
        warehouseId: deposito,
        items: [{ productId: produto, quantity: "3" }],
        ...corpo,
      });

  const mover = (id: string, to: string, reason?: string) =>
    request(h.app.getHttpServer())
      .post(`${api}/sales/orders/${id}/transitions`)
      .set("Authorization", auth)
      .send({ to, ...(reason ? { reason } : {}) });

  const saldo = async (): Promise<string> => {
    const res = await request(h.app.getHttpServer())
      .get(`${api}/inventory/balances?productId=${produto}`)
      .set("Authorization", auth)
      .expect(200);
    return res.body.items[0]?.quantity ?? "0";
  };

  it("o fluxo inteiro: cliente, produto, venda, baixa de estoque", async () => {
    await prepararCatalogo();

    // Orcamento: nasce com numero proprio e NAO promete nada.
    const orcamento = await criarVenda().expect(201);
    expect(orcamento.body.status).toBe("quote");
    expect(orcamento.body.quoteNumber).toMatch(/^ORC/);
    expect(orcamento.body.orderNumber).toBeNull();
    // Preco de tabela congelado no documento.
    expect(orcamento.body.items[0].unitPrice).toBe("27.900000");
    expect(orcamento.body.total).toBe("83.700000");
    expect(await saldo()).toBe("100.000000");

    // Pedido: o cliente aceitou. Numero de pedido emitido, e a mercadoria fica
    // RESERVADA - mas ainda nao saiu.
    const pedido = await mover(orcamento.body.id, "confirmed").expect(201);
    expect(pedido.body.orderNumber).toMatch(/^PED/);
    expect(await saldo()).toBe("100.000000");

    const reservado = await request(h.app.getHttpServer())
      .get(`${api}/sales/products/${produto}/reserved`)
      .set("Authorization", auth)
      .expect(200);
    expect(Number(reservado.body.reserved)).toBe(3);

    // Venda: saiu. Agora sim o estoque baixa - pela PORTA, com a venda como
    // documento de origem no historico do produto.
    const venda = await mover(orcamento.body.id, "fulfilled").expect(201);
    expect(venda.body.status).toBe("fulfilled");
    expect(await saldo()).toBe("97.000000");

    const historico = await request(h.app.getHttpServer())
      .get(`${api}/inventory/products/${produto}/history`)
      .set("Authorization", auth)
      .expect(200);
    expect(historico.body[0].kind).toBe("out");
    expect(historico.body[0].origin).toBe("sale");

    // E o documento guarda a trilha do que aconteceu, na ordem.
    expect(venda.body.eventos.map((e: { toStatus: string }) => e.toStatus)).toEqual([
      "quote",
      "confirmed",
      "fulfilled",
    ]);
  });

  it("a devolucao estorna a baixa, e NAO apaga a venda", async () => {
    await prepararCatalogo();
    const criada = await criarVenda().expect(201);
    await mover(criada.body.id, "confirmed").expect(201);
    await mover(criada.body.id, "fulfilled").expect(201);
    expect(await saldo()).toBe("97.000000");

    const devolvida = await mover(criada.body.id, "returned", "cliente desistiu").expect(201);
    expect(devolvida.body.status).toBe("returned");
    expect(await saldo()).toBe("100.000000");

    // A venda continua no historico: apagar perderia o registro de que ela
    // aconteceu - e de que voltou, que e o que se quer saber depois.
    const lista = await request(h.app.getHttpServer())
      .get(`${api}/sales/orders`)
      .set("Authorization", auth)
      .expect(200);
    expect(lista.body.items).toHaveLength(1);
    expect(lista.body.items[0].status).toBe("returned");
  });

  describe("as transicoes que a tabela recusa", () => {
    it("orcamento nao vira venda direto: saltaria a reserva", async () => {
      await prepararCatalogo();
      const criada = await criarVenda().expect(201);
      const res = await mover(criada.body.id, "fulfilled").expect(400);
      expect(res.body.message).toMatch(/não pode ir para/i);
      expect(await saldo()).toBe("100.000000");
    });

    it("o que ja saiu nao se cancela - so se devolve", async () => {
      await prepararCatalogo();
      const criada = await criarVenda().expect(201);
      await mover(criada.body.id, "confirmed").expect(201);
      await mover(criada.body.id, "fulfilled").expect(201);
      await mover(criada.body.id, "cancelled").expect(400);
    });

    it("documento fechado nao reabre", async () => {
      await prepararCatalogo();
      const criada = await criarVenda().expect(201);
      await mover(criada.body.id, "cancelled", "cliente sumiu").expect(201);
      await mover(criada.body.id, "confirmed").expect(400);
    });
  });

  describe("edicao", () => {
    it("so o orcamento aceita edicao", async () => {
      await prepararCatalogo();
      const criada = await criarVenda().expect(201);

      const editada = await request(h.app.getHttpServer())
        .put(`${api}/sales/orders/${criada.body.id}`)
        .set("Authorization", auth)
        .send({
          branchId,
          customerId: cliente,
          warehouseId: deposito,
          items: [{ productId: produto, quantity: "5" }],
        })
        .expect(200);
      expect(editada.body.total).toBe("139.500000");

      await mover(criada.body.id, "confirmed").expect(201);
      const recusada = await request(h.app.getHttpServer())
        .put(`${api}/sales/orders/${criada.body.id}`)
        .set("Authorization", auth)
        .send({
          branchId,
          customerId: cliente,
          warehouseId: deposito,
          items: [{ productId: produto, quantity: "9" }],
        })
        .expect(400);
      expect(recusada.body.message).toMatch(/orçamento aceita edição/i);
    });
  });

  /**
   * DOIS CLIQUES EM "CONCLUIR" NAO BAIXAM DUAS VEZES.
   *
   * A marca `stock_applied_at` era gravada DEPOIS da porta do Estoque, numa
   * transacao separada. Entre soltar a trava e marcar cabia uma requisicao
   * inteira, e a "retomada" - que existe para consertar baixa recusada - a
   * deixava passar de proposito. Uma venda de 3 tirava 6 do estoque.
   *
   * Disparadas JUNTAS, e nao em sequencia: em sequencia a segunda sempre
   * encontraria a marca gravada, e o teste passaria com o defeito presente.
   */
  it("duas conclusões simultâneas baixam o estoque uma vez só", async () => {
    await prepararCatalogo();
    const venda = await criarVenda().expect(201);
    await mover(venda.body.id, "confirmed").expect(201);

    const respostas = await Promise.all([
      mover(venda.body.id, "fulfilled"),
      mover(venda.body.id, "fulfilled"),
      mover(venda.body.id, "fulfilled"),
    ]);

    // Pelo menos uma concluiu. As outras podem ter sido recusadas pela
    // tabela de transicoes - o que NAO pode e o estoque ter saido mais de uma
    // vez.
    expect(respostas.some((r) => r.status === 201)).toBe(true);
    expect(await saldo()).toBe("97.000000");
  });

  it("a paginação não repete nem perde documento emitido no mesmo instante", async () => {
    // Ordenar so pela emissao deixava o EMPATE sem ordem definida: cada
    // pagina e uma consulta nova, o PostgreSQL resolve o empate como achar
    // melhor em cada uma, e o mesmo orcamento aparecia em duas paginas
    // enquanto outro nao aparecia em nenhuma. Empate acontece de verdade -
    // importacao em lote, integracao que manda varios na mesma transacao.
    await prepararCatalogo();
    const criados: string[] = [];
    for (let i = 0; i < 23; i += 1) criados.push((await criarVenda().expect(201)).body.id);
    await h.db.execute(
      sql`UPDATE sales_orders SET issued_at = '2026-09-01T12:00:00Z' WHERE company_id = ${companyId}`,
    );

    const vistos: string[] = [];
    for (let pagina = 1; pagina <= 5; pagina += 1) {
      const res = await request(h.app.getHttpServer())
        .get(`${api}/sales/orders?pageSize=5&page=${pagina}`)
        .set("Authorization", auth)
        .expect(200);
      vistos.push(...res.body.items.map((v: { id: string }) => v.id));
    }
    expect(vistos).toHaveLength(23);
    expect(new Set(vistos)).toEqual(new Set(criados));
  });

  describe("estoque e venda", () => {
    it("sem saldo, concluir a venda e RECUSADO pelo estoque", async () => {
      await prepararCatalogo();
      const criada = await criarVenda({ items: [{ productId: produto, quantity: "500" }] }).expect(
        201,
      );
      await mover(criada.body.id, "confirmed").expect(201);
      // A politica do deposito bloqueia negativo: a venda nao tira do sistema o
      // que a empresa nao tem.
      await mover(criada.body.id, "fulfilled").expect(409);
    });

    it("concluir sem escolher deposito e recusado antes de mexer em nada", async () => {
      await prepararCatalogo();
      const criada = await criarVenda({ warehouseId: undefined }).expect(201);
      await mover(criada.body.id, "confirmed").expect(201);
      const res = await mover(criada.body.id, "fulfilled").expect(400);
      expect(res.body.message).toMatch(/depósito/i);
    });
  });

  describe("as regras do documento", () => {
    it("orcamento sem item nao e proposta", async () => {
      await prepararCatalogo();
      await criarVenda({ items: [] }).expect(400);
    });

    it("fornecedor que nao e cliente nao recebe venda", async () => {
      // Vender para um cadastro que existe apenas como fornecedor e quase
      // sempre o parceiro errado escolhido numa lista.
      await prepararCatalogo();
      const fornecedor = await request(h.app.getHttpServer())
        .post(`${api}/registry/partners`)
        .set("Authorization", auth)
        .send({
          roles: ["supplier"],
          personType: "company",
          legalName: "Distribuidora Sul SA",
          document: "44555666000181",
        })
        .expect(201);

      await criarVenda({ customerId: fornecedor.body.id }).expect(404);
    });

    it("produto sem preco exige preco no item", async () => {
      // Vender sem preco produziria um documento de valor zero que passa
      // despercebido ate a cobranca.
      await prepararCatalogo();
      const unidade = await request(h.app.getHttpServer())
        .get(`${api}/registry/units`)
        .set("Authorization", auth)
        .expect(200);
      const semPreco = await request(h.app.getHttpServer())
        .post(`${api}/registry/products`)
        .set("Authorization", auth)
        .send({ sku: "SEM-PRECO", name: "Sem preço", unitId: unidade.body[0].id })
        .expect(201);

      const res = await criarVenda({
        items: [{ productId: semPreco.body.id, quantity: "1" }],
      }).expect(400);
      expect(res.body.message).toMatch(/não tem preço/i);
    });

    it("a comissao e congelada no fechamento, e nao incide sobre frete", async () => {
      await prepararCatalogo();
      const criada = await criarVenda({ commissionRate: "10", freight: "50" }).expect(201);
      await mover(criada.body.id, "confirmed").expect(201);
      const venda = await mover(criada.body.id, "fulfilled").expect(201);
      // 10% de 83,70 - e nao de 133,70.
      expect(Number(venda.body.commissionValue)).toBeCloseTo(8.37, 6);
    });
  });

  describe("permissao", () => {
    it("quem vende nao concede desconto nem cancela", async () => {
      // Desconto e dinheiro que sai do resultado; cancelar desfaz compromisso
      // ja assumido com o cliente. Os dois tem piso em gerencia.
      await prepararCatalogo();
      const operador = await seedUser(h.db, { role: "operator", companyId });
      const { body } = await request(h.app.getHttpServer())
        .post(`${api}/auth/login`)
        .send({ email: operador.email, password: operador.password })
        .expect(200);
      const dele = `Bearer ${body.accessToken}`;

      const corpo = {
        branchId,
        customerId: cliente,
        warehouseId: deposito,
        items: [{ productId: produto, quantity: "1" }],
      };

      await request(h.app.getHttpServer())
        .post(`${api}/sales/orders`)
        .set("Authorization", dele)
        .send(corpo)
        .expect(201);

      await request(h.app.getHttpServer())
        .post(`${api}/sales/orders`)
        .set("Authorization", dele)
        .send({ ...corpo, discount: "10" })
        .expect(403);

      const dele2 = await request(h.app.getHttpServer())
        .post(`${api}/sales/orders`)
        .set("Authorization", dele)
        .send(corpo)
        .expect(201);
      await request(h.app.getHttpServer())
        .post(`${api}/sales/orders/${dele2.body.id}/transitions`)
        .set("Authorization", dele)
        .send({ to: "cancelled" })
        .expect(403);
    });
  });
});
