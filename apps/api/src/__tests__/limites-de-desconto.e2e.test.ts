import { branches, companies, companyModules } from "@nexora/core";
import { VendasService } from "@nexora/module-sales";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { VendasDoModuloSalesParaLoja } from "../loja/pontes.adapter";
import { createHarness, seedUser, type Harness } from "./app.harness";

const api = "/api/v1";

/**
 * Limites de desconto, pela API.
 *
 * O defeito que motivou: quem nao podia dar desconto dava escrevendo um preco
 * menor no item - o campo "desconto" era conferido, o preco nao. Os casos aqui
 * tentam todos os caminhos: campo de desconto da linha, desconto no total,
 * preco digitado, e a combinacao dos tres.
 */
describe("limites de desconto", () => {
  let h: Harness;
  let companyId: string;
  let branchId: string;
  let dono: string;
  let operador: { auth: string; userId: string };
  let cliente: string;
  let terco: string;
  let imagem: string;

  const http = () => request(h.app.getHttpServer());

  async function entrar(email: string, password: string): Promise<string> {
    const { body } = await http().post(`${api}/auth/login`).send({ email, password }).expect(200);
    return `Bearer ${body.accessToken}`;
  }

  beforeAll(async () => {
    h = await createHarness();
  });
  afterAll(() => h.close());

  beforeEach(async () => {
    await h.reset();
    const owner = await seedUser(h.db, { role: "owner" });
    companyId = owner.companyId;
    const [filial] = await h.db
      .insert(branches)
      .values({ companyId, code: "001", name: "Matriz", isHeadquarters: true })
      .returning();
    branchId = filial!.id;
    dono = await entrar(owner.email, owner.password);
    for (const moduleId of ["registry", "inventory", "sales"]) {
      await h.db
        .insert(companyModules)
        .values({ companyId, moduleId, isActive: true, activatedAt: new Date() });
    }
    const op = await seedUser(h.db, { role: "operator", companyId });
    operador = { auth: await entrar(op.email, op.password), userId: op.userId };

    const parceiro = await http()
      .post(`${api}/registry/partners`)
      .set("Authorization", dono)
      .send({
        roles: ["customer"],
        personType: "company",
        legalName: "Cliente",
        document: "11222333000181",
      })
      .expect(201);
    cliente = parceiro.body.id;
    const unidade = await http()
      .post(`${api}/registry/units`)
      .set("Authorization", dono)
      .send({ code: "UNT", name: "Unidade", decimals: 0 })
      .expect(201);
    const produto = (sku: string, salePrice: string, extra: Record<string, string> = {}) =>
      http()
        .post(`${api}/registry/products`)
        .set("Authorization", dono)
        .send({ sku, name: sku, unitId: unidade.body.id, salePrice, ...extra })
        .expect(201)
        .then((r) => r.body.id as string);
    terco = await produto("TER-01", "10.00");
    imagem = await produto("IMG-30", "150.00", { maxDiscountAmount: "15" });
  });

  const orcamento = (auth: string, corpo: Record<string, unknown>) =>
    http()
      .post(`${api}/sales/orders`)
      .set("Authorization", auth)
      .send({ branchId, customerId: cliente, ...corpo });

  const padrao = (pct: string) =>
    http()
      .put(`${api}/sales/discount-policy`)
      .set("Authorization", dono)
      .send({ defaultLimitPercent: pct })
      .expect(200);

  describe("o limite da pessoa", () => {
    it("sem politica, quem nao e dono nao da desconto por NENHUM caminho", async () => {
      const dez = [{ productId: terco, quantity: "10" }];
      await orcamento(operador.auth, { items: dez }).expect(201);
      await orcamento(operador.auth, {
        items: [{ productId: terco, quantity: "10", discount: "1" }],
      }).expect(403);
      await orcamento(operador.auth, { items: dez, discount: "1" }).expect(403);
      // O atalho antigo: preco menor digitado no item.
      const r = await orcamento(operador.auth, {
        items: [{ productId: terco, quantity: "10", unitPrice: "9.99" }],
      }).expect(403);
      expect(r.body.message).toMatch(/limite de 0%/);
    });

    it("o padrao da loja vale para todos, no limite exato", async () => {
      await padrao("10");
      const dez = [{ productId: terco, quantity: "10" }]; // 100,00
      await orcamento(operador.auth, { items: dez, discount: "10" }).expect(201);
      await orcamento(operador.auth, { items: dez, discount: "10.01" }).expect(403);
      // Preco digitado e desconto de linha somam com o do total.
      await orcamento(operador.auth, {
        items: [{ productId: terco, quantity: "10", unitPrice: "9.50", discount: "2" }],
        discount: "3",
      }).expect(201);
      await orcamento(operador.auth, {
        items: [{ productId: terco, quantity: "10", unitPrice: "9.50", discount: "2" }],
        discount: "3.01",
      }).expect(403);
    });

    it("o administrador muda o limite de UMA pessoa, libera sem limite, e volta ao padrao", async () => {
      await padrao("5");
      const dez = [{ productId: terco, quantity: "10" }];
      const pessoa = `${api}/sales/discount-policy/users/${operador.userId}`;

      await http().put(pessoa).set("Authorization", dono).send({ limitPercent: "20" }).expect(200);
      await orcamento(operador.auth, { items: dez, discount: "20" }).expect(201);
      await orcamento(operador.auth, { items: dez, discount: "20.01" }).expect(403);

      await http().put(pessoa).set("Authorization", dono).send({ limitPercent: null }).expect(200);
      await orcamento(operador.auth, { items: dez, discount: "90" }).expect(201);

      await http().delete(pessoa).set("Authorization", dono).expect(200);
      await orcamento(operador.auth, { items: dez, discount: "5.01" }).expect(403);

      // Quem vende ve o proprio limite, e so o proprio.
      const meu = await http()
        .get(`${api}/sales/discount-policy/me`)
        .set("Authorization", operador.auth)
        .expect(200);
      expect(Number(meu.body.limitPercent)).toBe(5);
    });

    it("so quem configura ve e muda a politica; o dono nao ganha limite", async () => {
      await http()
        .get(`${api}/sales/discount-policy`)
        .set("Authorization", operador.auth)
        .expect(403);
      await http()
        .put(`${api}/sales/discount-policy/users/${operador.userId}`)
        .set("Authorization", operador.auth)
        .send({ limitPercent: null })
        .expect(403);

      const politica = await http()
        .get(`${api}/sales/discount-policy`)
        .set("Authorization", dono)
        .expect(200);
      const doDono = politica.body.pessoas.find((p: { role: string }) => p.role === "owner");
      expect(doDono.limitPercent).toBeNull();
      await http()
        .put(`${api}/sales/discount-policy/users/${doDono.userId}`)
        .set("Authorization", dono)
        .send({ limitPercent: "0" })
        .expect(400);
    });

    it("pessoa de outra empresa nao recebe limite daqui", async () => {
      const [outra] = await h.db
        .insert(companies)
        .values({ legalName: "Outra", document: "99999999000199" })
        .returning();
      const alheio = await seedUser(h.db, { role: "operator", companyId: outra!.id });
      await http()
        .put(`${api}/sales/discount-policy/users/${alheio.userId}`)
        .set("Authorization", dono)
        .send({ limitPercent: "50" })
        .expect(404);
    });

    it("percentual com virgula e acima de 100 sao recusados", async () => {
      await http()
        .put(`${api}/sales/discount-policy`)
        .set("Authorization", dono)
        .send({ defaultLimitPercent: "7,5" })
        .expect(400);
      await http()
        .put(`${api}/sales/discount-policy`)
        .set("Authorization", dono)
        .send({ defaultLimitPercent: "101" })
        .expect(400);
    });
  });

  describe("o teto do produto", () => {
    it("vale ate para o dono, por unidade", async () => {
      await orcamento(dono, {
        items: [{ productId: imagem, quantity: "2", unitPrice: "135" }],
      }).expect(201);
      const r = await orcamento(dono, {
        items: [{ productId: imagem, quantity: "2", unitPrice: "134" }],
      }).expect(403);
      expect(r.body.message).toMatch(/IMG-30/);
    });

    it("desconto no total entra rateado: nao contorna o teto", async () => {
      // 150 + 150: os 40 do total viram 20 em cada imagem, acima dos 15.
      await orcamento(dono, {
        items: [
          { productId: imagem, quantity: "1" },
          { productId: imagem, quantity: "1" },
        ],
        discount: "40",
      }).expect(403);
    });

    it("trocar o teto de reais para percentual nao esbarra no banco", async () => {
      await http()
        .patch(`${api}/registry/products/${imagem}`)
        .set("Authorization", dono)
        .send({ maxDiscountPercent: "5" })
        .expect(200);
      const p = await http()
        .get(`${api}/registry/products/${imagem}`)
        .set("Authorization", dono)
        .expect(200);
      expect(p.body.maxDiscountAmount).toBeNull();
      expect(Number(p.body.maxDiscountPercent)).toBe(5);

      await http()
        .post(`${api}/registry/products`)
        .set("Authorization", dono)
        .send({
          sku: "X",
          name: "X",
          unitId: p.body.unitId,
          maxDiscountPercent: "5",
          maxDiscountAmount: "1",
        })
        .expect(400);
    });
  });

  describe("orcamento com desconto de gerente", () => {
    it("quem tem limite menor nao o edita - nem para manter, nem para tirar", async () => {
      const venda = await orcamento(dono, {
        items: [{ productId: terco, quantity: "10" }],
        discount: "15",
      }).expect(201);
      await padrao("10");
      const editar = (discount?: string) =>
        http()
          .put(`${api}/sales/orders/${venda.body.id}`)
          .set("Authorization", operador.auth)
          .send({
            branchId,
            customerId: cliente,
            items: [{ productId: terco, quantity: "10" }],
            ...(discount ? { discount } : {}),
          });
      await editar().expect(403);
      await editar("15").expect(403);
    });
  });
  describe("pedido da loja virtual", () => {
    it("o desconto ja pago no canal nao esbarra no limite de quem aceita o pedido", async () => {
      const deposito = await http()
        .post(`${api}/inventory/warehouses`)
        .set("Authorization", dono)
        .send({ branchId, code: "LOJA", name: "Loja", isDefault: true })
        .expect(201);
      await http()
        .post(`${api}/inventory/moves`)
        .set("Authorization", dono)
        .send({
          warehouseId: deposito.body.id,
          productId: terco,
          kind: "in",
          quantity: "10",
          unitCost: "5",
        })
        .expect(201);

      // O operador tem limite ZERO; o pedido veio da internet com 20% de
      // desconto, ja pago. Aceitar nao e conceder.
      const loja = new VendasDoModuloSalesParaLoja(h.app.get(VendasService));
      const venda = await loja.venderDaLoja(
        { companyId, userId: operador.userId },
        {
          branchId,
          customerId: cliente,
          warehouseId: deposito.body.id,
          freight: "0",
          discount: "2",
          notes: null,
          items: [{ productId: terco, quantity: "1", unitPrice: "8", discount: "0" }],
        },
      );
      expect(venda.total).toBe("6.000000");
    });
  });
});
