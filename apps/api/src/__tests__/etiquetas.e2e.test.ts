import { companyModules } from "@nexora/core";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createHarness, seedUser, type Harness } from "./app.harness";

const api = "/api/v1";

/**
 * A fila de etiquetas pela API: quem pode, e que a fila de uma empresa nao
 * aparece na outra - pelo caminho inteiro, com guard, RLS e a conexao da
 * aplicacao.
 */
describe("fila de etiquetas pela API", () => {
  let h: Harness;
  let dono: string;
  let operador: string;
  let outraEmpresa: string;
  let terco: string;

  const http = () => request(h.app.getHttpServer());
  const entrar = async (email: string, password: string) => {
    const { body } = await http().post(`${api}/auth/login`).send({ email, password }).expect(200);
    return `Bearer ${body.accessToken}`;
  };

  beforeAll(async () => {
    h = await createHarness();
  });
  afterAll(() => h.close());

  beforeEach(async () => {
    await h.reset();
    const owner = await seedUser(h.db, { role: "owner" });
    const op = await seedUser(h.db, { role: "operator", companyId: owner.companyId });
    const outro = await seedUser(h.db, { role: "owner" });
    for (const companyId of [owner.companyId, outro.companyId]) {
      await h.db
        .insert(companyModules)
        .values({ companyId, moduleId: "registry", isActive: true, activatedAt: new Date() });
    }
    dono = await entrar(owner.email, owner.password);
    operador = await entrar(op.email, op.password);
    outraEmpresa = await entrar(outro.email, outro.password);

    const unidade = await http()
      .post(`${api}/registry/units`)
      .set("Authorization", dono)
      .send({ code: "UNT", name: "Unidade", decimals: 0 })
      .expect(201);
    const produto = await http()
      .post(`${api}/registry/products`)
      .set("Authorization", dono)
      .send({ sku: "TER-01", name: "Terco", unitId: unidade.body.id, salePrice: "29.90" })
      .expect(201);
    terco = produto.body.id;
  });

  it("inclui, soma, muda, remove e limpa; a resposta é sempre a fila inteira", async () => {
    const fila = `${api}/registry/label-queue`;
    await http()
      .post(fila)
      .set("Authorization", dono)
      .send({ items: [{ productId: terco, quantity: 3 }] })
      .expect(201);
    const somada = await http()
      .post(fila)
      .set("Authorization", dono)
      .send({ items: [{ productId: terco, quantity: 2 }] })
      .expect(201);
    expect(somada.body).toHaveLength(1);
    expect(somada.body[0]).toMatchObject({ sku: "TER-01", quantity: 5, model: "produto" });

    const id = somada.body[0].id as string;
    const mudada = await http()
      .patch(`${fila}/${id}`)
      .set("Authorization", dono)
      .send({ model: "roupa" })
      .expect(200);
    expect(mudada.body[0].model).toBe("roupa");

    // A outra empresa nao ve, nem muda, a fila desta.
    expect((await http().get(fila).set("Authorization", outraEmpresa).expect(200)).body).toEqual(
      [],
    );
    await http()
      .patch(`${fila}/${id}`)
      .set("Authorization", outraEmpresa)
      .send({ quantity: 9 })
      .expect(404);
    await http()
      .post(fila)
      .set("Authorization", outraEmpresa)
      .send({ items: [{ productId: terco, quantity: 1 }] })
      .expect(404);

    expect(
      (await http().delete(`${fila}/${id}`).set("Authorization", dono).expect(200)).body,
    ).toEqual([]);
    await http()
      .post(fila)
      .set("Authorization", dono)
      .send({ items: [{ productId: terco, quantity: 1 }] })
      .expect(201);
    expect((await http().delete(fila).set("Authorization", dono).expect(200)).body).toEqual([]);
  });

  it("quem não edita produto não mexe na fila; entrada fora do formato é recusada", async () => {
    const fila = `${api}/registry/label-queue`;
    await http().get(fila).set("Authorization", operador).expect(403);
    await http()
      .post(fila)
      .set("Authorization", operador)
      .send({ items: [{ productId: terco, quantity: 1 }] })
      .expect(403);
    for (const quantity of [0, 1000, 1.5, "2"]) {
      await http()
        .post(fila)
        .set("Authorization", dono)
        .send({ items: [{ productId: terco, quantity }] })
        .expect(400);
    }
    await http()
      .post(fila)
      .set("Authorization", dono)
      .send({ items: [{ productId: terco, quantity: 1, model: "bolsa" }] })
      .expect(400);
  });
});
