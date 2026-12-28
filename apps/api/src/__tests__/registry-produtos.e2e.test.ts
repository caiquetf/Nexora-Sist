import { companyModules } from "@nexora/core";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createHarness, seedUser, type Harness } from "./app.harness";

const api = "/api/v1";

/**
 * Produtos, categorias e unidades, pela borda HTTP.
 *
 * O criterio de saida da fase depende desta rota, e os casos abaixo cobrem o
 * que so quebra em producao: a busca que nao acha o que existe, a categoria que
 * esconde o que esta abaixo dela, e o codigo de barras que so falha no balcao.
 */
describe("catalogo de produtos", () => {
  let h: Harness;
  let auth: string;
  let companyId: string;
  let unidade: string;

  beforeAll(async () => {
    h = await createHarness();
  });
  afterAll(() => h.close());

  beforeEach(async () => {
    await h.reset();
    const user = await seedUser(h.db, { role: "admin" });
    companyId = user.companyId;
    const { body } = await request(h.app.getHttpServer())
      .post(`${api}/auth/login`)
      .send({ email: user.email, password: user.password })
      .expect(200);
    auth = `Bearer ${body.accessToken}`;

    await h.db.insert(companyModules).values({
      companyId,
      moduleId: "registry",
      isActive: true,
      activatedAt: new Date(),
    });

    const un = await request(h.app.getHttpServer())
      .post(`${api}/registry/units`)
      .set("Authorization", auth)
      .send({ code: "unt", name: "Unidade", decimals: 0 })
      .expect(201);
    unidade = un.body.id;
  });

  const criarProduto = (corpo: Record<string, unknown>) =>
    request(h.app.getHttpServer())
      .post(`${api}/registry/products`)
      .set("Authorization", auth)
      .send({ unitId: unidade, ...corpo });

  const listar = (consulta = "") =>
    request(h.app.getHttpServer())
      .get(`${api}/registry/products${consulta}`)
      .set("Authorization", auth);

  const criarCategoria = (corpo: Record<string, unknown>) =>
    request(h.app.getHttpServer())
      .post(`${api}/registry/categories`)
      .set("Authorization", auth)
      .send(corpo);

  describe("preco de compra", () => {
    it("o custo sai da compra e do custo financeiro, e a ficha devolve os tres", async () => {
      const res = await criarProduto({
        name: "Imagem de resina",
        purchasePrice: "59",
        costExtraPercent: "10",
        costPrice: "1",
        salePrice: "120",
      }).expect(201);
      // O custo enviado e ignorado: com compra, quem calcula e o banco.
      expect(res.body.costPrice).toBe("64.900000");
      expect(res.body.purchasePrice).toBe("59.000000");
      expect(res.body.costExtraPercent).toBe("10.0000");
    });

    it("tirar a compra deixa o custo ser digitado de novo", async () => {
      const criado = await criarProduto({ name: "Vela", purchasePrice: "5" }).expect(201);
      const res = await request(h.app.getHttpServer())
        .patch(`${api}/registry/products/${criado.body.id}`)
        .set("Authorization", auth)
        .send({ purchasePrice: "", costExtraPercent: "", costPrice: "7" })
        .expect(200);
      expect(res.body.purchasePrice).toBeNull();
      expect(res.body.costPrice).toBe("7.000000");
    });

    it("corrigir so o nome nao mexe na compra nem no custo", async () => {
      const criado = await criarProduto({
        name: "Terco",
        purchasePrice: "10",
        costExtraPercent: "20",
      }).expect(201);
      const res = await request(h.app.getHttpServer())
        .patch(`${api}/registry/products/${criado.body.id}`)
        .set("Authorization", auth)
        .send({ name: "Terço de madeira" })
        .expect(200);
      expect(res.body.purchasePrice).toBe("10.000000");
      expect(res.body.costPrice).toBe("12.000000");
    });

    it("recusa custo financeiro acima de 1000%", async () => {
      await criarProduto({ name: "X", purchasePrice: "1", costExtraPercent: "1001" }).expect(400);
    });
  });

  describe("codigo automatico", () => {
    // O padrao do Venda Plus, que a loja ja tem em milhares de etiquetas:
    // "1", o numero do produto em 11 digitos e o verificador do EAN-13.
    it("sem codigo nenhum, gera o SKU e o codigo de barras do proximo numero", async () => {
      const a = await criarProduto({ name: "Vela de 7 dias" }).expect(201);
      const b = await criarProduto({ name: "Incenso" }).expect(201);
      expect(a.body.sku).toBe("0000000001");
      expect(a.body.barcode).toBe("1000000000016");
      expect(b.body.sku).toBe("0000000002");
      expect(b.body.barcode).toBe("1000000000023");
    });

    it("continua depois do maior numero ja usado - inclusive o que veio do Venda Plus", async () => {
      // O produto 2515 importado com a etiqueta dele. O primeiro novo depois da
      // importacao nao pode nascer com o numero de um importado.
      await criarProduto({ sku: "0000002515", barcode: "1000000025156", name: "Imagem" }).expect(
        201,
      );
      const novo = await criarProduto({ name: "Terço" }).expect(201);
      expect(novo.body.barcode).toBe("1000000025163");
      expect(novo.body.sku).toBe("0000002516");
    });

    it("conta o numero de um produto excluido: a etiqueta dele pode seguir colada", async () => {
      const velho = await criarProduto({ name: "Saiu de linha" }).expect(201);
      await request(h.app.getHttpServer())
        .delete(`${api}/registry/products/${velho.body.id}`)
        .set("Authorization", auth)
        .expect((r) => expect(r.status).toBeLessThan(300));
      const novo = await criarProduto({ name: "Novo" }).expect(201);
      expect(novo.body.barcode).not.toBe(velho.body.barcode);
    });

    it("o codigo informado vale; so o que falta e gerado", async () => {
      const deFabrica = await criarProduto({
        sku: "VELA-01",
        barcode: "7891234567895",
        name: "Vela de fabrica",
      }).expect(201);
      expect(deFabrica.body.barcode).toBe("7891234567895");

      const soSku = await criarProduto({ sku: "VELA-02", name: "Vela" }).expect(201);
      expect(soSku.body.sku).toBe("VELA-02");
      expect(soSku.body.barcode).toMatch(/^1\d{12}$/);
    });

    it("cadastros ao mesmo tempo nunca saem com o mesmo numero", async () => {
      // Sem a trava, os dois leriam o mesmo maior e gerariam o mesmo codigo -
      // e o segundo bip venderia o produto errado.
      const respostas = await Promise.all(
        Array.from({ length: 6 }, (_, i) => criarProduto({ name: `Ao mesmo tempo ${i}` })),
      );
      for (const r of respostas) expect(r.status).toBe(201);
      const codigos = new Set(respostas.map((r) => r.body.barcode));
      expect(codigos.size).toBe(6);
    });
  });

  describe("unidades", () => {
    it("guarda o codigo em maiuscula", async () => {
      // "un" e "UN" sao a mesma unidade. Deixar as duas entrarem quebraria
      // qualquer agrupamento e poria duas linhas iguais na tela.
      const res = await request(h.app.getHttpServer())
        .get(`${api}/registry/units`)
        .set("Authorization", auth)
        .expect(200);
      // Criada como "unt" no preparo; a lista tem tambem as unidades padrao.
      expect(res.body.find((u: { id: string }) => u.id === unidade).code).toBe("UNT");
    });

    it("recusa o mesmo codigo duas vezes, como CONFLITO e nao como erro interno", async () => {
      // O Drizzle embrulha a falha numa mensagem sobre a consulta e guarda o
      // erro do driver em `cause`. Olhando so o embrulho, a violacao de indice
      // unico chegava ao operador como 500 - e o cadastro parecia quebrado em
      // vez de duplicado.
      const res = await request(h.app.getHttpServer())
        .post(`${api}/registry/units`)
        .set("Authorization", auth)
        .send({ code: "UN", name: "Outra" })
        .expect(409);
      expect(res.body.message).toMatch(/já existe/i);
    });

    it("o mesmo vale para o codigo do produto", async () => {
      await criarProduto({ sku: "REPETIDO", name: "Produto" }).expect(201);
      const res = await criarProduto({ sku: "REPETIDO", name: "Outro" }).expect(409);
      expect(res.body.message).toMatch(/já existe um produto/i);
    });
  });

  describe("codigo de barras", () => {
    it("recusa GTIN com digito verificador trocado", async () => {
      // O codigo errado nao aparece no cadastro: aparece meses depois, no
      // balcao, quando o leitor bipa e nao acha nada.
      const res = await criarProduto({
        sku: "P1",
        name: "Produto",
        barcode: "7891234567896",
      }).expect(400);
      expect(res.body.details).toContainEqual(expect.objectContaining({ field: "barcode" }));
    });

    it("aceita GTIN valido e guarda so os digitos", async () => {
      const res = await criarProduto({
        sku: "P1",
        name: "Produto",
        barcode: "789-1234.567895",
      }).expect(201);
      expect(res.body.barcode).toBe("7891234567895");
    });
  });

  describe("preco", () => {
    it("guarda o decimal exato, sem passar por ponto flutuante", async () => {
      // `0.1 + 0.2` em `number` nao e `0.3`. Num ERP essa diferenca vira
      // centavo que ninguem explica.
      const res = await criarProduto({
        sku: "P1",
        name: "Produto",
        salePrice: "19.99",
        costPrice: "12.345678",
      }).expect(201);
      expect(res.body.salePrice).toBe("19.990000");
      expect(res.body.costPrice).toBe("12.345678");
    });

    it("recusa preco com virgula", async () => {
      await criarProduto({ sku: "P1", name: "Produto", salePrice: "19,99" }).expect(400);
    });

    it("aceita preco zero: brinde e amostra existem", async () => {
      await criarProduto({ sku: "P1", name: "Brinde", salePrice: "0" }).expect(201);
    });
  });

  describe("busca", () => {
    beforeEach(async () => {
      await criarProduto({ sku: "ACU-001", name: "Açúcar Cristal 1kg" }).expect(201);
      await criarProduto({ sku: "CAF-002", name: "Café Torrado 500g" }).expect(201);
      await criarProduto({ sku: "REF-003", name: "Refrigerante Cola 2L" }).expect(201);
    });

    it("acha sem acento o que foi cadastrado com acento", async () => {
      // Ninguem digita acento na busca.
      const res = await listar("?q=acucar").expect(200);
      expect(res.body.items).toHaveLength(1);
      expect(res.body.items[0].name).toBe("Açúcar Cristal 1kg");
    });

    it("acha por palavra no MEIO do nome", async () => {
      const res = await listar("?q=cristal").expect(200);
      expect(res.body.items).toHaveLength(1);
    });

    it("duas palavras exigem AS DUAS", async () => {
      expect((await listar("?q=acucar+cristal").expect(200)).body.items).toHaveLength(1);
      expect((await listar("?q=acucar+torrado").expect(200)).body.items).toHaveLength(0);
    });

    it("acha pelo codigo do produto", async () => {
      const res = await listar("?q=REF-003").expect(200);
      expect(res.body.items).toHaveLength(1);
    });

    it("busca com pontuacao so nao filtra nada, em vez de dar erro", async () => {
      // `to_tsquery` recusa consulta vazia com erro de sintaxe. Quem digita
      // "!!!" merece a lista, nao um 500.
      const res = await listar("?q=%21%21%21").expect(200);
      expect(res.body.total).toBe(3);
    });

    it("a busca acompanha o nome corrigido", async () => {
      // Um nome corrigido que nao atualizasse o texto de busca deixaria o
      // produto encontravel apenas pelo nome ANTIGO - e ninguem descobre isso
      // ate procurar.
      const criado = await criarProduto({ sku: "TRO-004", name: "Nome Errado" }).expect(201);
      await request(h.app.getHttpServer())
        .patch(`${api}/registry/products/${criado.body.id}`)
        .set("Authorization", auth)
        .send({ name: "Manteiga Extra" })
        .expect(200);

      expect((await listar("?q=manteiga").expect(200)).body.items).toHaveLength(1);
      expect((await listar("?q=errado").expect(200)).body.items).toHaveLength(0);
    });
  });

  describe("PATCH parcial", () => {
    it("corrigir o nome nao pode apagar as unidades alternativas", async () => {
      // `baseProduto.partial()` do Zod nao remove os `.default()`: o corpo
      // `{"name":"..."}` chegava ao servico com `units: []`, e o servico
      // substitui a lista inteira - a caixa com 12 unidades sumia do cadastro
      // sem ninguem ter pedido. A tela escondia o defeito porque o formulario
      // reenvia tudo; quem integra pela API perdia a conversao.
      const caixa = await request(h.app.getHttpServer())
        .post(`${api}/registry/units`)
        .set("Authorization", auth)
        .send({ code: "cxt", name: "Caixa", decimals: 0 })
        .expect(201);

      const criado = await criarProduto({
        sku: "PAT-001",
        name: "Nome Errado",
        units: [{ unitId: caixa.body.id, factor: "12" }],
      }).expect(201);

      await request(h.app.getHttpServer())
        .patch(`${api}/registry/products/${criado.body.id}`)
        .set("Authorization", auth)
        .send({ name: "Sabao em Po" })
        .expect(200);

      const res = await request(h.app.getHttpServer())
        .get(`${api}/registry/products/${criado.body.id}`)
        .set("Authorization", auth)
        .expect(200);
      expect(res.body.name).toBe("Sabao em Po");
      expect(res.body.units).toHaveLength(1);
      expect(res.body.units[0].factor).toMatch(/^12/);
    });

    it("campo vazio APAGA o valor, em vez de nao fazer nada", async () => {
      // O outro lado do PATCH parcial: enquanto vazio virava `undefined`, a
      // chave sumia do corpo e a API lia "nao mexa". Nao havia como corrigir um
      // codigo de barras errado nem tirar o produto da categoria - a tela
      // respondia "salvo" e o valor continuava la, o que so aparece no balcao
      // quando o leitor bipa o codigo do produto errado.
      const bebidas = await criarCategoria({ name: "Bebidas Vazias" }).expect(201);
      const criado = await criarProduto({
        sku: "LIM-001",
        name: "Produto com engano",
        barcode: "7891234567895",
        categoryId: bebidas.body.id,
      }).expect(201);

      await request(h.app.getHttpServer())
        .patch(`${api}/registry/products/${criado.body.id}`)
        .set("Authorization", auth)
        .send({ barcode: "", categoryId: "" })
        .expect(200);

      const res = await request(h.app.getHttpServer())
        .get(`${api}/registry/products/${criado.body.id}`)
        .set("Authorization", auth)
        .expect(200);
      expect(res.body.barcode).toBeNull();
      expect(res.body.categoryId).toBeNull();
      // E o que NAO foi mencionado continua de pe.
      expect(res.body.name).toBe("Produto com engano");
    });

    it("renomear a unidade nao pode zerar as casas decimais dela", async () => {
      // Mesma causa, consequencia pior: a unidade de peso volta para zero casas
      // e toda quantidade fracionada passa a ser arredondada na entrada de
      // estoque. Ninguem liga o arredondamento a um PATCH de nome.
      const kg = await request(h.app.getHttpServer())
        .post(`${api}/registry/units`)
        .set("Authorization", auth)
        .send({ code: "kgt", name: "Quilo", decimals: 3 })
        .expect(201);

      await request(h.app.getHttpServer())
        .patch(`${api}/registry/units/${kg.body.id}`)
        .set("Authorization", auth)
        .send({ name: "Quilograma" })
        .expect(200);

      const res = await request(h.app.getHttpServer())
        .get(`${api}/registry/units`)
        .set("Authorization", auth)
        .expect(200);
      const depois = res.body.find((u: { id: string }) => u.id === kg.body.id);
      expect(depois.name).toBe("Quilograma");
      expect(depois.decimals).toBe(3);
    });
  });

  describe("categoria", () => {
    it("filtra a SUBARVORE, e nao so a categoria exata", async () => {
      // Quem escolhe "Bebidas" quer o refrigerante que esta em
      // Bebidas > Nao alcoolicas > Refrigerantes. Filtrar pela categoria exata
      // devolveria vazio, e o operador concluiria que nao ha produto nenhum.
      const bebidas = await criarCategoria({ name: "Bebidas" }).expect(201);
      const naoAlcoolicas = await criarCategoria({
        name: "Nao alcoolicas",
        parentId: bebidas.body.id,
      }).expect(201);
      const refrigerantes = await criarCategoria({
        name: "Refrigerantes",
        parentId: naoAlcoolicas.body.id,
      }).expect(201);

      await criarProduto({
        sku: "REF-003",
        name: "Refrigerante Cola 2L",
        categoryId: refrigerantes.body.id,
      }).expect(201);

      const res = await listar(`?categoryId=${bebidas.body.id}`).expect(200);
      expect(res.body.items).toHaveLength(1);
    });

    it("categoria inexistente devolve lista vazia, e nao a lista inteira", async () => {
      // O modo de falha perigoso: um id errado que "some" do filtro entregaria
      // o catalogo inteiro como se fosse o resultado do filtro.
      await criarProduto({ sku: "P1", name: "Produto" }).expect(201);
      const res = await listar(`?categoryId=01a01111-1111-7111-8111-111111111111`).expect(200);
      expect(res.body.total).toBe(0);
    });

    it("a arvore conta os produtos da subarvore", async () => {
      // E a pergunta seguinte de quem olha a arvore: "posso apagar esta?".
      const bebidas = await criarCategoria({ name: "Bebidas" }).expect(201);
      const refri = await criarCategoria({
        name: "Refrigerantes",
        parentId: bebidas.body.id,
      }).expect(201);
      await criarProduto({ sku: "R1", name: "Cola", categoryId: refri.body.id }).expect(201);

      const res = await request(h.app.getHttpServer())
        .get(`${api}/registry/categories`)
        .set("Authorization", auth)
        .expect(200);
      const raiz = res.body.find((c: { id: string }) => c.id === bebidas.body.id);
      expect(raiz.productCount).toBe(1);
    });

    it("recusa apagar categoria com produto dentro, dizendo quantos", async () => {
      // A acao seguinte de quem le e mover os produtos, nao insistir.
      const cat = await criarCategoria({ name: "Mercearia" }).expect(201);
      await criarProduto({ sku: "P1", name: "Produto", categoryId: cat.body.id }).expect(201);

      const res = await request(h.app.getHttpServer())
        .delete(`${api}/registry/categories/${cat.body.id}`)
        .set("Authorization", auth)
        .expect(409);
      expect(res.body.message).toMatch(/1 produto/);
    });

    it("recusa apagar categoria com subcategoria", async () => {
      const pai = await criarCategoria({ name: "Bebidas" }).expect(201);
      await criarCategoria({ name: "Refrigerantes", parentId: pai.body.id }).expect(201);

      await request(h.app.getHttpServer())
        .delete(`${api}/registry/categories/${pai.body.id}`)
        .set("Authorization", auth)
        .expect(409);
    });

    it("recusa mover a categoria para dentro do proprio ramo", async () => {
      const pai = await criarCategoria({ name: "Bebidas" }).expect(201);
      const filha = await criarCategoria({
        name: "Refrigerantes",
        parentId: pai.body.id,
      }).expect(201);

      const res = await request(h.app.getHttpServer())
        .patch(`${api}/registry/categories/${pai.body.id}`)
        .set("Authorization", auth)
        .send({ parentId: filha.body.id })
        .expect(400);
      expect(res.body.message).toMatch(/ciclo/i);
    });
  });

  describe("unidades alternativas", () => {
    it("guarda a caixa com o fator, e recusa repetir a unidade base", async () => {
      // A unidade base ja e 1 por definicao; declara-la de novo com outro fator
      // faria a conversao depender de qual linha viesse primeiro.
      const caixa = await request(h.app.getHttpServer())
        .post(`${api}/registry/units`)
        .set("Authorization", auth)
        .send({ code: "CXT", name: "Caixa" })
        .expect(201);

      const ok = await criarProduto({
        sku: "REF-003",
        name: "Refrigerante",
        units: [{ unitId: caixa.body.id, factor: "12" }],
      }).expect(201);
      expect(ok.body.units).toHaveLength(1);
      expect(ok.body.units[0].factor).toBe("12.0000000000");

      await criarProduto({
        sku: "REF-004",
        name: "Outro",
        units: [{ unitId: unidade, factor: "1" }],
      }).expect(400);
    });

    it("recusa unidade de outra empresa", async () => {
      // A chave estrangeira garante que existe; ela nao sabe de escopo. Sem
      // esta conferencia, o produto ficaria com uma unidade que a tela nao
      // consegue exibir - a RLS a esconde.
      const outra = await seedUser(h.db, { role: "admin" });
      await h.db.insert(companyModules).values({
        companyId: outra.companyId,
        moduleId: "registry",
        isActive: true,
        activatedAt: new Date(),
      });
      const login = await request(h.app.getHttpServer())
        .post(`${api}/auth/login`)
        .send({ email: outra.email, password: outra.password })
        .expect(200);
      const unidadeAlheia = await request(h.app.getHttpServer())
        .post(`${api}/registry/units`)
        .set("Authorization", `Bearer ${login.body.accessToken}`)
        .send({ code: "KGT", name: "Quilo", decimals: 3 })
        .expect(201);

      await criarProduto({ sku: "P1", name: "Produto", unitId: unidadeAlheia.body.id }).expect(404);
    });
  });

  describe("isolamento e permissao", () => {
    it("produto de outra empresa nao aparece na lista nem pelo id", async () => {
      await criarProduto({ sku: "P1", name: "Produto" }).expect(201);

      const outra = await seedUser(h.db, { role: "admin" });
      await h.db.insert(companyModules).values({
        companyId: outra.companyId,
        moduleId: "registry",
        isActive: true,
        activatedAt: new Date(),
      });
      const login = await request(h.app.getHttpServer())
        .post(`${api}/auth/login`)
        .send({ email: outra.email, password: outra.password })
        .expect(200);

      const res = await request(h.app.getHttpServer())
        .get(`${api}/registry/products`)
        .set("Authorization", `Bearer ${login.body.accessToken}`)
        .expect(200);
      expect(res.body.total).toBe(0);
    });

    it("operador nao cria produto: o padrao poe isso em gerencia", async () => {
      // Cliente novo chega pelo balcao e o operador cadastra. Produto novo e
      // decisao de quem define preco e tributacao.
      const op = await seedUser(h.db, { role: "operator", companyId });
      const login = await request(h.app.getHttpServer())
        .post(`${api}/auth/login`)
        .send({ email: op.email, password: op.password })
        .expect(200);

      await request(h.app.getHttpServer())
        .post(`${api}/registry/products`)
        .set("Authorization", `Bearer ${login.body.accessToken}`)
        .send({ unitId: unidade, sku: "P1", name: "Produto" })
        .expect(403);
    });
  });

  describe("remocao", () => {
    it("e logica, e libera o codigo para um cadastro novo", async () => {
      const criado = await criarProduto({ sku: "P1", name: "Produto" }).expect(201);
      await request(h.app.getHttpServer())
        .delete(`${api}/registry/products/${criado.body.id}`)
        .set("Authorization", auth)
        .expect(204);

      expect((await listar().expect(200)).body.total).toBe(0);
      await criarProduto({ sku: "P1", name: "Produto novo" }).expect(201);
    });
  });
});
