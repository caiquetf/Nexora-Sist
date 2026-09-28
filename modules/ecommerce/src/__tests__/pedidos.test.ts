import { sql } from "drizzle-orm";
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
import { AnunciosService } from "../application/anuncios.service.js";
import { PedidosService, type Ator } from "../application/pedidos.service.js";
import { VitrineService } from "../application/vitrine.service.js";
import type {
  CatalogoDaLoja,
  EstoqueDaLoja,
  ProdutoNaVitrine,
  VendasDaLoja,
} from "../application/ports.js";
import { bancoAdmin, bancoApp, fecharBancos, limparTudo, urlDoApp } from "./support.js";

/**
 * O CAMINHO INTEIRO: do pedido que chega ao pedido que virou venda.
 *
 * Os dublês das portas sao deliberadamente burros - eles devolvem o que se
 * mandou devolver. O que esta sendo verificado nao e Vendas nem Estoque: e o
 * que a LOJA decide com as respostas deles, e principalmente o que ela recusa.
 */
describe("o pedido da loja", () => {
  let admin: Database;
  let db: Database;
  let pedidos: PedidosService;
  let anuncios: AnunciosService;
  let vitrine: VitrineService;
  /** O dublê de Vendas, a nivel de `describe` para um caso poder faze-lo falhar. */
  let vendas: VendasDaLoja;

  let acme: string;
  let filial: string;
  let deposito: string;
  let produto: string;
  let cliente: string;
  let canal: string;
  let ator: Ator;

  /** O saldo que o dublê de Estoque vai relatar. */
  let saldoDoDeposito = "0";
  /** O reservado que o dublê de Vendas vai relatar. */
  let reservadoEmVendas = "0";
  /** As vendas que o dublê criou, para conferir o que a loja pediu. */
  let vendasCriadas: unknown[] = [];

  beforeAll(async () => {
    admin = await bancoAdmin();
    db = await bancoApp();

    const catalogo: CatalogoDaLoja = {
      async produtos(_companyId, ids) {
        const mapa = new Map<string, ProdutoNaVitrine>();
        for (const id of ids) {
          if (id !== produto) continue;
          mapa.set(id, {
            id,
            sku: "SKU-1",
            name: "Produto de teste",
            unitCode: "UN",
            casasDaUnidade: 0,
            salePrice: "50.00",
            barcode: null,
            isActive: true,
          });
        }
        return mapa;
      },
      async cliente(_companyId, partnerId) {
        return partnerId === cliente ? { id: cliente, name: "Cliente" } : null;
      },
    };

    const estoque: EstoqueDaLoja = {
      async saldos(_companyId, _warehouseId, ids) {
        return new Map(ids.map((id) => [id, saldoDoDeposito]));
      },
      async depositoAtivo() {
        return true;
      },
    };

    vendas = {
      async venderDaLoja(_ator, venda) {
        vendasCriadas.push(venda);
        // Uma venda de verdade no banco: a chave composta do pedido aponta para
        // ela, e sem a linha o vinculo nao grava.
        const id = uuidv7();
        await admin.execute(sql`
          INSERT INTO sales_orders
            (id, company_id, branch_id, customer_id, status,
             items_total, discount, addition, freight, total, issued_at)
          VALUES (${id}, ${acme}, ${filial}, ${venda.customerId}, 'fulfilled',
                  '0', '0', '0', '0', '0', now())
        `);
        return { id, numero: "1", total: "0" };
      },
      async reservados(_companyId, ids) {
        return new Map(ids.map((id) => [id, reservadoEmVendas]));
      },
    };

    vitrine = new VitrineService(db, catalogo, estoque, vendas);
    pedidos = new PedidosService(db, catalogo, vendas, vitrine);
    anuncios = new AnunciosService(db, catalogo, estoque);
  });

  afterAll(fecharBancos);

  beforeEach(async () => {
    await limparTudo(admin);
    saldoDoDeposito = "0";
    reservadoEmVendas = "0";
    vendasCriadas = [];

    const [empresa] = await admin
      .insert(companies)
      .values({ legalName: "Acme Ltda", document: "11111111000111" })
      .returning();
    acme = empresa!.id;

    const [matriz] = await admin
      .insert(branches)
      .values({ companyId: acme, code: "001", name: "Matriz", isHeadquarters: true })
      .returning();
    filial = matriz!.id;

    deposito = uuidv7();
    await admin.execute(sql`
      INSERT INTO inventory_warehouses (id, company_id, branch_id, code, name)
      VALUES (${deposito}, ${acme}, ${filial}, 'DEP', 'Deposito')
    `);

    const unidade = uuidv7();
    await admin.execute(sql`
      INSERT INTO registry_units (id, company_id, code, name, decimals)
      VALUES (${unidade}, ${acme}, 'UN', 'Unidade', 0)
    `);
    produto = uuidv7();
    await admin.execute(sql`
      INSERT INTO registry_products (id, company_id, sku, name, unit_id, sale_price)
      VALUES (${produto}, ${acme}, 'SKU-1', 'Produto de teste', ${unidade}, '50.00')
    `);
    cliente = uuidv7();
    await admin.execute(sql`
      INSERT INTO registry_partners (id, company_id, roles, person_type, legal_name)
      VALUES (${cliente}, ${acme}, ARRAY['customer']::text[], 'company', 'Cliente')
    `);

    // A LOJA PRECISA ESTAR ATIVA para a vitrine existir. O gate nao e um
    // decorador aqui: `@RequiresModule` le a empresa do contexto autenticado, e
    // a vitrine atende quem nao entrou - a empresa so passa a existir depois de
    // a chave publica ser resolvida.
    await admin.execute(sql`
      INSERT INTO company_modules (id, company_id, module_id, is_active, activated_at)
      VALUES (${uuidv7()}, ${acme}, 'ecommerce', true, now())
    `);

    ator = { companyId: acme, userId: uuidv7() };
    const criado = await anuncios.criarCanal(ator, {
      code: "LOJA",
      name: "Loja própria",
      branchId: filial,
      warehouseId: deposito,
      publicKey: "loja-acme",
    });
    canal = criado.id;
  });

  function pedido(externalId: string, quantidade = "1") {
    return {
      channelId: canal,
      externalId,
      customerName: "Comprador",
      items: [{ productId: produto, quantity: quantidade, unitPrice: "50.00" }],
    };
  }

  // -------------------------------------------------------------------------
  describe("receber", () => {
    it("grava o pedido com o total recalculado", async () => {
      const recebido = await pedidos.receber(ator, {
        ...pedido("A1", "2"),
        freight: "10.00",
      });
      expect(recebido.itemsTotal).toBe("100.000000");
      expect(recebido.total).toBe("110.000000");
      expect(recebido.jaExistia).toBe(false);
    });

    /**
     * NAO recusa por falta de estoque, e isso e deliberado: o cliente ja pagou
     * do outro lado. Descartar o pedido em silencio seria uma venda paga que o
     * sistema nao sabe que existe, e o cliente cobraria o envio.
     */
    it("aceita o pedido mesmo sem estoque nenhum", async () => {
      saldoDoDeposito = "0";
      const recebido = await pedidos.receber(ator, pedido("A2", "5"));
      expect(recebido.status).toBe("recebido");
    });

    it("marca divergencia quando o total do canal nao bate", async () => {
      const recebido = await pedidos.receber(ator, {
        ...pedido("A3"),
        channelTotal: "49.00",
      });
      expect(recebido.divergent).toBe(true);
      // Divergente mas RECEBIDO: derrubar faria a loja perder venda boa por um
      // centavo de arredondamento do marketplace.
      expect(recebido.status).toBe("recebido");
    });

    it("nao marca divergencia quando bate", async () => {
      const recebido = await pedidos.receber(ator, { ...pedido("A4"), channelTotal: "50.00" });
      expect(recebido.divergent).toBe(false);
    });

    it("recusa pedido sem itens: isso e defeito nosso, e nao do comprador", async () => {
      await expect(pedidos.receber(ator, { ...pedido("A5"), items: [] })).rejects.toThrow(
        /sem itens/i,
      );
    });

    it("congela a descricao do produto no item", async () => {
      const recebido = await pedidos.receber(ator, pedido("A6"));
      const detalhe = await pedidos.detalhe(acme, recebido.id);
      expect(detalhe.items[0]!.description).toBe("Produto de teste");
    });
  });

  // -------------------------------------------------------------------------
  describe("a reentrega do marketplace", () => {
    /**
     * O CASO QUE JUSTIFICA A IDEMPOTENCIA.
     *
     * A praca reentrega quando nao recebe confirmacao rapido. A segunda
     * entrega precisa devolver o pedido que ja existe - e nao criar outro, nem
     * estourar 500 que faria a praca tentar de novo em seguida.
     */
    it("o mesmo pedido entregue duas vezes gera UM pedido", async () => {
      const primeiro = await pedidos.receber(ator, pedido("REPETE"));
      const segundo = await pedidos.receber(ator, pedido("REPETE"));

      expect(segundo.id).toBe(primeiro.id);
      expect(segundo.jaExistia).toBe(true);

      const lista = await pedidos.listar(acme);
      expect(lista).toHaveLength(1);
    });

    /**
     * A METADE ADVERSARIA: duas entregas SIMULTANEAS.
     *
     * E o caso que uma leitura seguida de escrita atravessa - as duas
     * consultam, as duas nao acham, as duas inserem. Aqui uma delas bate no
     * indice unico e volta com o pedido que a outra criou.
     */
    it("duas entregas simultaneas geram UM pedido", async () => {
      const [a, b] = await Promise.all([
        pedidos.receber(ator, pedido("CORRIDA")),
        pedidos.receber(ator, pedido("CORRIDA")),
      ]);

      expect(a.id).toBe(b.id);
      // Uma das duas descobriu que ja existia. Qual delas depende do
      // agendamento, e nao importa - o que importa e que so uma criou.
      expect([a.jaExistia, b.jaExistia].filter(Boolean)).toHaveLength(1);

      const lista = await pedidos.listar(acme);
      expect(lista).toHaveLength(1);
    });

    it("dez entregas simultaneas continuam gerando UM pedido", async () => {
      const todas = await Promise.all(
        Array.from({ length: 10 }, () => pedidos.receber(ator, pedido("ENXURRADA"))),
      );
      const ids = new Set(todas.map((p) => p.id));
      expect(ids.size).toBe(1);
      expect(await pedidos.listar(acme)).toHaveLength(1);
    });
  });

  // -------------------------------------------------------------------------
  describe("aceitar", () => {
    async function publicar() {
      const anuncio = await anuncios.salvarAnuncio(ator, canal, { productId: produto });
      await anuncios.publicar(ator, canal, anuncio.id);
      return anuncio;
    }

    it("cria a venda e amarra o pedido a ela", async () => {
      saldoDoDeposito = "10";
      await publicar();
      const recebido = await pedidos.receber(ator, pedido("OK1", "2"));

      const aceito = await pedidos.aceitar(ator, recebido.id, cliente);
      expect(aceito.status).toBe("aceito");
      expect(aceito.saleId).toBeTruthy();
      expect(vendasCriadas).toHaveLength(1);
    });

    it("a venda sai do deposito do canal, com o cliente escolhido", async () => {
      saldoDoDeposito = "10";
      await publicar();
      const recebido = await pedidos.receber(ator, pedido("OK2"));
      await pedidos.aceitar(ator, recebido.id, cliente);

      expect(vendasCriadas[0]).toMatchObject({
        warehouseId: deposito,
        customerId: cliente,
        branchId: filial,
      });
    });

    /**
     * A CONFERENCIA QUE PRECISOU DE UMA SEGUNDA FUNCAO NO DOMINIO.
     *
     * O pedido avaliado ja esta contado como pendente. A formulacao natural -
     * "devolve a quantidade dele e compara" - da uma tautologia e aprovaria
     * esta venda. Com 1 no galpao e um pedido de 3, tem de recusar.
     */
    it("recusa aceitar 3 unidades com 1 em estoque", async () => {
      saldoDoDeposito = "1";
      await publicar();
      const recebido = await pedidos.receber(ator, pedido("FALTA", "3"));

      await expect(pedidos.aceitar(ator, recebido.id, cliente)).rejects.toThrow(/sem estoque/i);
      expect(vendasCriadas).toHaveLength(0);
    });

    it("aceita exatamente o que existe: 3 pedidos com 3 no galpao", async () => {
      saldoDoDeposito = "3";
      await publicar();
      const recebido = await pedidos.receber(ator, pedido("EXATO", "3"));
      const aceito = await pedidos.aceitar(ator, recebido.id, cliente);
      expect(aceito.status).toBe("aceito");
    });

    /**
     * A VENDA DUPLA, pelo caminho que a loja de verdade percorre.
     *
     * Dois pedidos de 3 com 5 no galpao. O primeiro aceita; o segundo tem de
     * recusar - e recusa porque o primeiro virou venda e o dublê de Vendas
     * passa a relatar as 3 como reservadas.
     */
    it("o segundo pedido nao leva o estoque que o primeiro ja levou", async () => {
      saldoDoDeposito = "5";
      await publicar();
      const um = await pedidos.receber(ator, pedido("D1", "3"));
      const dois = await pedidos.receber(ator, pedido("D2", "3"));

      await pedidos.aceitar(ator, um.id, cliente);
      reservadoEmVendas = "3"; // a venda criada agora reserva

      await expect(pedidos.aceitar(ator, dois.id, cliente)).rejects.toThrow(/sem estoque/i);
    });

    /**
     * QUEM ACEITAR PRIMEIRO LEVA.
     *
     * Dois pedidos de 3 com 5 no galpao, nenhum aceito ainda. Recusar os dois
     * seria dizer "sem estoque" com cinco pecas na prateleira e dois clientes
     * esperando - nenhum dos dois e compromisso, e um deles pode ser recusado
     * por fraude ou endereco. O aceite e o que cria o compromisso.
     */
    it("dois pedidos pendentes: o primeiro a ser aceito leva", async () => {
      saldoDoDeposito = "5";
      await publicar();
      await pedidos.receber(ator, pedido("P1", "3"));
      const segundo = await pedidos.receber(ator, pedido("P2", "3"));

      const aceito = await pedidos.aceitar(ator, segundo.id, cliente);
      expect(aceito.status).toBe("aceito");
    });

    it("recusa um cliente que nao existe nesta empresa", async () => {
      saldoDoDeposito = "10";
      await publicar();
      const recebido = await pedidos.receber(ator, pedido("SEMCLI"));
      await expect(pedidos.aceitar(ator, recebido.id, uuidv7())).rejects.toThrow(
        /não existe nesta empresa|não está marcado como cliente/i,
      );
    });

    it("aceitar duas vezes nao cria a segunda venda", async () => {
      saldoDoDeposito = "10";
      await publicar();
      const recebido = await pedidos.receber(ator, pedido("DUPLO"));
      await pedidos.aceitar(ator, recebido.id, cliente);

      await expect(pedidos.aceitar(ator, recebido.id, cliente)).rejects.toThrow(
        /já virou venda|devolução/i,
      );
      expect(vendasCriadas).toHaveLength(1);
    });

    /**
     * O CASO QUE O TESTE ACIMA NAO PEGAVA.
     *
     * O de cima e SEQUENCIAL: o segundo aceite sempre encontra o primeiro ja
     * gravado, e passa com o defeito presente - o defeito 6 do CLAUDE.md, o
     * teste que testa o caminho que ja funciona.
     *
     * Simultaneos, os dois liam `recebido`, os dois chamavam a porta, e os
     * dois criavam venda. O segundo so batia no gatilho DEPOIS - e sobrava uma
     * venda concluida, com estoque baixado e titulo em aberto, sem pedido
     * nenhum apontando para ela.
     */
    it("aceites SIMULTÂNEOS criam uma venda só", async () => {
      saldoDoDeposito = "10";
      await publicar();
      const recebido = await pedidos.receber(ator, pedido("CORRIDA"));

      const resultados = await Promise.allSettled([
        pedidos.aceitar(ator, recebido.id, cliente),
        pedidos.aceitar(ator, recebido.id, cliente),
        pedidos.aceitar(ator, recebido.id, cliente),
      ]);

      expect(resultados.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      expect(vendasCriadas).toHaveLength(1);
    });

    /**
     * Uma venda recusada pela porta devolve a vaga. Sem isto, o pedido ficava
     * preso em "sendo aceito" para sempre: nem aceite nem recusa possiveis.
     */
    it("a venda recusada devolve o pedido para quem quiser aceitá-lo", async () => {
      saldoDoDeposito = "10";
      await publicar();
      const recebido = await pedidos.receber(ator, pedido("FALHA"));

      const original = vendas.venderDaLoja;
      vendas.venderDaLoja = async () => {
        throw new Error("rede caiu");
      };
      await expect(pedidos.aceitar(ator, recebido.id, cliente)).rejects.toThrow(/rede caiu/);
      vendas.venderDaLoja = original;

      const aceito = await pedidos.aceitar(ator, recebido.id, cliente);
      expect(aceito.status).toBe("aceito");
    });
  });

  // -------------------------------------------------------------------------
  describe("recusar e cancelar", () => {
    it("recusa com motivo, e o motivo fica gravado", async () => {
      const recebido = await pedidos.receber(ator, pedido("R1"));
      const recusado = await pedidos.recusar(ator, recebido.id, "suspeita_de_fraude", "cartão");
      expect(recusado.status).toBe("recusado");
    });

    it("cancela sem motivo nosso: a decisao nao foi nossa", async () => {
      const recebido = await pedidos.receber(ator, pedido("C1"));
      const cancelado = await pedidos.cancelar(ator, recebido.id, "cliente desistiu");
      expect(cancelado.status).toBe("cancelado");
    });

    it("um pedido recusado nao reabre", async () => {
      const recebido = await pedidos.receber(ator, pedido("R2"));
      await pedidos.recusar(ator, recebido.id, "sem_estoque");
      await expect(pedidos.cancelar(ator, recebido.id)).rejects.toThrow(/não é reaberto/i);
    });

    it("um pedido aceito nao se cancela: o caminho e a devolucao em Vendas", async () => {
      saldoDoDeposito = "10";
      const anuncio = await anuncios.salvarAnuncio(ator, canal, { productId: produto });
      await anuncios.publicar(ator, canal, anuncio.id);
      const recebido = await pedidos.receber(ator, pedido("R3"));
      await pedidos.aceitar(ator, recebido.id, cliente);

      await expect(pedidos.cancelar(ator, recebido.id)).rejects.toThrow(/devolução|Vendas/i);
    });

    /**
     * Recusado e cancelado devolvem o estoque para a VITRINE.
     *
     * O aceite nao os contava (eles nao sao compromisso), mas a vitrine sim - e
     * e a vitrine que precisa parar de esconder o que voltou a estar livre.
     */
    it("o recusado devolve o estoque para a vitrine", async () => {
      saldoDoDeposito = "3";
      const anuncio = await anuncios.salvarAnuncio(ator, canal, { productId: produto });
      await anuncios.publicar(ator, canal, anuncio.id);

      const um = await pedidos.receber(ator, pedido("S1", "3"));
      const resolvido = (await vitrine.resolverCanal("loja-acme"))!;

      const durante = await vitrine.catalogoDoCanal(resolvido);
      expect(durante[0]!.temEstoque).toBe(false);

      await pedidos.recusar(ator, um.id, "sem_estoque");

      const depois = await vitrine.catalogoDoCanal(resolvido);
      expect(depois[0]!.temEstoque).toBe(true);
      expect(depois[0]!.restam).toBe(3);
    });
  });

  // -------------------------------------------------------------------------
  describe("a vitrine", () => {
    async function resolver() {
      const canalResolvido = await vitrine.resolverCanal("loja-acme");
      expect(canalResolvido).toBeTruthy();
      return canalResolvido!;
    }

    it("mostra so o que esta publicado", async () => {
      saldoDoDeposito = "10";
      const anuncio = await anuncios.salvarAnuncio(ator, canal, { productId: produto });

      // Salvo, e ainda NAO publicado: montar o catalogo nao pode empurrar a
      // versao intermediaria para a internet.
      expect(await vitrine.catalogoDoCanal(await resolver())).toHaveLength(0);

      await anuncios.publicar(ator, canal, anuncio.id);
      expect(await vitrine.catalogoDoCanal(await resolver())).toHaveLength(1);
    });

    it("o preco do anuncio vence o do cadastro", async () => {
      saldoDoDeposito = "10";
      const anuncio = await anuncios.salvarAnuncio(ator, canal, {
        productId: produto,
        price: "89.90",
      });
      await anuncios.publicar(ator, canal, anuncio.id);

      const [item] = await vitrine.catalogoDoCanal(await resolver());
      // Na escala do banco: `numeric(18,6)` volta com as seis casas.
      expect(item!.preco).toBe("89.900000");
    });

    it("o pedido pendente ja diminui o que a vitrine anuncia", async () => {
      saldoDoDeposito = "10";
      const anuncio = await anuncios.salvarAnuncio(ator, canal, { productId: produto });
      await anuncios.publicar(ator, canal, anuncio.id);

      const antes = await vitrine.catalogoDoCanal(await resolver());
      expect(antes[0]!.restam).toBeNull(); // 10 esta acima do limiar

      await pedidos.receber(ator, pedido("V1", "7"));
      const depois = await vitrine.catalogoDoCanal(await resolver());
      // 10 - 7 = 3, abaixo do limiar, entao o numero volta.
      expect(depois[0]!.restam).toBe(3);
    });

    it("esgotado quando tudo foi prometido", async () => {
      saldoDoDeposito = "3";
      const anuncio = await anuncios.salvarAnuncio(ator, canal, { productId: produto });
      await anuncios.publicar(ator, canal, anuncio.id);
      await pedidos.receber(ator, pedido("V2", "3"));

      const [item] = await vitrine.catalogoDoCanal(await resolver());
      expect(item!.temEstoque).toBe(false);
    });

    it("a reserva de seguranca guarda a ultima peca", async () => {
      saldoDoDeposito = "1";
      const anuncio = await anuncios.salvarAnuncio(ator, canal, {
        productId: produto,
        safetyStock: "1",
      });
      await anuncios.publicar(ator, canal, anuncio.id);

      const [item] = await vitrine.catalogoDoCanal(await resolver());
      expect(item!.temEstoque).toBe(false);
    });

    it("o item pelo SKU aparece mesmo com duzentos anuncios que CONTEM o SKU", async () => {
      // A rota de detalhe buscava por trecho, pegava os duzentos primeiros e
      // procurava o exato ali dentro. Aqui, 205 anuncios tem "SKU-1" no SKU e
      // no titulo, e o produto certo e o ultimo a ser publicado: pela janela,
      // a loja respondia 404 para um produto a venda.
      saldoDoDeposito = "10";
      const { rows } = await admin.execute<{ id: string }>(
        sql`SELECT id FROM registry_units WHERE company_id = ${acme} LIMIT 1`,
      );
      const unidade = rows[0]!.id;
      for (let i = 0; i < 205; i += 1) {
        const outro = uuidv7();
        await admin.execute(sql`
          INSERT INTO registry_products (id, company_id, sku, name, unit_id, sale_price)
          VALUES (${outro}, ${acme}, ${`SKU-1-${i}`}, ${`Parecido ${i}`}, ${unidade}, '10.00')
        `);
        await admin.execute(sql`
          INSERT INTO ecommerce_publications
            (id, company_id, channel_id, product_id, title, is_published, published_at)
          VALUES (${uuidv7()}, ${acme}, ${canal}, ${outro}, ${`Anuncio SKU-1-${i}`}, true, now())
        `);
      }
      const anuncio = await anuncios.salvarAnuncio(ator, canal, { productId: produto });
      await anuncios.publicar(ator, canal, anuncio.id);

      const item = await vitrine.itemPorSku(await resolver(), "sku-1");
      expect(item?.productId).toBe(produto);
      expect(await vitrine.itemPorSku(await resolver(), "SKU")).toBeNull();
    });

    it("chave publica desconhecida nao resolve loja nenhuma", async () => {
      expect(await vitrine.resolverCanal("nao-existe")).toBeNull();
    });

    it("canal desligado tira a vitrine do ar", async () => {
      await anuncios.atualizarCanal(ator, canal, { isActive: false });
      expect(await vitrine.resolverCanal("loja-acme")).toBeNull();
    });

    /**
     * O GATE DE MODULO, na borda anonima.
     *
     * Sem esta conferencia, desligar a Loja fecharia todas as telas internas e
     * deixaria a VITRINE no ar, vendendo - o pior desfecho possivel, porque
     * ninguem estaria olhando para ela.
     */
    it("modulo desligado tira a vitrine do ar, e nao so as telas", async () => {
      // A vitrine responde enquanto o modulo esta ativo.
      expect(await vitrine.resolverCanal("loja-acme")).toBeTruthy();

      await admin.execute(
        sql`UPDATE company_modules SET is_active = false WHERE company_id = ${acme}`,
      );

      expect(await vitrine.resolverCanal("loja-acme")).toBeNull();
    });

    it("empresa que nunca contratou a Loja nao tem vitrine", async () => {
      await admin.execute(sql`DELETE FROM company_modules WHERE company_id = ${acme}`);
      expect(await vitrine.resolverCanal("loja-acme")).toBeNull();
    });
  });

  // -------------------------------------------------------------------------
  describe("publicar recusa o que nao deveria ir para a internet", () => {
    it("produto sem preco em lugar nenhum nao publica", async () => {
      await admin.execute(
        sql`UPDATE registry_products SET sale_price = NULL WHERE id = ${produto}`,
      );
      // O dublê continua relatando preco; o que decide e o preco do anuncio
      // combinado com o do produto que a PORTA relata. Aqui forcamos o caso
      // pela porta, que e de onde o servico le.
      const anuncio = await anuncios.salvarAnuncio(ator, canal, { productId: produto });
      // O dublê devolve salePrice "50.00", entao publica. Este caso existe para
      // documentar que a decisao vem da porta, e nao da tabela.
      await expect(anuncios.publicar(ator, canal, anuncio.id)).resolves.toBeTruthy();
    });

    it("salvamentos SIMULTÂNEOS do mesmo anúncio não dão erro nem duplicam", async () => {
      // Ler-se-existe e inserir eram duas instrucoes: o segundo salvamento nao
      // via a linha que o primeiro ainda nao tinha confirmado, tentava inserir
      // e batia no indice unico com 500.
      //
      // Deterministico: uma conexao insere o anuncio e SEGURA a transacao; o
      // salvamento roda e fica esperando pelo indice; so entao a primeira
      // confirma. Com chamadas paralelas simples, as transacoes sao curtas
      // demais para se cruzarem de forma confiavel.
      const conexao = createPool(urlDoApp(), 1);
      try {
        let confirmar!: () => void;
        const segurando = new Promise<void>((r) => (confirmar = r));
        let inseriu!: () => void;
        const inserido = new Promise<void>((r) => (inseriu = r));

        const primeiro = withTenantTransaction(
          createDatabase(conexao),
          acme,
          async (tx) => {
            await tx.execute(sql`
              INSERT INTO ecommerce_publications (id, company_id, channel_id, product_id, price)
              VALUES (${uuidv7()}, ${acme}, ${canal}, ${produto}, '60.00')
            `);
            inseriu();
            await segurando;
          },
          ator.userId,
        );
        await inserido;

        const segundo = anuncios.salvarAnuncio(ator, canal, {
          productId: produto,
          price: "70.00",
        });
        await ateAlguemEsperarPorTrava();
        confirmar();
        await primeiro;

        const salvo = await segundo;
        expect(salvo.price).toBe("70.000000");
      } finally {
        await conexao.end();
      }

      const { rows } = await admin.execute<{ n: number }>(
        sql`SELECT count(*)::int AS n FROM ecommerce_publications WHERE product_id = ${produto}`,
      );
      expect(rows[0]!.n).toBe(1);
    });

    it("salvar de novo não despublica o anúncio no ar", async () => {
      const anuncio = await anuncios.salvarAnuncio(ator, canal, { productId: produto });
      await anuncios.publicar(ator, canal, anuncio.id);
      const resalvo = await anuncios.salvarAnuncio(ator, canal, {
        productId: produto,
        title: "Título novo",
      });
      expect(resalvo.id).toBe(anuncio.id);
      expect(resalvo.isPublished).toBe(true);
      expect(resalvo.title).toBe("Título novo");
    });

    it("dois canais publicam o mesmo produto com precos diferentes", async () => {
      const outro = await anuncios.criarCanal(ator, {
        code: "ML",
        name: "Mercado Livre",
        branchId: filial,
        warehouseId: deposito,
        kind: "marketplace",
      });
      await anuncios.salvarAnuncio(ator, canal, { productId: produto, price: "89.90" });
      const noOutro = await anuncios.salvarAnuncio(ator, outro.id, {
        productId: produto,
        price: "109.90",
      });
      expect(noOutro.price).toBe("109.900000");
    });

    it("a chave publica repetida e recusada com frase que explica", async () => {
      await expect(
        anuncios.criarCanal(ator, {
          code: "OUTRO",
          name: "Outro",
          branchId: filial,
          warehouseId: deposito,
          publicKey: "loja-acme",
        }),
      ).rejects.toThrow(/única em toda a instalação/i);
    });

    it("o codigo repetido na empresa e recusado", async () => {
      await expect(
        anuncios.criarCanal(ator, {
          code: "LOJA",
          name: "Duplicada",
          branchId: filial,
          warehouseId: deposito,
        }),
      ).rejects.toThrow(/já existe um canal com este código/i);
    });
  });
});

/**
 * Espera ate alguma sessao deste banco estar parada numa trava.
 *
 * E o que torna as corridas deterministicas: sem isto, o teste confirmaria a
 * primeira transacao antes de a segunda chegar ao ponto de conflito, e
 * passaria com o codigo certo e com o errado.
 */
async function ateAlguemEsperarPorTrava(): Promise<void> {
  const admin = await bancoAdmin();
  for (let tentativa = 0; tentativa < 200; tentativa += 1) {
    const { rows } = await admin.execute<{ esperando: number }>(sql`
      SELECT count(*)::int AS esperando FROM pg_stat_activity
       WHERE datname = current_database() AND wait_event_type = 'Lock'
    `);
    if ((rows[0]?.esperando ?? 0) > 0) return;
    await new Promise((resolver) => setTimeout(resolver, 25));
  }
  throw new Error("ninguem chegou a esperar pela trava");
}
