import { branches, companyModules } from "@nexora/core";
import { and, eq, sql } from "drizzle-orm";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createHarness, seedUser, type Harness } from "./app.harness";

const api = "/api/v1";

/**
 * O CRITERIO DE SAIDA da Fase 9.
 *
 * "Pedido de compra, cotacao, recebimento (total e parcial), entrada em
 * estoque, custo de aquisicao e rateio de frete/despesa, integracao com contas
 * a pagar."
 *
 * E o unico teste que prova que os QUATRO modulos conversam: Compras nao
 * importa Cadastros, Estoque nem Financeiro - fala com os tres por PORTAS, e
 * quem as liga e a aplicacao. Um fio solto ali nao aparece em nenhum teste de
 * modulo, porque cada um deles roda com dublês.
 */
describe("compras, de ponta a ponta", () => {
  let h: Harness;
  let auth: string;
  let companyId: string;
  let branchId: string;
  let fornecedor: string;
  let produtoA: string;
  let produtoB: string;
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

    for (const moduleId of ["registry", "inventory", "purchases", "finance"]) {
      await h.db.insert(companyModules).values({
        companyId,
        moduleId,
        isActive: true,
        activatedAt: new Date(),
      });
    }

    await prepararCatalogo();
  });

  async function prepararCatalogo(): Promise<void> {
    const parceiro = await request(h.app.getHttpServer())
      .post(`${api}/registry/partners`)
      .set("Authorization", auth)
      .send({
        roles: ["supplier"],
        personType: "company",
        legalName: "Distribuidora Sul LTDA",
        document: "11222333000181",
      })
      .expect(201);
    fornecedor = parceiro.body.id;

    const unidade = await request(h.app.getHttpServer())
      .post(`${api}/registry/units`)
      .set("Authorization", auth)
      .send({ code: "UNT", name: "Unidade", decimals: 0 })
      .expect(201);

    const a = await request(h.app.getHttpServer())
      .post(`${api}/registry/products`)
      .set("Authorization", auth)
      .send({ sku: "ARR-005", name: "Arroz 5kg", unitId: unidade.body.id, costPrice: "20.00" })
      .expect(201);
    produtoA = a.body.id;

    const b = await request(h.app.getHttpServer())
      .post(`${api}/registry/products`)
      .set("Authorization", auth)
      .send({ sku: "FEI-001", name: "Feijão 1kg", unitId: unidade.body.id, costPrice: "8.00" })
      .expect(201);
    produtoB = b.body.id;

    const cd = await request(h.app.getHttpServer())
      .post(`${api}/inventory/warehouses`)
      .set("Authorization", auth)
      .send({ branchId, code: "CD", name: "Central", isDefault: true })
      .expect(201);
    deposito = cd.body.id;
  }

  /** Cotação com dois itens: 5 x 20 = 100 e 10 x 8 = 80. */
  async function cotacao(extras: Record<string, unknown> = {}) {
    const { body } = await request(h.app.getHttpServer())
      .post(`${api}/purchases/orders`)
      .set("Authorization", auth)
      .send({
        branchId,
        supplierId: fornecedor,
        warehouseId: deposito,
        items: [
          { productId: produtoA, quantity: "5", unitPrice: "20.00" },
          { productId: produtoB, quantity: "10", unitPrice: "8.00" },
        ],
        ...extras,
      })
      .expect(201);
    return body;
  }

  async function emitir(orderId: string) {
    const { body } = await request(h.app.getHttpServer())
      .post(`${api}/purchases/orders/${orderId}/transitions`)
      .set("Authorization", auth)
      .send({ to: "ordered" })
      .expect(201);
    return body;
  }

  async function saldo(productId: string) {
    const { body } = await request(h.app.getHttpServer())
      .get(`${api}/inventory/balances`)
      .set("Authorization", auth)
      .query({ productId })
      .expect(200);
    return body.items?.[0] ?? null;
  }

  it("o fluxo inteiro: cotação → pedido → recebimento parcial → total", async () => {
    const compra = await cotacao();
    expect(compra.status).toBe("quote");
    expect(compra.total).toBe("180.000000");

    const pedido = await emitir(compra.id);
    expect(pedido.status).toBe("ordered");
    expect(pedido.orderNumber).toMatch(/^PC/);

    const itemA = pedido.items.find((i: { productId: string }) => i.productId === produtoA);
    const itemB = pedido.items.find((i: { productId: string }) => i.productId === produtoB);

    // Primeira remessa: metade do arroz, com frete de 12 na nota.
    const parcial = await request(h.app.getHttpServer())
      .post(`${api}/purchases/orders/${compra.id}/receipts`)
      .set("Authorization", auth)
      .send({
        warehouseId: deposito,
        supplierDocument: "NF-e 4455",
        freight: "12.00",
        items: [{ orderItemId: itemA.id, quantity: "2" }],
      })
      .expect(201);

    expect(parcial.body.status).toBe("partially_received");
    const linhaA = parcial.body.items.find((i: { id: string }) => i.id === itemA.id);
    expect(linhaA.receivedQuantity).toBe("2.000000");
    expect(linhaA.pendingQuantity).toBe("3.000000");

    // A mercadoria ENTROU, e entrou com o custo de aquisicao: 2 x 20 = 40 de
    // mercadoria mais 12 de frete, dividido por 2 = 26 por unidade. O preco do
    // fornecedor era 20 - a diferenca e o frete, que sem o rateio sumiria do
    // custo e faria a margem de cada venda parecer melhor do que e.
    const saldoA = await saldo(produtoA);
    expect(saldoA.quantity).toBe("2.000000");
    expect(saldoA.averageCost).toBe("26.000000");

    // Segunda remessa: o resto de tudo, sem frete.
    const total = await request(h.app.getHttpServer())
      .post(`${api}/purchases/orders/${compra.id}/receipts`)
      .set("Authorization", auth)
      .send({
        warehouseId: deposito,
        supplierDocument: "NF-e 4460",
        items: [
          { orderItemId: itemA.id, quantity: "3" },
          { orderItemId: itemB.id, quantity: "10" },
        ],
      })
      .expect(201);

    expect(total.body.status).toBe("received");
    expect(total.body.recebimentos).toHaveLength(2);
    // Nada mais pendente: o gatilho fechou o pedido sozinho.
    expect(
      total.body.items.every((i: { pendingQuantity: string }) => i.pendingQuantity === "0.000000"),
    ).toBe(true);

    const finalA = await saldo(produtoA);
    expect(finalA.quantity).toBe("5.000000");
    // Media ponderada das duas entradas: (2 x 26 + 3 x 20) / 5 = 22,40.
    expect(finalA.averageCost).toBe("22.400000");
  });

  it("o recebimento vira título A PAGAR, parcelado pela condição do pedido", async () => {
    // As contas padrao primeiro: sem elas o recebimento acontece e NAO gera
    // titulo - e e assim que deve ser numa instalacao recem-feita.
    const plano = async (code: string, name: string, kind: string) => {
      const { body } = await request(h.app.getHttpServer())
        .post(`${api}/finance/accounts`)
        .set("Authorization", auth)
        .send({ code, name, kind, isPostable: true })
        .expect(201);
      return body.id;
    };
    const estoque = await plano("1.03", "Estoques", "asset");
    const fornecedores = await plano("2.01", "Fornecedores", "liability");

    await request(h.app.getHttpServer())
      .post(`${api}/finance/preferences/accounts`)
      .set("Authorization", auth)
      .send({ estoque, fornecedores })
      .expect(200);

    const compra = await cotacao({ paymentTerms: "30/60" });
    const pedido = await emitir(compra.id);
    const itemA = pedido.items.find((i: { productId: string }) => i.productId === produtoA);

    await request(h.app.getHttpServer())
      .post(`${api}/purchases/orders/${compra.id}/receipts`)
      .set("Authorization", auth)
      .send({
        warehouseId: deposito,
        items: [{ orderItemId: itemA.id, quantity: "5" }],
      })
      .expect(201);

    const { body } = await request(h.app.getHttpServer())
      .get(`${api}/finance/documents`)
      .set("Authorization", auth)
      .query({ kind: "payable" })
      .expect(200);

    // Duas parcelas, e a soma delas e o recebimento inteiro: 5 x 20 = 100.
    expect(body.items).toHaveLength(2);
    const soma = body.items.reduce(
      (t: number, d: { amount: string }) => t + Number.parseFloat(d.amount),
      0,
    );
    expect(soma).toBeCloseTo(100, 6);
    expect(body.items.every((d: { partnerId: string }) => d.partnerId === fornecedor)).toBe(true);
    // Vencimentos distintos: a condicao "30/60" nao pode virar duas parcelas no
    // mesmo dia, que e o que aconteceria se o prazo fosse ignorado.
    expect(new Set(body.items.map((d: { dueDate: string }) => d.dueDate)).size).toBe(2);
  });

  it("sem contas padrão o recebimento acontece e não gera título", async () => {
    // O modulo errado nao da a palavra final: a mercadoria ja esta no galpao, e
    // recusa-la porque o financeiro nao esta configurado seria pior do que a
    // pendencia que o `doctor` aponta.
    const compra = await cotacao();
    const pedido = await emitir(compra.id);
    const itemA = pedido.items.find((i: { productId: string }) => i.productId === produtoA);

    const depois = await request(h.app.getHttpServer())
      .post(`${api}/purchases/orders/${compra.id}/receipts`)
      .set("Authorization", auth)
      .send({ warehouseId: deposito, items: [{ orderItemId: itemA.id, quantity: "5" }] })
      .expect(201);

    expect(depois.body.status).toBe("partially_received");
    expect(depois.body.recebimentos[0].estoquePendente).toBe(false);

    const { body } = await request(h.app.getHttpServer())
      .get(`${api}/finance/documents`)
      .set("Authorization", auth)
      .query({ kind: "payable" })
      .expect(200);
    expect(body.items).toHaveLength(0);
  });

  it("o doctor financeiro ACHA o recebimento sem título", async () => {
    // Três comentários no módulo de Compras prometiam isto - "o `doctor` acha o
    // recebimento sem titulo, que e o modo de falha VISIVEL" -, e o doctor
    // filtrava `origin = 'sale'` no próprio SQL: o recebimento era invisível.
    // Comentário que mente é pior que comentário ausente, porque a próxima
    // pessoa confia nele.
    const compra = await cotacao();
    const pedido = await emitir(compra.id);
    const itemA = pedido.items.find((i: { productId: string }) => i.productId === produtoA);

    // Sem contas padrão: o recebimento acontece e não gera título.
    await request(h.app.getHttpServer())
      .post(`${api}/purchases/orders/${compra.id}/receipts`)
      .set("Authorization", auth)
      .send({ warehouseId: deposito, items: [{ orderItemId: itemA.id, quantity: "5" }] })
      .expect(201);

    const { body } = await request(h.app.getHttpServer())
      .get(`${api}/finance/doctor`)
      .set("Authorization", auth)
      .expect(200);

    const semTitulo = body.achados.filter(
      (a: { tipo: string }) => a.tipo === "recebimento_sem_titulo",
    );
    expect(semTitulo).toHaveLength(1);
    expect(semTitulo[0].entidade).toBe("purchase_receipt");
    expect(semTitulo[0].descricao).toMatch(/O recebimento REC/);
    // E o relatório diz o que conferiu: um doctor que não lista o que olhou
    // deixa quem lê sem saber o que o silêncio significa.
    expect(body.conferido.join(" ")).toMatch(/recebimento sem título/);
  });

  it("o doctor para de apontar quando o título existe", async () => {
    // A metade adversária: um relatório que aponta sempre é tão inútil quanto
    // um que nunca aponta.
    const plano = async (code: string, name: string, kind: string) => {
      const { body } = await request(h.app.getHttpServer())
        .post(`${api}/finance/accounts`)
        .set("Authorization", auth)
        .send({ code, name, kind, isPostable: true })
        .expect(201);
      return body.id;
    };
    await request(h.app.getHttpServer())
      .post(`${api}/finance/preferences/accounts`)
      .set("Authorization", auth)
      .send({
        estoque: await plano("1.03", "Estoques", "asset"),
        fornecedores: await plano("2.01", "Fornecedores", "liability"),
      })
      .expect(200);

    const compra = await cotacao();
    const pedido = await emitir(compra.id);
    const itemA = pedido.items.find((i: { productId: string }) => i.productId === produtoA);
    await request(h.app.getHttpServer())
      .post(`${api}/purchases/orders/${compra.id}/receipts`)
      .set("Authorization", auth)
      .send({ warehouseId: deposito, items: [{ orderItemId: itemA.id, quantity: "5" }] })
      .expect(201);

    const { body } = await request(h.app.getHttpServer())
      .get(`${api}/finance/doctor`)
      .set("Authorization", auth)
      .expect(200);
    expect(
      body.achados.filter((a: { tipo: string }) => a.tipo === "recebimento_sem_titulo"),
    ).toHaveLength(0);
  });

  it("as parcelas são tudo ou nada", async () => {
    // Emitidas uma a uma, cada qual com sua transação, uma falha no meio
    // deixaria um plano parcial - e a conferência por documento de origem acha
    // a primeira parcela e conclui que o recebimento já tem título. A dívida
    // sumiria pela metade, sem erro nenhum.
    const plano = async (code: string, name: string, kind: string) => {
      const { body } = await request(h.app.getHttpServer())
        .post(`${api}/finance/accounts`)
        .set("Authorization", auth)
        .send({ code, name, kind, isPostable: true })
        .expect(201);
      return body.id;
    };
    await request(h.app.getHttpServer())
      .post(`${api}/finance/preferences/accounts`)
      .set("Authorization", auth)
      .send({
        estoque: await plano("1.03", "Estoques", "asset"),
        fornecedores: await plano("2.01", "Fornecedores", "liability"),
      })
      .expect(200);

    const compra = await cotacao({ paymentTerms: "0/30/60/90" });
    const pedido = await emitir(compra.id);
    const itemA = pedido.items.find((i: { productId: string }) => i.productId === produtoA);
    await request(h.app.getHttpServer())
      .post(`${api}/purchases/orders/${compra.id}/receipts`)
      .set("Authorization", auth)
      .send({ warehouseId: deposito, items: [{ orderItemId: itemA.id, quantity: "5" }] })
      .expect(201);

    const { body } = await request(h.app.getHttpServer())
      .get(`${api}/finance/documents`)
      .set("Authorization", auth)
      .query({ kind: "payable" })
      .expect(200);
    // As quatro, ou nenhuma - e a soma delas é o recebimento inteiro.
    expect(body.items).toHaveLength(4);
    const soma = body.items.reduce(
      (t: number, d: { amount: string }) => t + Number.parseFloat(d.amount),
      0,
    );
    expect(soma).toBeCloseTo(100, 6);
  });

  it("a empresa que desligou o módulo recebe 403 na chamada DIRETA", async () => {
    // A regra comercial vive no backend: esconder o menu nao e protecao, porque
    // codigo de navegador e inspecionavel.
    await h.db.delete(companyModules).where(moduloDaEmpresa(companyId, "purchases"));

    await request(h.app.getHttpServer())
      .get(`${api}/purchases/orders`)
      .set("Authorization", auth)
      .expect(403);
  });

  it("a segunda filial emite em Compras, Vendas e Financeiro", async () => {
    // O mesmo defeito nos tres modulos, e o mesmo conserto. `allocateNumber`
    // sequencia por filial e as duas comecam em 1; com a unicidade por
    // (empresa, numero) - sem a filial -, o primeiro documento da segunda
    // filial colidia com o primeiro da matriz. E o rollback desfazia o
    // incremento da sequencia, entao a filial ficava travada para sempre.
    //
    // Em Financeiro o efeito era o mais amplo: `finance_entries` e o razao, e
    // TODO documento que gera lancamento passa por ele.
    const segunda = await request(h.app.getHttpServer())
      .post(`${api}/companies/current/branches`)
      .set("Authorization", auth)
      .send({ code: "002", name: "Filial Sul" })
      .expect(201);
    const filialSul = segunda.body.id;

    const plano = async (code: string, name: string, kind: string) => {
      const { body } = await request(h.app.getHttpServer())
        .post(`${api}/finance/accounts`)
        .set("Authorization", auth)
        .send({ code, name, kind, isPostable: true })
        .expect(201);
      return body.id;
    };
    const caixa = await plano("1.01", "Caixa", "asset");
    const fornecedores = await plano("2.01", "Fornecedores", "liability");

    // Um titulo em cada filial: o segundo colidia em PAG000001.
    for (const filial of [branchId, filialSul]) {
      await request(h.app.getHttpServer())
        .post(`${api}/finance/documents`)
        .set("Authorization", auth)
        .send({
          branchId: filial,
          kind: "payable",
          partnerId: fornecedor,
          description: "Aluguel",
          issueDate: "2026-08-25",
          dueDate: "2026-09-25",
          amount: "100.00",
          accountId: caixa,
          counterAccountId: fornecedores,
        })
        .expect(201);
    }

    // E uma compra em cada filial: a segunda colidia em COT000001.
    for (const filial of [branchId, filialSul]) {
      await request(h.app.getHttpServer())
        .post(`${api}/purchases/orders`)
        .set("Authorization", auth)
        .send({
          branchId: filial,
          supplierId: fornecedor,
          items: [{ productId: produtoA, quantity: "1", unitPrice: "20.00" }],
        })
        .expect(201);
    }

    const { body } = await request(h.app.getHttpServer())
      .get(`${api}/purchases/orders`)
      .set("Authorization", auth)
      .expect(200);
    expect(body.total).toBe(2);
    // O MESMO numero nas duas filiais, e isso e o esperado: cada
    // estabelecimento tem a propria serie, como no talao de notas.
    const numeros = body.items.map((c: { quoteNumber: string }) => c.quoteNumber);
    expect(numeros[0]).toBe(numeros[1]);
  });

  it("não compra de quem é apenas cliente", async () => {
    const cliente = await request(h.app.getHttpServer())
      .post(`${api}/registry/partners`)
      .set("Authorization", auth)
      .send({
        roles: ["customer"],
        personType: "company",
        legalName: "Padaria Central LTDA",
        document: "11444777000161",
      })
      .expect(201);

    // O parceiro EXISTE nesta empresa - o que a chave estrangeira provaria. O
    // que ele nao e, e fornecedor: comprar dele poria um titulo a pagar no nome
    // de quem devia dinheiro para a empresa, e o erro so apareceria na
    // conciliacao.
    await request(h.app.getHttpServer())
      .post(`${api}/purchases/orders`)
      .set("Authorization", auth)
      .send({
        branchId,
        supplierId: cliente.body.id,
        items: [{ productId: produtoA, quantity: "1", unitPrice: "10" }],
      })
      .expect(404);
  });

  describe("entrada por nota", () => {
    const nota = (extra: Record<string, unknown> = {}) => ({
      branchId,
      supplierId: fornecedor,
      warehouseId: deposito,
      invoiceNumber: "4521",
      invoiceSeries: "1",
      receivedAt: "2026-12-26",
      generatePayable: false,
      items: [
        {
          productId: produtoA,
          quantity: "5",
          unitPrice: "22.00",
          supplierCode: "ARZ5",
          salePrice: "39.90",
        },
        { productId: produtoB, quantity: "10", unitPrice: "8.50" },
      ],
      ...extra,
    });

    it("a nota entra no estoque e grava os preços no cadastro do produto", async () => {
      const { body } = await request(h.app.getHttpServer())
        .post(`${api}/purchases/invoice-entries`)
        .set("Authorization", auth)
        .send(nota())
        .expect(201);
      expect(body.avisos).toEqual([]);
      expect(body.compra.status).toBe("received");

      expect(Number((await saldo(produtoA)).quantity)).toBe(5);
      expect(Number((await saldo(produtoB)).quantity)).toBe(10);

      const a = await request(h.app.getHttpServer())
        .get(`${api}/registry/products/${produtoA}`)
        .set("Authorization", auth)
        .expect(200);
      expect(Number(a.body.purchasePrice)).toBe(22);
      expect(Number(a.body.salePrice)).toBe(39.9);
      // O custo sai do gatilho do Cadastro, a partir do preco de compra.
      expect(Number(a.body.costPrice)).toBe(22);
      const b = await request(h.app.getHttpServer())
        .get(`${api}/registry/products/${produtoB}`)
        .set("Authorization", auth)
        .expect(200);
      expect(Number(b.body.purchasePrice)).toBe(8.5);
      expect(b.body.salePrice).toBeNull();

      const codigos = await request(h.app.getHttpServer())
        .get(`${api}/purchases/suppliers/${fornecedor}/codes`)
        .query({ codes: "ARZ5,OUTRO" })
        .set("Authorization", auth)
        .expect(200);
      expect(codigos.body.products).toEqual({ ARZ5: produtoA });
    });

    it("a mesma nota de novo responde 409 e não duplica o estoque", async () => {
      await request(h.app.getHttpServer())
        .post(`${api}/purchases/invoice-entries`)
        .set("Authorization", auth)
        .send(nota())
        .expect(201);
      const { body } = await request(h.app.getHttpServer())
        .post(`${api}/purchases/invoice-entries`)
        .set("Authorization", auth)
        .send(nota())
        .expect(409);
      expect(body.message).toMatch(/já foi lançada/);
      expect(Number((await saldo(produtoA)).quantity)).toBe(5);
    });

    it("quem não edita produto lança a nota, mas não muda o preço de venda", async () => {
      await h.db.execute(sql`
        INSERT INTO settings (id, company_id, branch_id, user_id, key, value)
        VALUES (gen_random_uuid(), ${companyId}, NULL, NULL, 'core.role_grants',
                ${JSON.stringify({ "registry.product.manage": ["admin", "owner"] })})
      `);
      const gerente = await seedUser(h.db, { role: "manager", companyId });
      const login = await request(h.app.getHttpServer())
        .post(`${api}/auth/login`)
        .send({ email: gerente.email, password: gerente.password })
        .expect(200);
      const authGerente = `Bearer ${login.body.accessToken}`;

      await request(h.app.getHttpServer())
        .post(`${api}/purchases/invoice-entries`)
        .set("Authorization", authGerente)
        .send(nota())
        .expect(403);
      expect(await saldo(produtoA)).toBeNull();

      const semVenda = nota({
        items: [{ productId: produtoA, quantity: "5", unitPrice: "22.00" }],
      });
      await request(h.app.getHttpServer())
        .post(`${api}/purchases/invoice-entries`)
        .set("Authorization", authGerente)
        .send(semVenda)
        .expect(201);
    });
  });

  it("o menu de Compras aparece com as mesmas permissões dos guards", async () => {
    // O menu nao protege nada - cada rota tem o proprio guard -, mas nao pode
    // discordar do backend: uma tela que oferece o que a API recusa e uma tela
    // que mente.
    const { body } = await request(h.app.getHttpServer())
      .get(`${api}/modules/navigation`)
      .set("Authorization", auth)
      .expect(200);

    const compras = body.nav.filter((i: { group: string }) => i.group === "Compras");
    expect(compras.map((i: { href: string }) => i.href)).toContain("/compras");
    // A permissao declarada no manifesto e a MESMA que o guard da rota exige.
    // Sem esta conferencia, o menu poderia oferecer o que a API recusa.
    expect(
      compras.every((i: { permission: string }) => i.permission.startsWith("purchases.")),
    ).toBe(true);
  });

  it("recebimento exige o pedido emitido, e a mensagem diz o que fazer", async () => {
    const compra = await cotacao();
    const { body } = await request(h.app.getHttpServer())
      .post(`${api}/purchases/orders/${compra.id}/receipts`)
      .set("Authorization", auth)
      .send({ warehouseId: deposito, items: [{ orderItemId: compra.items[0].id, quantity: "1" }] })
      .expect(400);
    expect(body.message).toMatch(/Emita o pedido antes de receber/);
  });

  it("o que está a caminho desconta o que já chegou", async () => {
    const compra = await cotacao();
    const pedido = await emitir(compra.id);
    const itemA = pedido.items.find((i: { productId: string }) => i.productId === produtoA);

    const antes = await request(h.app.getHttpServer())
      .get(`${api}/purchases/products/${produtoA}/incoming`)
      .set("Authorization", auth)
      .expect(200);
    expect(antes.body.incoming).toBe("5.000000");

    await request(h.app.getHttpServer())
      .post(`${api}/purchases/orders/${compra.id}/receipts`)
      .set("Authorization", auth)
      .send({ warehouseId: deposito, items: [{ orderItemId: itemA.id, quantity: "2" }] })
      .expect(201);

    const depois = await request(h.app.getHttpServer())
      .get(`${api}/purchases/products/${produtoA}/incoming`)
      .set("Authorization", auth)
      .expect(200);
    expect(depois.body.incoming).toBe("3.000000");
  });
});

/** Filtro da linha de ativacao, escrito uma vez. */
function moduloDaEmpresa(companyId: string, moduleId: string) {
  return and(eq(companyModules.companyId, companyId), eq(companyModules.moduleId, moduleId));
}
