import { branches, companyModules } from "@nexora/core";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createHarness, seedUser, type Harness } from "./app.harness";

const api = "/api/v1";

/**
 * A API INTEIRA COM UMA CONEXAO SO.
 *
 * O defeito 2 do CLAUDE.md - porta chamada de dentro de transacao - ja tinha
 * aparecido em pelo menos cinco lugares: as pontes de Vendas, as duas leituras
 * da contagem de inventario, a reativacao de filial. Sempre por revisao, nunca
 * por teste, e por um motivo simples: com dez conexoes no pool, a porta que
 * pede a segunda recebe a segunda, e o teste passa. O defeito so aparece sob
 * CARGA - dez requisicoes simultaneas seguram as dez conexoes e pedem a decima
 * primeira, e a API inteira para ate o tempo de espera derrubar todas.
 *
 * Com UMA conexao, a porta chamada de dentro de uma transacao pede a segunda e
 * nao recebe. O que em producao exige carga aparece aqui na primeira
 * requisicao.
 *
 * Os fluxos abaixo sao os que atravessam portas. Um fluxo novo que atravesse
 * porta deve entrar aqui.
 */
describe("a API com uma conexão só", () => {
  let h: Harness;
  let auth: string;
  let companyId: string;
  let branchId: string;
  let produto: string;
  let deposito: string;

  beforeAll(async () => {
    h = await createHarness({ poolMax: 1 });
  });
  afterAll(() => h.close());

  const http = () => request(h.app.getHttpServer());

  beforeEach(async () => {
    await h.reset();
    const user = await seedUser(h.db, { role: "owner" });
    companyId = user.companyId;
    const [filial] = await h.db
      .insert(branches)
      .values({ companyId, code: "001", name: "Matriz", isHeadquarters: true })
      .returning();
    branchId = filial!.id;

    const { body } = await http()
      .post(`${api}/auth/login`)
      .send({ email: user.email, password: user.password })
      .expect(200);
    auth = `Bearer ${body.accessToken}`;

    for (const moduleId of ["registry", "inventory", "sales"]) {
      await h.db
        .insert(companyModules)
        .values({ companyId, moduleId, isActive: true, activatedAt: new Date() });
    }

    const unidade = await http()
      .post(`${api}/registry/units`)
      .set("Authorization", auth)
      .send({ code: "UN", name: "Unidade", decimals: 0 })
      .expect(201);
    const criado = await http()
      .post(`${api}/registry/products`)
      .set("Authorization", auth)
      .send({ sku: "P-001", name: "Arroz 5kg", unitId: unidade.body.id, salePrice: "20.00" })
      .expect(201);
    produto = criado.body.id;

    const cd = await http()
      .post(`${api}/inventory/warehouses`)
      .set("Authorization", auth)
      .send({ branchId, code: "CD", name: "Central", isDefault: true })
      .expect(201);
    deposito = cd.body.id;

    await http()
      .post(`${api}/inventory/moves`)
      .set("Authorization", auth)
      .send({ warehouseId: deposito, productId: produto, kind: "in", quantity: "10" })
      .expect(201);
  });

  /**
   * A contagem de inventario pedia o nome do produto a porta do Cadastro de
   * DENTRO da transacao que acabara de gravar a linha - nas duas rotas.
   */
  it("contar o inventário: anotar e ler a folha", async () => {
    const contagem = await http()
      .post(`${api}/inventory/counts`)
      .set("Authorization", auth)
      .send({ warehouseId: deposito })
      .expect(201);

    const linha = await http()
      .post(`${api}/inventory/counts/${contagem.body.id}/items`)
      .set("Authorization", auth)
      .send({ productId: produto, countedQuantity: "8" })
      .expect(201);
    expect(linha.body.productName).toBe("Arroz 5kg");

    const folha = await http()
      .get(`${api}/inventory/counts/${contagem.body.id}`)
      .set("Authorization", auth)
      .expect(200);
    expect(folha.body.itens[0].productName).toBe("Arroz 5kg");
  });

  /** A reativacao de filial contava as filiais por uma segunda conexao. */
  it("reativar uma filial", async () => {
    const [loja] = await h.db
      .insert(branches)
      .values({ companyId, code: "002", name: "Loja", isActive: false })
      .returning();

    await http()
      .patch(`${api}/companies/current/branches/${loja!.id}`)
      .set("Authorization", auth)
      .send({ isActive: true })
      .expect(200);
  });

  /** A venda atravessa Cadastro e Estoque por portas: o caminho mais longo. */
  it("vender: do orçamento à baixa de estoque", async () => {
    const cliente = await http()
      .post(`${api}/registry/partners`)
      .set("Authorization", auth)
      .send({
        roles: ["customer"],
        personType: "company",
        legalName: "Cliente LTDA",
        document: "11222333000181",
      })
      .expect(201);

    const venda = await http()
      .post(`${api}/sales/orders`)
      .set("Authorization", auth)
      .send({
        branchId,
        customerId: cliente.body.id,
        warehouseId: deposito,
        items: [{ productId: produto, quantity: "2" }],
      })
      .expect(201);

    for (const to of ["confirmed", "fulfilled"]) {
      await http()
        .post(`${api}/sales/orders/${venda.body.id}/transitions`)
        .set("Authorization", auth)
        .send({ to })
        .expect(201);
    }
  });
});
