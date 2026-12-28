import { companyModules } from "@nexora/core";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createHarness, seedUser, type Harness } from "./app.harness";

const api = "/api/v1";

/**
 * Importacao de produtos por CSV.
 *
 * O risco 10 do briefing: migrar do ERP legado e o obstaculo COMERCIAL da
 * venda. Quem ja tem quinze mil produtos num sistema antigo nao troca de ERP se
 * precisar redigitar tudo - e um importador que exige o arquivo num formato
 * exato, sem dizer o que esta errado, e o mesmo que nao existir.
 */
describe("importacao de produtos", () => {
  let h: Harness;
  let auth: string;
  let companyId: string;

  beforeAll(async () => {
    h = await createHarness();
  });
  afterAll(() => h.close());

  beforeEach(async () => {
    await h.reset();
    const user = await seedUser(h.db, { role: "owner" });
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

    await request(h.app.getHttpServer())
      .post(`${api}/registry/units`)
      .set("Authorization", auth)
      .send({ code: "UNT", name: "Unidade" })
      .expect(201);
  });

  const previa = (content: string) =>
    request(h.app.getHttpServer())
      .post(`${api}/registry/imports/products/preview`)
      .set("Authorization", auth)
      .send({ content });

  const importar = (content: string, mapping: Record<string, string>, dryRun = false) =>
    request(h.app.getHttpServer())
      .post(`${api}/registry/imports/products`)
      .set("Authorization", auth)
      .send({ content, mapping, dryRun });

  const listar = (consulta = "") =>
    request(h.app.getHttpServer())
      .get(`${api}/registry/products${consulta}`)
      .set("Authorization", auth);

  const MAPA = { sku: "codigo", name: "descricao", salePrice: "preco" };
  const ARQUIVO = "codigo;descricao;preco\nP1;Arroz Tipo 1;10.50\nP2;Feijao Carioca;8.90\n";

  describe("a previa", () => {
    it("descobre o separador e adivinha o mapeamento", async () => {
      // A alternativa e o cliente mapear onze colunas a mao antes de ver
      // qualquer resultado - e e nesse passo que a importacao e abandonada.
      const res = await previa(ARQUIVO).expect(200);
      expect(res.body.separador).toBe(";");
      expect(res.body.colunas).toEqual(["codigo", "descricao", "preco"]);
      expect(res.body.sugestao.sku).toBe("codigo");
      expect(res.body.sugestao.name).toBe("descricao");
      expect(res.body.sugestao.salePrice).toBe("preco");
      expect(res.body.linhas).toBe(2);
    });

    it("adivinha tambem com os nomes do Excel brasileiro, com acento", async () => {
      const res = await previa("Código;Descrição;Preço de Venda\nP1;Arroz;1\n").expect(200);
      expect(res.body.sugestao.sku).toBe("codigo");
      expect(res.body.sugestao.salePrice).toBe("preco_de_venda");
    });

    it("nao grava nada", async () => {
      await previa(ARQUIVO).expect(200);
      expect((await listar().expect(200)).body.total).toBe(0);
    });
  });

  describe("o ensaio", () => {
    it("conta o que faria e nao grava", async () => {
      // O caminho seguro de conferir: ler o relatorio ANTES de sujar a base. A
      // alternativa e descobrir o erro com os dados ja dentro.
      const res = await importar(ARQUIVO, MAPA, true).expect(200);
      expect(res.body.ensaio).toBe(true);
      expect(res.body.criados).toBe(2);
      expect(res.body.atualizados).toBe(0);
      expect((await listar().expect(200)).body.total).toBe(0);
    });

    it("e o PADRAO quando o campo nao vem", async () => {
      // Quem esquecer o campo faz um ensaio, e nao uma gravacao em massa. O
      // caminho perigoso tem de ser escolhido.
      const res = await request(h.app.getHttpServer())
        .post(`${api}/registry/imports/products`)
        .set("Authorization", auth)
        .send({ content: ARQUIVO, mapping: MAPA })
        .expect(200);
      expect(res.body.ensaio).toBe(true);
      expect((await listar().expect(200)).body.total).toBe(0);
    });
  });

  describe("a gravacao", () => {
    it("cria os produtos do arquivo", async () => {
      const res = await importar(ARQUIVO, MAPA).expect(200);
      expect(res.body.criados).toBe(2);
      expect((await listar().expect(200)).body.total).toBe(2);
    });

    it("rodar o MESMO arquivo de novo atualiza, e nao duplica", async () => {
      // A idempotencia pelo codigo e o que torna seguro rodar de novo - e rodar
      // de novo e o que a pessoa vai fazer, porque a primeira tentativa sempre
      // tem erro.
      await importar(ARQUIVO, MAPA).expect(200);
      const segunda = await importar(ARQUIVO, MAPA).expect(200);

      expect(segunda.body.criados).toBe(0);
      expect(segunda.body.atualizados).toBe(2);
      expect((await listar().expect(200)).body.total).toBe(2);
    });

    it("o arquivo corrigido atualiza o que mudou", async () => {
      await importar(ARQUIVO, MAPA).expect(200);
      await importar("codigo;descricao;preco\nP1;Arroz Tipo 2;12.00\n", MAPA).expect(200);

      const res = await listar("?q=arroz").expect(200);
      expect(res.body.items).toHaveLength(1);
      expect(res.body.items[0].name).toBe("Arroz Tipo 2");
      expect(res.body.items[0].salePrice).toBe("12.000000");
    });

    it("o custo do arquivo vale sobre o preco de compra da ficha", async () => {
      // Com a compra preenchida, o gatilho recalcularia o custo por ela e
      // jogaria fora o do arquivo - calado. O arquivo traz o custo: a compra sai.
      await importar(ARQUIVO, MAPA).expect(200);
      const p1 = (await listar("?code=P1").expect(200)).body.items[0];
      await request(h.app.getHttpServer())
        .patch(`${api}/registry/products/${p1.id}`)
        .set("Authorization", auth)
        .send({ purchasePrice: "59", costExtraPercent: "10" })
        .expect(200);

      await importar("codigo;descricao;custo\nP1;Arroz Tipo 1;7.25\n", {
        ...MAPA,
        costPrice: "custo",
      }).expect(200);

      const ficha = await request(h.app.getHttpServer())
        .get(`${api}/registry/products/${p1.id}`)
        .set("Authorization", auth)
        .expect(200);
      expect(ficha.body.costPrice).toBe("7.250000");
      expect(ficha.body.purchasePrice).toBeNull();
    });

    it("o produto importado e encontravel pela busca", async () => {
      // O texto de busca e montado na importacao. Sem isso, 15 mil produtos
      // entrariam e nenhum apareceria numa busca - e o cliente concluiria que a
      // importacao nao funcionou.
      await importar("codigo;descricao\nP9;Açúcar Cristal\n", MAPA).expect(200);
      expect((await listar("?q=acucar").expect(200)).body.items).toHaveLength(1);
    });
  });

  describe("o relatorio de erro", () => {
    it("importa as linhas boas e recusa as ruins, com linha e coluna", async () => {
      // Um arquivo de 15 mil linhas com 12 erradas nao pode falhar inteiro.
      const arquivo = [
        "codigo;descricao;preco",
        "P1;Arroz;10.50",
        ";Sem codigo;1.00",
        "P3;;2.00",
        "P4;Preco ruim;dez reais",
        "P5;Feijao;8.90",
      ].join("\n");

      const res = await importar(arquivo, MAPA).expect(200);

      expect(res.body.criados).toBe(2);
      expect(res.body.recusados).toBe(3);
      expect(res.body.erros).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ linha: 3, coluna: "sku" }),
          expect.objectContaining({ linha: 4, coluna: "name" }),
          expect.objectContaining({ linha: 5, coluna: "salePrice" }),
        ]),
      );
    });

    it("recusa codigo de barras invalido dizendo qual e", async () => {
      const res = await importar("codigo;descricao;ean\nP1;Arroz;7891234567896\n", {
        ...MAPA,
        barcode: "ean",
      }).expect(200);
      expect(res.body.erros[0].mensagem).toContain("7891234567896");
    });

    it("recusa unidade que nao existe, em vez de criar sozinho", async () => {
      // Criar sozinho faria um erro de digitacao no arquivo virar uma unidade
      // nova no cadastro, e ninguem repara.
      const res = await importar("codigo;descricao;un\nP1;Arroz;XYZ\n", {
        ...MAPA,
        unitCode: "un",
      }).expect(200);
      expect(res.body.recusados).toBe(1);
      expect(res.body.erros[0].mensagem).toMatch(/unidade "XYZ" não existe/);
    });

    it("codigo repetido no arquivo nao derruba a importacao inteira", async () => {
      // O caso que respondia 500 e parava no meio: a segunda linha com o mesmo
      // codigo tentava um INSERT que o indice unico recusa, e o erro do banco
      // aborta a TRANSACAO - levando junto o lote inteiro e todos os lotes
      // seguintes. Arquivo de ERP legado repete codigo com frequencia.
      const arquivo = [
        "codigo;descricao;preco",
        "P1;Arroz;10.50",
        "P2;Feijao;8.90",
        "P1;Arroz de novo;11.00",
        "P3;Macarrao;5.00",
      ].join("\n");

      const res = await importar(arquivo, MAPA).expect(200);

      expect(res.body.criados).toBe(3);
      expect(res.body.recusados).toBe(1);
      expect(res.body.erros[0]).toMatchObject({ linha: 4, coluna: "sku" });
      expect(res.body.erros[0].mensagem).toMatch(/repetido.*linha 2/);
      // E o mais importante: as linhas DEPOIS da repetida entraram.
      const lista = await request(h.app.getHttpServer())
        .get(`${api}/registry/products?q=macarrao`)
        .set("Authorization", auth)
        .expect(200);
      expect(lista.body.items).toHaveLength(1);
    });

    it("o ensaio ve a repeticao antes de gravar qualquer coisa", async () => {
      const arquivo = "codigo;descricao\nP1;Arroz\nP1;Arroz de novo\n";
      const res = await importar(arquivo, MAPA, true).expect(200);
      expect(res.body.recusados).toBe(1);
      expect(res.body.criados).toBe(1);
    });

    it("para na hora quando a coluna de codigo nao existe", async () => {
      // Percorrer 200 mil linhas para dizer isso no fim seria cruel.
      const res = await importar(ARQUIVO, { sku: "inexistente", name: "descricao" }).expect(200);
      expect(res.body.criados).toBe(0);
      expect(res.body.erros).toHaveLength(1);
      expect(res.body.erros[0].mensagem).toMatch(/código/);
    });
  });

  describe("os formatos que chegam de verdade", () => {
    it("entende preco com virgula decimal e milhar com ponto", async () => {
      // "1.234,56" e o que toda planilha exportada por sistema brasileiro tem.
      await importar("codigo;descricao;preco\nP1;Arroz;1.234,56\n", MAPA).expect(200);
      const res = await listar().expect(200);
      expect(res.body.items[0].salePrice).toBe("1234.560000");
    });

    it("entende preco com ponto decimal e milhar com virgula", async () => {
      await importar("codigo;descricao;preco\nP1;Arroz;1,234.56\n", MAPA).expect(200);
      const res = await listar().expect(200);
      expect(res.body.items[0].salePrice).toBe("1234.560000");
    });

    it("aceita cifrao e espaco no preco", async () => {
      await importar("codigo;descricao;preco\nP1;Arroz;R$ 10,50\n", MAPA).expect(200);
      const res = await listar().expect(200);
      expect(res.body.items[0].salePrice).toBe("10.500000");
    });

    it("liga a categoria pelo caminho do arquivo", async () => {
      // "Bebidas > Refrigerantes" e como a categoria aparece no sistema antigo.
      const bebidas = await request(h.app.getHttpServer())
        .post(`${api}/registry/categories`)
        .set("Authorization", auth)
        .send({ name: "Bebidas" })
        .expect(201);
      await request(h.app.getHttpServer())
        .post(`${api}/registry/categories`)
        .set("Authorization", auth)
        .send({ name: "Refrigerantes", parentId: bebidas.body.id })
        .expect(201);

      const res = await importar("codigo;descricao;grupo\nP1;Cola 2L;Bebidas > Refrigerantes\n", {
        ...MAPA,
        categoryPath: "grupo",
      }).expect(200);

      expect(res.body.criados).toBe(1);
      expect((await listar().expect(200)).body.items[0].categoryName).toBe("Refrigerantes");
    });

    it("cria a categoria que falta: nome com barra é um só, e > faz níveis", async () => {
      const arquivo =
        "codigo;descricao;grupo\n" +
        "P1;Banho de Arruda;BANHOS/ COLÔNIAS/ LIQUIDOS\n" +
        "P2;Banho de Alecrim;Banhos/ Colônias/ Liquidos\n" +
        "P3;Iemanja 30cm;Imagens > Gesso\n";
      const mapa = { ...MAPA, categoryPath: "grupo" };

      // O ensaio diz o que criaria e nao cria nada.
      const ensaio = await importar(arquivo, mapa, true).expect(200);
      expect(ensaio.body.erros).toEqual([]);
      expect(ensaio.body.categoriasCriadas).toEqual([
        "BANHOS/ COLÔNIAS/ LIQUIDOS",
        "Imagens > Gesso",
      ]);
      const vazias = await request(h.app.getHttpServer())
        .get(`${api}/registry/categories`)
        .set("Authorization", auth)
        .expect(200);
      expect(vazias.body).toHaveLength(0);

      const res = await importar(arquivo, mapa).expect(200);
      expect(res.body.criados).toBe(3);
      const cats = await request(h.app.getHttpServer())
        .get(`${api}/registry/categories`)
        .set("Authorization", auth)
        .expect(200);
      // Tres: o grupo com barra (um nome so, para os dois jeitos de escrever),
      // Imagens e Gesso dentro dela.
      expect(cats.body.map((c: { name: string }) => c.name).sort()).toEqual([
        "BANHOS/ COLÔNIAS/ LIQUIDOS",
        "Gesso",
        "Imagens",
      ]);
      const itens = (await listar().expect(200)).body.items as {
        sku: string;
        categoryName: string;
      }[];
      expect(Object.fromEntries(itens.map((p) => [p.sku, p.categoryName]))).toEqual({
        P1: "BANHOS/ COLÔNIAS/ LIQUIDOS",
        P2: "BANHOS/ COLÔNIAS/ LIQUIDOS",
        P3: "Gesso",
      });

      // De novo: nada a criar.
      const segunda = await importar(arquivo, mapa).expect(200);
      expect(segunda.body.categoriasCriadas).toEqual([]);
    });

    it("o tamanho vira o atributo Tamanho da ficha, e sai na etiqueta de roupa", async () => {
      const arquivo =
        "codigo;descricao;preco;etiqueta;tamanho\n" +
        "R1;Camiseta Ogum;60;roupa;GG\n" +
        "R2;Camiseta Oxum;60;roupa;gg\n" +
        "I1;Iemanja Gesso;80;roupa;30\n" +
        "A1;Vela;2;produto;\n";
      const mapa = { ...MAPA, labelModel: "etiqueta", size: "tamanho" };
      expect((await importar(arquivo, mapa).expect(200)).body.erros).toEqual([]);

      const fichaDe = async (sku: string) => {
        const lista = await listar(`?code=${sku}`).expect(200);
        const id = lista.body.items.find((p: { sku: string }) => p.sku === sku).id;
        return (
          await request(h.app.getHttpServer())
            .get(`${api}/registry/products/${id}`)
            .set("Authorization", auth)
            .expect(200)
        ).body as { id: string; attributes: { attributeName: string; value: string }[] };
      };
      const tamanho = async (sku: string) =>
        (await fichaDe(sku)).attributes.find((a) => a.attributeName === "Tamanho")?.value ?? null;
      expect(await tamanho("R1")).toBe("GG");
      // "gg" e "GG" sao o mesmo valor da lista fechada, e nao dois tamanhos.
      expect(await tamanho("R2")).toBe("GG");
      expect(await tamanho("I1")).toBe("30");
      expect(await tamanho("A1")).toBeNull();

      // Reimportar com outro tamanho troca; sem a coluna, mantem.
      await importar("codigo;descricao;tamanho\nR1;Camiseta Ogum;G\n", {
        ...MAPA,
        size: "tamanho",
      }).expect(200);
      expect(await tamanho("R1")).toBe("G");
      await importar("codigo;descricao;preco\nR1;Camiseta Ogum;65\n", MAPA).expect(200);
      expect(await tamanho("R1")).toBe("G");

      // E a fila de etiquetas le esse tamanho.
      const r1 = await fichaDe("R1");
      const fila = await request(h.app.getHttpServer())
        .post(`${api}/registry/label-queue`)
        .set("Authorization", auth)
        .send({ items: [{ productId: r1.id, quantity: 1 }] })
        .expect(201);
      expect(fila.body[0]).toMatchObject({ model: "roupa", size: "G" });
    });

    it("tamanho comprido demais é recusado na linha", async () => {
      const res = await importar(`codigo;descricao;tamanho\nX1;Saia;${"G".repeat(21)}\n`, {
        ...MAPA,
        size: "tamanho",
      }).expect(200);
      expect(res.body.criados).toBe(0);
      expect(res.body.erros[0]).toMatchObject({ coluna: "size" });
    });

    it("le o arquivo do Excel: BOM, aspas e quebra de linha no campo", async () => {
      const arquivo = '﻿codigo;descricao\nP1;"Arroz ""Tipo 1"", 5kg"\nP2;"Linha um\nLinha dois"\n';
      const res = await importar(arquivo, MAPA).expect(200);
      expect(res.body.criados).toBe(2);
      const lista = await listar().expect(200);
      expect(lista.body.items.map((p: { name: string }) => p.name)).toContain(
        'Arroz "Tipo 1", 5kg',
      );
    });
  });

  describe("permissao e isolamento", () => {
    it("importar exige permissao propria, acima de gerenciar produto", async () => {
      // Uma importacao toca milhares de linhas de uma vez, e desfazer nao e
      // clicar - e um caso de restaurar backup.
      const gerente = await seedUser(h.db, { role: "manager", companyId });
      const login = await request(h.app.getHttpServer())
        .post(`${api}/auth/login`)
        .send({ email: gerente.email, password: gerente.password })
        .expect(200);

      await request(h.app.getHttpServer())
        .post(`${api}/registry/imports/products`)
        .set("Authorization", `Bearer ${login.body.accessToken}`)
        .send({ content: ARQUIVO, mapping: MAPA, dryRun: true })
        .expect(403);
    });

    it("o produto importado fica na empresa de quem importou", async () => {
      await importar(ARQUIVO, MAPA).expect(200);

      const outra = await seedUser(h.db, { role: "owner" });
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
  });

  describe("a trilha", () => {
    it("registra a importacao com os numeros do lote", async () => {
      await importar(ARQUIVO, MAPA).expect(200);
      const res = await request(h.app.getHttpServer())
        .get(`${api}/audit?action=registry.product.import`)
        .set("Authorization", auth)
        .expect(200);
      expect(res.body.items).toHaveLength(1);
    });

    it("o ensaio NAO entra na trilha", async () => {
      // Ensaio nao muda nada; registra-lo encheria a trilha de eventos sem
      // consequencia e esconderia os que importam.
      await importar(ARQUIVO, MAPA, true).expect(200);
      const res = await request(h.app.getHttpServer())
        .get(`${api}/audit?action=registry.product.import`)
        .set("Authorization", auth)
        .expect(200);
      expect(res.body.items).toHaveLength(0);
    });
  });

  describe("a etiqueta vem junto do cadastro antigo", () => {
    it("tipo e nome abreviado; coluna ausente na reimportação não apaga o que a loja digitou", async () => {
      const arquivo =
        "codigo;descricao;preco;etiqueta;abreviado\n" +
        "R1;Camiseta Sao Jorge Vermelha;60;ETIQUETA ROUPAS;Camiseta S. Jorge\n" +
        "A1;Terco de Cristal;29,90;Etiqueta acessório;\n" +
        "A2;Vela Palito;2;;\n";
      const mapa = { ...MAPA, labelModel: "etiqueta", labelName: "abreviado" };
      const res = await importar(arquivo, mapa).expect(200);
      expect(res.body.erros).toEqual([]);
      expect(res.body.criados).toBe(3);

      const ficha = async (sku: string) => {
        const lista = await listar(`?code=${sku}`).expect(200);
        const id = lista.body.items.find((p: { sku: string }) => p.sku === sku).id;
        return (
          await request(h.app.getHttpServer())
            .get(`${api}/registry/products/${id}`)
            .set("Authorization", auth)
            .expect(200)
        ).body;
      };
      expect(await ficha("R1")).toMatchObject({
        labelModel: "roupa",
        labelName: "Camiseta S. Jorge",
      });
      expect(await ficha("A1")).toMatchObject({ labelModel: "produto", labelName: null });
      // Coluna vazia: o padrao, produto.
      expect(await ficha("A2")).toMatchObject({ labelModel: "produto" });

      // Reimportar o arquivo de precos, sem as colunas de etiqueta, mantem a
      // roupa como roupa e o nome abreviado.
      await importar("codigo;descricao;preco\nR1;Camiseta Sao Jorge Vermelha;65\n", MAPA).expect(
        200,
      );
      expect(await ficha("R1")).toMatchObject({
        labelModel: "roupa",
        labelName: "Camiseta S. Jorge",
        salePrice: "65.000000",
      });
    });

    it("tipo que não se lê é recusado na linha, e não vira produto calado", async () => {
      const res = await importar("codigo;descricao;preco;etiqueta\nX1;Bolsa;10;18\n", {
        ...MAPA,
        labelModel: "etiqueta",
      }).expect(200);
      expect(res.body.criados).toBe(0);
      expect(res.body.erros[0]).toMatchObject({ linha: 2, coluna: "labelModel" });
    });
  });
});
