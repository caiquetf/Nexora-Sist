import { branches, companyModules } from "@nexora/core";
import { sql } from "drizzle-orm";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createHarness, seedUser, type Harness } from "./app.harness";

const api = "/api/v1";

/**
 * Estoque, pela borda HTTP.
 *
 * Este arquivo prova o que nenhum teste do modulo sozinho prova: que a PONTE
 * entre Estoque e Cadastros esta ligada. O modulo declara a porta e roda com um
 * dublê; so aqui a implementacao de verdade entra em cena, e um fio solto
 * aparece - de preferencia como falha de partida, e nao como 500 no balcao.
 */
describe("estoque", () => {
  let h: Harness;
  let auth: string;
  let companyId: string;
  let deposito: string;
  let produto: string;
  let branchId: string;

  beforeAll(async () => {
    h = await createHarness();
  });
  afterAll(() => h.close());

  beforeEach(async () => {
    await h.reset();
    const user = await seedUser(h.db, { role: "owner" });
    companyId = user.companyId;
    // `seedUser` cria a empresa, e nao a filial: deposito e POR filial, entao
    // ela precisa existir antes.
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

    for (const moduleId of ["registry", "inventory"]) {
      await h.db.insert(companyModules).values({
        companyId,
        moduleId,
        isActive: true,
        activatedAt: new Date(),
      });
    }

    const unidade = await request(h.app.getHttpServer())
      .post(`${api}/registry/units`)
      .set("Authorization", auth)
      .send({ code: "UNT", name: "Unidade", decimals: 0 })
      .expect(201);

    const criado = await request(h.app.getHttpServer())
      .post(`${api}/registry/products`)
      .set("Authorization", auth)
      .send({ sku: "EST-001", name: "Arroz 5kg", unitId: unidade.body.id })
      .expect(201);
    produto = criado.body.id;

    const cd = await request(h.app.getHttpServer())
      .post(`${api}/inventory/warehouses`)
      .set("Authorization", auth)
      .send({ branchId, code: "CD", name: "Centro de distribuição", isDefault: true })
      .expect(201);
    deposito = cd.body.id;
  });

  const lancar = (corpo: Record<string, unknown>) =>
    request(h.app.getHttpServer())
      .post(`${api}/inventory/moves`)
      .set("Authorization", auth)
      .send({ warehouseId: deposito, productId: produto, ...corpo });

  const saldoDoProduto = async (): Promise<string> => {
    const res = await request(h.app.getHttpServer())
      .get(`${api}/inventory/balances?productId=${produto}`)
      .set("Authorization", auth)
      .expect(200);
    // A rota devolve uma PAGINA - `{items, page, pageSize, total}` -, porque o
    // deposito de um cliente grande nao cabe numa resposta so.
    return res.body.items[0]?.quantity ?? "0";
  };

  describe("o gate de modulo age no backend", () => {
    it("empresa sem o modulo recebe 403, e nao a lista", async () => {
      // Esconder o item no menu e consequencia, nunca a protecao.
      const outra = await seedUser(h.db, { role: "owner" });
      const { body } = await request(h.app.getHttpServer())
        .post(`${api}/auth/login`)
        .send({ email: outra.email, password: outra.password })
        .expect(200);

      await request(h.app.getHttpServer())
        .get(`${api}/inventory/warehouses`)
        .set("Authorization", `Bearer ${body.accessToken}`)
        .expect(403);
    });
  });

  describe("movimento", () => {
    it("entrada soma no saldo, e o saldo volta na resposta", async () => {
      const res = await lancar({ kind: "in", quantity: "10", unitCost: "5.00" }).expect(201);
      expect(res.body.saldoDepois).toBe("10.000000");
      expect(await saldoDoProduto()).toBe("10.000000");
    });

    it("saida subtrai", async () => {
      await lancar({ kind: "in", quantity: "10" }).expect(201);
      await lancar({ kind: "out", quantity: "4" }).expect(201);
      expect(await saldoDoProduto()).toBe("6.000000");
    });

    it("a unidade decide o que e quantidade legitima", async () => {
      // A ponte com o Cadastros em acao: "UN" tem zero casas, entao meia peca
      // nao entra. Sem esta conferencia, 0,5 peca entra por uma importacao e a
      // contagem nunca mais fecha.
      const res = await lancar({ kind: "in", quantity: "0.5" }).expect(400);
      expect(res.body.message).toMatch(/fração/i);
    });

    it("produto de outra empresa nao existe para esta", async () => {
      const res = await lancar({
        kind: "in",
        quantity: "1",
        productId: "01a09999-9999-7999-8999-999999999999",
      }).expect(404);
      expect(res.body.message).toMatch(/não encontrado/i);
    });

    it("saida nao leva custo unitario: ela consome o custo medio", async () => {
      const res = await lancar({ kind: "out", quantity: "1", unitCost: "3.00" }).expect(400);
      expect(res.body.message).toMatch(/custo médio/i);
    });

    it("data no futuro e recusada antes de virar movimento", async () => {
      const amanha = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
      await lancar({ kind: "in", quantity: "1", occurredAt: amanha }).expect(400);
    });
  });

  describe("estorno", () => {
    it("desfaz com OUTRO movimento, e os dois ficam no historico", async () => {
      const entrada = await lancar({ kind: "in", quantity: "10" }).expect(201);

      const estorno = await request(h.app.getHttpServer())
        .post(`${api}/inventory/moves/${entrada.body.id}/reverse`)
        .set("Authorization", auth)
        .send({ reason: "lançado no depósito errado" })
        .expect(201);
      expect(estorno.body.saldoDepois).toBe("0.000000");

      const historico = await request(h.app.getHttpServer())
        .get(`${api}/inventory/products/${produto}/history`)
        .set("Authorization", auth)
        .expect(200);
      expect(historico.body).toHaveLength(2);
      expect(historico.body.map((l: { kind: string }) => l.kind).sort()).toEqual(["in", "out"]);
    });

    it("estornar duas vezes nao desfaz o desfazer", async () => {
      const entrada = await lancar({ kind: "in", quantity: "10" }).expect(201);
      const rota = `${api}/inventory/moves/${entrada.body.id}/reverse`;
      await request(h.app.getHttpServer())
        .post(rota)
        .set("Authorization", auth)
        .send({})
        .expect(201);
      const segunda = await request(h.app.getHttpServer())
        .post(rota)
        .set("Authorization", auth)
        .send({})
        .expect(400);
      expect(segunda.body.message).toMatch(/já foi estornado/i);
    });
  });

  describe("permissao", () => {
    it("quem lanca entrada nao ajusta saldo", async () => {
      // Ajuste e o movimento que muda o saldo sem documento por tras: e por ele
      // que uma diferenca some. O piso do manifesto e gerencia, e nenhuma
      // concessao pode baixa-lo.
      const operador = await seedUser(h.db, { role: "operator", companyId });
      const { body } = await request(h.app.getHttpServer())
        .post(`${api}/auth/login`)
        .send({ email: operador.email, password: operador.password })
        .expect(200);
      const dele = `Bearer ${body.accessToken}`;

      await request(h.app.getHttpServer())
        .post(`${api}/inventory/moves`)
        .set("Authorization", dele)
        .send({ warehouseId: deposito, productId: produto, kind: "in", quantity: "1" })
        .expect(201);

      await request(h.app.getHttpServer())
        .post(`${api}/inventory/adjustments`)
        .set("Authorization", dele)
        .send({ warehouseId: deposito, productId: produto, kind: "adjust_in", quantity: "1" })
        .expect(403);
    });
  });

  describe("transferencia", () => {
    it("tira de um deposito e poe no outro, numa transacao so", async () => {
      const loja = await request(h.app.getHttpServer())
        .post(`${api}/inventory/warehouses`)
        .set("Authorization", auth)
        .send({ branchId, code: "LOJA", name: "Loja" })
        .expect(201);

      await lancar({ kind: "in", quantity: "10" }).expect(201);

      const res = await request(h.app.getHttpServer())
        .post(`${api}/inventory/transfers`)
        .set("Authorization", auth)
        .send({ origemId: deposito, destinoId: loja.body.id, productId: produto, quantity: "4" })
        .expect(201);

      expect(res.body.saida.saldoDepois).toBe("6.000000");
      expect(res.body.entrada.saldoDepois).toBe("4.000000");

      // As duas pernas ficam no historico, ligadas pelo mesmo identificador:
      // sem ele, "de onde veio esta mercadoria" nao teria resposta.
      const historico = await request(h.app.getHttpServer())
        .get(`${api}/inventory/products/${produto}/history`)
        .set("Authorization", auth)
        .expect(200);
      const pernas = historico.body.filter((l: { transferId: string | null }) => l.transferId);
      expect(pernas).toHaveLength(2);
      expect(pernas[0].transferId).toBe(pernas[1].transferId);
    });

    it("origem sem saldo derruba a transferencia INTEIRA", async () => {
      // O pior desfecho e sair de um lado e nao entrar no outro: a mercadoria
      // desaparece do sistema enquanto esta num caminhao.
      const loja = await request(h.app.getHttpServer())
        .post(`${api}/inventory/warehouses`)
        .set("Authorization", auth)
        .send({ branchId, code: "LOJA2", name: "Loja 2" })
        .expect(201);

      await request(h.app.getHttpServer())
        .post(`${api}/inventory/transfers`)
        .set("Authorization", auth)
        .send({ origemId: deposito, destinoId: loja.body.id, productId: produto, quantity: "5" })
        .expect(409);

      const destino = await request(h.app.getHttpServer())
        .get(`${api}/inventory/balances?productId=${produto}`)
        .set("Authorization", auth)
        .expect(200);
      // Nem a entrada ficou: a transacao caiu inteira.
      expect(destino.body.items).toHaveLength(0);
    });

    it("estornar uma perna estorna as DUAS", async () => {
      const loja = await request(h.app.getHttpServer())
        .post(`${api}/inventory/warehouses`)
        .set("Authorization", auth)
        .send({ branchId, code: "LOJA3", name: "Loja 3" })
        .expect(201);
      await lancar({ kind: "in", quantity: "10" }).expect(201);
      const transferencia = await request(h.app.getHttpServer())
        .post(`${api}/inventory/transfers`)
        .set("Authorization", auth)
        .send({ origemId: deposito, destinoId: loja.body.id, productId: produto, quantity: "4" })
        .expect(201);

      await request(h.app.getHttpServer())
        .post(`${api}/inventory/moves/${transferencia.body.saida.id}/reverse`)
        .set("Authorization", auth)
        .send({ reason: "transferência lançada por engano" })
        .expect(201);

      const saldos = await request(h.app.getHttpServer())
        .get(`${api}/inventory/balances?productId=${produto}`)
        .set("Authorization", auth)
        .expect(200);
      const porDeposito = Object.fromEntries(
        saldos.body.items.map((l: { warehouseId: string; quantity: string }) => [
          l.warehouseId,
          l.quantity,
        ]),
      );
      expect(porDeposito[deposito]).toBe("10.000000");
      expect(porDeposito[loja.body.id]).toBe("0.000000");
    });
  });

  describe("o custo viaja com a mercadoria", () => {
    it("a transferencia leva o custo medio da origem para o destino", async () => {
      // Sem isso, transferir para um deposito que ainda nao tem o produto
      // criava a linha de saldo com custo ZERO: o custo da mercadoria era
      // destruido pela transferencia, nao movido. O estoque continuava certo em
      // quantidade e errado em dinheiro - a divergencia mais dificil de achar.
      const loja = await request(h.app.getHttpServer())
        .post(`${api}/inventory/warehouses`)
        .set("Authorization", auth)
        .send({ branchId, code: "LOJA-C", name: "Loja custo" })
        .expect(201);

      await lancar({ kind: "in", quantity: "10", unitCost: "7.50" }).expect(201);
      await request(h.app.getHttpServer())
        .post(`${api}/inventory/transfers`)
        .set("Authorization", auth)
        .send({ origemId: deposito, destinoId: loja.body.id, productId: produto, quantity: "4" })
        .expect(201);

      const saldos = await request(h.app.getHttpServer())
        .get(`${api}/inventory/balances?productId=${produto}`)
        .set("Authorization", auth)
        .expect(200);
      const destino = saldos.body.items.find(
        (l: { warehouseId: string }) => l.warehouseId === loja.body.id,
      );
      expect(Number(destino.averageCost)).toBeCloseTo(7.5, 6);
    });
  });

  describe("ajuste", () => {
    it("a rota de ajuste NAO aceita tipo de entrada ou saida comum", async () => {
      // O remapeamento que existia aqui - "o que nao for `adjust_out` vira
      // `adjust_in`" - transformava um `kind: "out"` em ENTRADA de estoque.
      const res = await request(h.app.getHttpServer())
        .post(`${api}/inventory/adjustments`)
        .set("Authorization", auth)
        .send({ warehouseId: deposito, productId: produto, kind: "out", quantity: "1" })
        .expect(400);
      expect(JSON.stringify(res.body)).toMatch(/kind/);
    });

    it("ajuste para baixo SUBTRAI, e nao soma", async () => {
      await lancar({ kind: "in", quantity: "10" }).expect(201);
      await request(h.app.getHttpServer())
        .post(`${api}/inventory/adjustments`)
        .set("Authorization", auth)
        .send({ warehouseId: deposito, productId: produto, kind: "adjust_out", quantity: "3" })
        .expect(201);
      expect(await saldoDoProduto()).toBe("7.000000");
    });
  });

  describe("estorno concorrente", () => {
    it("dois estornos do mesmo movimento nao dobram a volta", async () => {
      // A conferencia previa nao pega dois cliques ao mesmo tempo; quem garante
      // e o indice unico em `reverses_id`.
      const entrada = await lancar({ kind: "in", quantity: "10" }).expect(201);
      const rota = `${api}/inventory/moves/${entrada.body.id}/reverse`;

      const respostas = await Promise.all([
        request(h.app.getHttpServer()).post(rota).set("Authorization", auth).send({}),
        request(h.app.getHttpServer()).post(rota).set("Authorization", auth).send({}),
      ]);

      expect(respostas.filter((r) => r.status === 201)).toHaveLength(1);
      expect(await saldoDoProduto()).toBe("0.000000");
    });
  });

  describe("deposito", () => {
    it("desativar deixou de ser irreversivel: da para religar", async () => {
      const temporario = await request(h.app.getHttpServer())
        .post(`${api}/inventory/warehouses`)
        .set("Authorization", auth)
        .send({ branchId, code: "TMP", name: "Temporário" })
        .expect(201);

      await request(h.app.getHttpServer())
        .delete(`${api}/inventory/warehouses/${temporario.body.id}`)
        .set("Authorization", auth)
        .expect(204);

      const religado = await request(h.app.getHttpServer())
        .patch(`${api}/inventory/warehouses/${temporario.body.id}`)
        .set("Authorization", auth)
        .send({ isActive: true, allowNegative: true })
        .expect(200);

      expect(religado.body.isActive).toBe(true);
      // A politica de saldo negativo deixou de ser congelada na criacao: e ela
      // que muda com a rotina da loja.
      expect(religado.body.allowNegative).toBe(true);
    });
  });

  describe("saldo negativo", () => {
    it("por padrao, a saida maior que o saldo e RECUSADA", async () => {
      // Saldo negativo e quase sempre lancamento faltando. Deixar passar
      // transforma o numero da tela em palpite.
      await lancar({ kind: "in", quantity: "3" }).expect(201);
      const res = await lancar({ kind: "out", quantity: "5" }).expect(409);
      expect(res.body.message).toMatch(/saldo insuficiente/i);
      expect(await saldoDoProduto()).toBe("3.000000");
    });

    it("o deposito que permite negativo aceita - e a politica e dele", async () => {
      // Numa loja movimentada a nota de entrada chega depois da venda, e
      // recusar a saida faria a fila parar por um problema administrativo.
      const balcao = await request(h.app.getHttpServer())
        .post(`${api}/inventory/warehouses`)
        .set("Authorization", auth)
        .send({ branchId, code: "BALCAO", name: "Balcão", allowNegative: true })
        .expect(201);

      await request(h.app.getHttpServer())
        .post(`${api}/inventory/moves`)
        .set("Authorization", auth)
        .send({ warehouseId: balcao.body.id, productId: produto, kind: "out", quantity: "2" })
        .expect(201);
    });
  });

  describe("inventario", () => {
    it("conta, mostra a divergencia, e o fechamento vira AJUSTE no livro", async () => {
      await lancar({ kind: "in", quantity: "10" }).expect(201);

      const contagem = await request(h.app.getHttpServer())
        .post(`${api}/inventory/counts`)
        .set("Authorization", auth)
        .send({ warehouseId: deposito, notes: "contagem de segunda" })
        .expect(201);

      const linha = await request(h.app.getHttpServer())
        .post(`${api}/inventory/counts/${contagem.body.id}/items`)
        .set("Authorization", auth)
        .send({ productId: produto, countedQuantity: "8" })
        .expect(201);
      // O esperado e capturado na ANOTACAO, e nao no fechamento: recalcular
      // depois faria a divergencia mudar sozinha, e quem contou seria
      // contestado por um numero que nunca viu.
      expect(linha.body.expectedQuantity).toBe("10.000000");
      expect(linha.body.difference).toBe("-2");

      const fechada = await request(h.app.getHttpServer())
        .post(`${api}/inventory/counts/${contagem.body.id}/close`)
        .set("Authorization", auth)
        .expect(201);
      expect(fechada.body.divergentes).toBe(1);
      expect(fechada.body.ajustes).toBe(1);

      // O saldo virou 8 POR MOVIMENTO, e nao por escrita direta.
      expect(await saldoDoProduto()).toBe("8.000000");
      const historico = await request(h.app.getHttpServer())
        .get(`${api}/inventory/products/${produto}/history`)
        .set("Authorization", auth)
        .expect(200);
      expect(historico.body[0].kind).toBe("adjust_out");
      expect(historico.body[0].origin).toBe("count");
    });

    it("a contagem respeita a unidade: fracao em UN nao entra", async () => {
      // Sem esta conferencia, a fracao entrava pela contagem e o FECHAMENTO
      // gerava um ajuste fracionado, passando por baixo da regra que o
      // lancamento faz valer.
      const contagem = await request(h.app.getHttpServer())
        .post(`${api}/inventory/counts`)
        .set("Authorization", auth)
        .send({ warehouseId: deposito })
        .expect(201);

      const res = await request(h.app.getHttpServer())
        .post(`${api}/inventory/counts/${contagem.body.id}/items`)
        .set("Authorization", auth)
        .send({ productId: produto, countedQuantity: "8.5" })
        .expect(400);
      expect(res.body.message).toMatch(/fração/i);
    });

    it("recontar o mesmo produto SUBSTITUI a anotacao", async () => {
      // Duas linhas divergentes do mesmo item gerariam dois ajustes, e o
      // segundo desfaria parte do primeiro.
      await lancar({ kind: "in", quantity: "10" }).expect(201);
      const contagem = await request(h.app.getHttpServer())
        .post(`${api}/inventory/counts`)
        .set("Authorization", auth)
        .send({ warehouseId: deposito })
        .expect(201);
      const rota = `${api}/inventory/counts/${contagem.body.id}/items`;

      await request(h.app.getHttpServer())
        .post(rota)
        .set("Authorization", auth)
        .send({ productId: produto, countedQuantity: "8" })
        .expect(201);
      await request(h.app.getHttpServer())
        .post(rota)
        .set("Authorization", auth)
        .send({ productId: produto, countedQuantity: "9" })
        .expect(201);

      const detalhe = await request(h.app.getHttpServer())
        .get(`${api}/inventory/counts/${contagem.body.id}`)
        .set("Authorization", auth)
        .expect(200);
      expect(detalhe.body.itens).toHaveLength(1);
      expect(detalhe.body.itens[0].countedQuantity).toBe("9.000000");
    });

    it("sem divergencia, fechar nao gera movimento nenhum", async () => {
      await lancar({ kind: "in", quantity: "10" }).expect(201);
      const contagem = await request(h.app.getHttpServer())
        .post(`${api}/inventory/counts`)
        .set("Authorization", auth)
        .send({ warehouseId: deposito })
        .expect(201);
      await request(h.app.getHttpServer())
        .post(`${api}/inventory/counts/${contagem.body.id}/items`)
        .set("Authorization", auth)
        .send({ productId: produto, countedQuantity: "10" })
        .expect(201);

      const fechada = await request(h.app.getHttpServer())
        .post(`${api}/inventory/counts/${contagem.body.id}/close`)
        .set("Authorization", auth)
        .expect(201);
      expect(fechada.body.divergentes).toBe(0);
      expect(fechada.body.ajustes).toBe(0);
    });

    it("uma contagem aberta por deposito, no maximo", async () => {
      await request(h.app.getHttpServer())
        .post(`${api}/inventory/counts`)
        .set("Authorization", auth)
        .send({ warehouseId: deposito })
        .expect(201);
      const segunda = await request(h.app.getHttpServer())
        .post(`${api}/inventory/counts`)
        .set("Authorization", auth)
        .send({ warehouseId: deposito })
        .expect(400);
      expect(segunda.body.message).toMatch(/já existe uma contagem aberta/i);
    });

    it("contagem cancelada NAO gera ajuste, e fica no historico", async () => {
      await lancar({ kind: "in", quantity: "10" }).expect(201);
      const contagem = await request(h.app.getHttpServer())
        .post(`${api}/inventory/counts`)
        .set("Authorization", auth)
        .send({ warehouseId: deposito })
        .expect(201);
      await request(h.app.getHttpServer())
        .post(`${api}/inventory/counts/${contagem.body.id}/items`)
        .set("Authorization", auth)
        .send({ productId: produto, countedQuantity: "3" })
        .expect(201);

      await request(h.app.getHttpServer())
        .post(`${api}/inventory/counts/${contagem.body.id}/cancel`)
        .set("Authorization", auth)
        .expect(204);

      expect(await saldoDoProduto()).toBe("10.000000");
      const lista = await request(h.app.getHttpServer())
        .get(`${api}/inventory/counts`)
        .set("Authorization", auth)
        .expect(200);
      expect(lista.body[0].status).toBe("cancelled");
    });
  });

  describe("minimo e maximo", () => {
    it("o alerta traz o que esta abaixo do minimo, e so isso", async () => {
      await lancar({ kind: "in", quantity: "5" }).expect(201);
      await request(h.app.getHttpServer())
        .post(`${api}/inventory/limits`)
        .set("Authorization", auth)
        .send({ warehouseId: deposito, productId: produto, minimum: "10", maximum: "100" })
        .expect(204);

      const abaixo = await request(h.app.getHttpServer())
        .get(`${api}/inventory/balances?belowMinimum=true`)
        .set("Authorization", auth)
        .expect(200);
      expect(abaixo.body.items).toHaveLength(1);
      expect(abaixo.body.items[0].minimum).toBe("10.000000");

      await lancar({ kind: "in", quantity: "20" }).expect(201);
      const depois = await request(h.app.getHttpServer())
        .get(`${api}/inventory/balances?belowMinimum=true`)
        .set("Authorization", auth)
        .expect(200);
      expect(depois.body.items).toHaveLength(0);
    });

    it("salvar so o minimo NAO apaga o maximo", async () => {
      // O mesmo defeito que a Fase 5 corrigiu no PATCH: gravar os dois sempre
      // fazia salvar um apagar o outro em silencio.
      const limites = `${api}/inventory/limits`;
      await request(h.app.getHttpServer())
        .post(limites)
        .set("Authorization", auth)
        .send({ warehouseId: deposito, productId: produto, minimum: "10", maximum: "100" })
        .expect(204);

      await request(h.app.getHttpServer())
        .post(limites)
        .set("Authorization", auth)
        .send({ warehouseId: deposito, productId: produto, minimum: "20" })
        .expect(204);

      const res = await request(h.app.getHttpServer())
        .get(`${api}/inventory/balances?productId=${produto}`)
        .set("Authorization", auth)
        .expect(200);
      expect(res.body.items[0].minimum).toBe("20.000000");
      expect(res.body.items[0].maximum).toBe("100.000000");
    });

    it("mandar o campo VAZIO apaga o limite - ausente e vazio sao coisas diferentes", async () => {
      const limites = `${api}/inventory/limits`;
      await request(h.app.getHttpServer())
        .post(limites)
        .set("Authorization", auth)
        .send({ warehouseId: deposito, productId: produto, minimum: "10", maximum: "100" })
        .expect(204);
      await request(h.app.getHttpServer())
        .post(limites)
        .set("Authorization", auth)
        .send({ warehouseId: deposito, productId: produto, maximum: "" })
        .expect(204);

      const res = await request(h.app.getHttpServer())
        .get(`${api}/inventory/balances?productId=${produto}`)
        .set("Authorization", auth)
        .expect(200);
      expect(res.body.items[0].minimum).toBe("10.000000");
      expect(res.body.items[0].maximum).toBeNull();
    });

    it("maximo abaixo do minimo e recusado: seria alerta que nunca desliga", async () => {
      await request(h.app.getHttpServer())
        .post(`${api}/inventory/limits`)
        .set("Authorization", auth)
        .send({ warehouseId: deposito, productId: produto, minimum: "10", maximum: "5" })
        .expect(400);
    });
  });

  describe("reconciliacao", () => {
    it("com o saldo mantido pelo gatilho, nao ha divergencia a relatar", async () => {
      await lancar({ kind: "in", quantity: "10" }).expect(201);
      await lancar({ kind: "out", quantity: "3" }).expect(201);

      const res = await request(h.app.getHttpServer())
        .post(`${api}/inventory/reconcile`)
        .set("Authorization", auth)
        .send({ fix: false })
        .expect(201);

      expect(res.body.divergentes).toHaveLength(0);
      expect(res.body.conferidos).toBeGreaterThan(0);
    });

    it("um saldo adulterado por fora e ENCONTRADO, e corrigido a partir do livro", async () => {
      // O caso que justifica a rotina existir: banco restaurado de backup
      // parcial, ou carga feita fora da aplicacao. O livro e a verdade; o saldo
      // e que se reescreve.
      await lancar({ kind: "in", quantity: "10" }).expect(201);
      await h.db.execute(
        sql`UPDATE inventory_balances SET quantity = 999 WHERE company_id = ${companyId}`,
      );

      const relatorio = await request(h.app.getHttpServer())
        .post(`${api}/inventory/reconcile`)
        .set("Authorization", auth)
        .send({ fix: true })
        .expect(201);

      expect(relatorio.body.divergentes).toHaveLength(1);
      expect(relatorio.body.corrigidos).toBe(1);
      expect(await saldoDoProduto()).toBe("10.000000");
    });
  });
});
