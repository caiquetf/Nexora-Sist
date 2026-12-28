import { sql } from "drizzle-orm";
import { uuidv7 } from "uuidv7";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { branches, companies, withTenantTransaction, type Database } from "@nexora/core";
import { channels, orderItems, orders, publications } from "../schema/ecommerce.js";
import { bancoAdmin, bancoApp, fecharBancos, limparTudo } from "./support.js";

/**
 * O QUE O BANCO GARANTE SOZINHO.
 *
 * A loja recebe pedido de quem nao esta autenticado e de um marketplace que
 * reentrega o mesmo aviso. Nenhuma dessas garantias pode depender de a
 * aplicacao lembrar de aplica-la - o caminho que esquecer vai existir, e vai
 * ser escrito daqui a um ano por outra pessoa.
 */
describe("o schema da loja", () => {
  let admin: Database;
  let db: Database;
  let acme: string;
  let globex: string;
  let filialAcme: string;
  let filialGlobex: string;
  let depositoAcme: string;
  let depositoGlobex: string;
  let produtoAcme: string;
  let canalAcme: string;
  const usuario = uuidv7();

  beforeAll(async () => {
    admin = await bancoAdmin();
    db = await bancoApp();
  });
  afterAll(fecharBancos);

  /**
   * A mensagem que o BANCO deu, e nao o embrulho do driver.
   *
   * O drizzle embrulha o erro do pg, entao `error.message` traz o SQL, e nao a
   * frase do gatilho. `expect(...).rejects.toThrow(/frase/)` passaria a testar o
   * SQL - e continuaria verde com o gatilho desligado.
   */
  function motivoDaFalha(erro: unknown): string {
    const partes: string[] = [];
    let atual: unknown = erro;
    while (atual instanceof Error) {
      partes.push(atual.message);
      atual = (atual as { cause?: unknown }).cause;
    }
    return partes.join(" | ");
  }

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

    const filiais = await admin
      .insert(branches)
      .values([
        { companyId: acme, code: "001", name: "Matriz", isHeadquarters: true },
        { companyId: globex, code: "001", name: "Matriz", isHeadquarters: true },
      ])
      .returning();
    filialAcme = filiais[0]!.id;
    filialGlobex = filiais[1]!.id;

    depositoAcme = await criarDeposito(acme, filialAcme);
    depositoGlobex = await criarDeposito(globex, filialGlobex);
    produtoAcme = await criarProduto(acme);
    canalAcme = await criarCanal(acme, filialAcme, depositoAcme, "LOJA");
  });

  async function criarDeposito(companyId: string, branchId: string): Promise<string> {
    const id = uuidv7();
    await admin.execute(sql`
      INSERT INTO inventory_warehouses (id, company_id, branch_id, code, name)
      VALUES (${id}, ${companyId}, ${branchId}, ${"DEP"}, ${"Deposito"})
    `);
    return id;
  }

  async function criarParceiro(companyId: string): Promise<string> {
    const id = uuidv7();
    await admin.execute(sql`
      INSERT INTO registry_partners (id, company_id, roles, person_type, legal_name)
      VALUES (${id}, ${companyId}, ARRAY['customer']::text[], ${"company"}, ${"Cliente"})
    `);
    return id;
  }

  async function criarProduto(companyId: string): Promise<string> {
    const unidade = uuidv7();
    await admin.execute(sql`
      INSERT INTO registry_units (id, company_id, code, name, decimals)
      VALUES (${unidade}, ${companyId}, ${"UNT"}, ${"Unidade"}, 0)
    `);
    const id = uuidv7();
    await admin.execute(sql`
      INSERT INTO registry_products (id, company_id, sku, name, unit_id, sale_price)
      VALUES (${id}, ${companyId}, ${"SKU-1"}, ${"Produto"}, ${unidade}, ${"10.00"})
    `);
    return id;
  }

  async function criarCanal(
    companyId: string,
    branchId: string,
    warehouseId: string,
    code: string,
    publicKey: string | null = null,
  ): Promise<string> {
    const [linha] = await admin
      .insert(channels)
      .values({
        companyId,
        branchId,
        warehouseId,
        code,
        name: `Canal ${code}`,
        safetyStock: "0",
        publicKey,
      })
      .returning();
    return linha!.id;
  }

  async function inserirPedido(
    companyId: string,
    channelId: string,
    branchId: string,
    externalId: string,
  ) {
    return admin
      .insert(orders)
      .values({
        companyId,
        channelId,
        branchId,
        externalId,
        customerName: "Cliente",
        itemsTotal: "100.000000",
        freight: "0",
        discount: "0",
        total: "100.000000",
        placedAt: new Date(),
      })
      .returning();
  }

  // -------------------------------------------------------------------------
  describe("isolamento entre empresas", () => {
    /**
     * Com o papel da aplicacao, que e `NOSUPERUSER NOBYPASSRLS`. Rodar isto
     * como superusuario nao testaria nada: ele ignora toda policy em silencio.
     */
    it("uma empresa nao enxerga o canal da outra", async () => {
      await criarCanal(globex, filialGlobex, depositoGlobex, "LOJA");

      const vistos = await withTenantTransaction(
        db,
        acme,
        async (tx) => tx.select({ id: channels.id }).from(channels),
        usuario,
      );
      expect(vistos.map((c) => c.id)).toEqual([canalAcme]);
    });

    it("uma empresa nao enxerga o pedido da outra", async () => {
      const canalGlobex = await criarCanal(globex, filialGlobex, depositoGlobex, "LOJA");
      await inserirPedido(globex, canalGlobex, filialGlobex, "EXT-1");
      await inserirPedido(acme, canalAcme, filialAcme, "EXT-1");

      const vistos = await withTenantTransaction(
        db,
        acme,
        async (tx) => tx.select({ id: orders.id, companyId: orders.companyId }).from(orders),
        usuario,
      );
      expect(vistos).toHaveLength(1);
      expect(vistos[0]!.companyId).toBe(acme);
    });

    it("nao da para gravar um pedido no escopo de outra empresa", async () => {
      const erro = await withTenantTransaction(
        db,
        acme,
        async (tx) =>
          tx
            .insert(orders)
            .values({
              companyId: globex,
              channelId: canalAcme,
              branchId: filialGlobex,
              externalId: "INVASOR",
              customerName: "Cliente",
              itemsTotal: "0",
              freight: "0",
              discount: "0",
              total: "0",
              placedAt: new Date(),
            })
            .then(() => null)
            .catch((e: unknown) => e),
        usuario,
      );
      expect(erro).toBeTruthy();
    });
  });

  // -------------------------------------------------------------------------
  describe("a chave composta, e o que uma FK simples deixaria passar", () => {
    /**
     * O defeito 1 do CLAUDE.md: uma FK simples prova que a linha EXISTE, nao
     * que ela e da mesma empresa. A RLS nao pega, porque a conferencia de FK
     * roda como dono da tabela, por fora da policy.
     */
    it("um canal nao aponta para o deposito de outra empresa", async () => {
      const erro = await admin
        .insert(channels)
        .values({
          companyId: acme,
          branchId: filialAcme,
          warehouseId: depositoGlobex,
          code: "X",
          name: "X",
          safetyStock: "0",
        })
        .then(() => null)
        .catch((e: unknown) => e);
      expect(motivoDaFalha(erro)).toMatch(/deposito_fk|foreign key/i);
    });

    it("um anuncio nao aponta para o produto de outra empresa", async () => {
      const produtoGlobex = await criarProduto(globex);
      const erro = await admin
        .insert(publications)
        .values({ companyId: acme, channelId: canalAcme, productId: produtoGlobex })
        .then(() => null)
        .catch((e: unknown) => e);
      expect(motivoDaFalha(erro)).toMatch(/produto_fk|foreign key/i);
    });
  });

  // -------------------------------------------------------------------------
  describe("a idempotencia mora no banco", () => {
    /**
     * O CASO QUE JUSTIFICA O INDICE.
     *
     * Marketplace reentrega quando nao recebe confirmacao rapido. A
     * implementacao obvia - "consulta se existe, se nao existir insere" - sao
     * duas transacoes com uma janela no meio, e duas entregas simultaneas
     * passam por ela juntas. Aqui a segunda levanta conflito, e o conflito nao
     * depende de sorte de agendamento.
     */
    it("o mesmo pedido do mesmo canal nao entra duas vezes", async () => {
      await inserirPedido(acme, canalAcme, filialAcme, "PED-99");
      const erro = await inserirPedido(acme, canalAcme, filialAcme, "PED-99")
        .then(() => null)
        .catch((e: unknown) => e);
      expect(motivoDaFalha(erro)).toMatch(/uq_ecommerce_order_externo|duplicate key/i);
    });

    it("o mesmo identificador em CANAIS diferentes entra: sao pedidos diferentes", async () => {
      const outro = await criarCanal(acme, filialAcme, depositoAcme, "ML");
      await inserirPedido(acme, canalAcme, filialAcme, "1001");
      const [segundo] = await inserirPedido(acme, outro, filialAcme, "1001");
      expect(segundo).toBeTruthy();
    });

    it("o mesmo identificador em EMPRESAS diferentes entra", async () => {
      const canalGlobex = await criarCanal(globex, filialGlobex, depositoGlobex, "LOJA");
      await inserirPedido(acme, canalAcme, filialAcme, "1001");
      const [segundo] = await inserirPedido(globex, canalGlobex, filialGlobex, "1001");
      expect(segundo).toBeTruthy();
    });
  });

  // -------------------------------------------------------------------------
  describe("estado e venda andam juntos", () => {
    it("aceito sem venda nao entra: seria um pedido dizendo virou venda sem venda", async () => {
      const [pedido] = await inserirPedido(acme, canalAcme, filialAcme, "P1");
      const erro = await admin
        .execute(sql`UPDATE ecommerce_orders SET status = 'aceito' WHERE id = ${pedido!.id}`)
        .then(() => null)
        .catch((e: unknown) => e);
      expect(motivoDaFalha(erro)).toMatch(/aceite_tem_venda/i);
    });

    it("recusado sem motivo nao entra", async () => {
      const [pedido] = await inserirPedido(acme, canalAcme, filialAcme, "P2");
      const erro = await admin
        .execute(sql`UPDATE ecommerce_orders SET status = 'recusado' WHERE id = ${pedido!.id}`)
        .then(() => null)
        .catch((e: unknown) => e);
      expect(motivoDaFalha(erro)).toMatch(/recusa_tem_motivo/i);
    });

    it("recusado COM motivo entra", async () => {
      const [pedido] = await inserirPedido(acme, canalAcme, filialAcme, "P3");
      await admin.execute(sql`
        UPDATE ecommerce_orders
        SET status = 'recusado', refusal_reason = 'sem_estoque'
        WHERE id = ${pedido!.id}
      `);
      const { rows } = await admin.execute<{ status: string }>(
        sql`SELECT status FROM ecommerce_orders WHERE id = ${pedido!.id}`,
      );
      expect(rows[0]!.status).toBe("recusado");
    });
  });

  // -------------------------------------------------------------------------
  describe("o pedido aceito nao se apaga nem se desfaz", () => {
    async function aceitar(pedidoId: string): Promise<string> {
      // Uma venda de verdade, para a chave composta ter onde apontar.
      const vendaId = uuidv7();
      const cliente = await criarParceiro(acme);
      await admin.execute(sql`
        INSERT INTO sales_orders
          (id, company_id, branch_id, customer_id, status,
           items_total, discount, addition, freight, total, issued_at)
        VALUES (${vendaId}, ${acme}, ${filialAcme}, ${cliente}, 'confirmed',
                '100', '0', '0', '0', '100', now())
      `);
      await admin.execute(sql`
        UPDATE ecommerce_orders
        SET status = 'aceito', sale_id = ${vendaId}, accepted_at = now()
        WHERE id = ${pedidoId}
      `);
      return vendaId;
    }

    it("apagar um pedido que virou venda deixaria a venda sem origem", async () => {
      const [pedido] = await inserirPedido(acme, canalAcme, filialAcme, "P4");
      await aceitar(pedido!.id);

      const erro = await admin
        .execute(sql`DELETE FROM ecommerce_orders WHERE id = ${pedido!.id}`)
        .then(() => null)
        .catch((e: unknown) => e);
      expect(motivoDaFalha(erro)).toMatch(/ja virou a venda/i);
    });

    /**
     * Pedido que nunca virou negocio PODE sair. Isto nao e bloqueio de dado do
     * cliente (regra 1 do CLAUDE.md): o que a regra impede e apagar a ORIGEM de
     * um documento que existe.
     */
    it("um pedido recusado pode ser apagado: ele nunca virou negocio", async () => {
      const [pedido] = await inserirPedido(acme, canalAcme, filialAcme, "P5");
      await admin.execute(sql`
        UPDATE ecommerce_orders SET status = 'recusado', refusal_reason = 'outro'
        WHERE id = ${pedido!.id}
      `);
      await admin.execute(sql`DELETE FROM ecommerce_orders WHERE id = ${pedido!.id}`);
      const { rows } = await admin.execute(
        sql`SELECT 1 FROM ecommerce_orders WHERE id = ${pedido!.id}`,
      );
      expect(rows).toHaveLength(0);
    });

    it("trocar a venda de um pedido aceito deixaria a primeira orfa", async () => {
      const [pedido] = await inserirPedido(acme, canalAcme, filialAcme, "P6");
      await aceitar(pedido!.id);

      const outraVenda = uuidv7();
      const outroCliente = await criarParceiro(acme);
      await admin.execute(sql`
        INSERT INTO sales_orders
          (id, company_id, branch_id, customer_id, status,
           items_total, discount, addition, freight, total, issued_at)
        VALUES (${outraVenda}, ${acme}, ${filialAcme}, ${outroCliente}, 'confirmed',
                '1', '0', '0', '0', '1', now())
      `);

      const erro = await admin
        .execute(sql`UPDATE ecommerce_orders SET sale_id = ${outraVenda} WHERE id = ${pedido!.id}`)
        .then(() => null)
        .catch((e: unknown) => e);
      expect(motivoDaFalha(erro)).toMatch(/deixaria a venda orfa|devolucao/i);
    });

    it("desfazer o aceite por UPDATE nao passa: desfazer e devolucao em Vendas", async () => {
      const [pedido] = await inserirPedido(acme, canalAcme, filialAcme, "P7");
      await aceitar(pedido!.id);

      const erro = await admin
        .execute(
          sql`
          UPDATE ecommerce_orders
          SET status = 'cancelado', sale_id = NULL
          WHERE id = ${pedido!.id}
        `,
        )
        .then(() => null)
        .catch((e: unknown) => e);
      expect(motivoDaFalha(erro)).toMatch(/devolucao|orfa|ja foi aceito/i);
    });
  });

  // -------------------------------------------------------------------------
  describe("a chave publica da vitrine", () => {
    it("resolve empresa e canal sem escopo nenhum publicado", async () => {
      await admin.execute(
        sql`UPDATE ecommerce_channels SET public_key = ${"chave-acme"} WHERE id = ${canalAcme}`,
      );

      // Sem `withTenantTransaction`: e exatamente esta a situacao da vitrine.
      const { rows } = await db.execute<{ company_id: string; channel_id: string }>(
        sql`SELECT * FROM nexora_ecommerce_canal_por_chave(${"chave-acme"})`,
      );
      expect(rows).toHaveLength(1);
      expect(rows[0]!.company_id).toBe(acme);
      expect(rows[0]!.channel_id).toBe(canalAcme);
    });

    it("canal desligado some da vitrine na requisicao seguinte", async () => {
      await admin.execute(sql`
        UPDATE ecommerce_channels SET public_key = ${"chave-2"}, is_active = false
        WHERE id = ${canalAcme}
      `);
      const { rows } = await db.execute(
        sql`SELECT * FROM nexora_ecommerce_canal_por_chave(${"chave-2"})`,
      );
      expect(rows).toHaveLength(0);
    });

    /**
     * A funcao e o unico ponto do sistema que le sem escopo, e o que a torna
     * aceitavel e ela devolver APENAS os dois identificadores. Se um dia
     * alguem acrescentar uma coluna ao retorno, este caso reprova - e a
     * conversa acontece antes, e nao depois.
     */
    it("devolve apenas os dois identificadores, e nada mais", async () => {
      await admin.execute(
        sql`UPDATE ecommerce_channels SET public_key = ${"chave-3"} WHERE id = ${canalAcme}`,
      );
      const { rows } = await db.execute<Record<string, unknown>>(
        sql`SELECT * FROM nexora_ecommerce_canal_por_chave(${"chave-3"})`,
      );
      expect(Object.keys(rows[0]!).sort()).toEqual(["channel_id", "company_id"]);
    });

    it("duas empresas nao compartilham a mesma chave publica", async () => {
      const canalGlobex = await criarCanal(globex, filialGlobex, depositoGlobex, "LOJA");
      await admin.execute(
        sql`UPDATE ecommerce_channels SET public_key = ${"repetida"} WHERE id = ${canalAcme}`,
      );
      const erro = await admin
        .execute(
          sql`UPDATE ecommerce_channels SET public_key = ${"repetida"} WHERE id = ${canalGlobex}`,
        )
        .then(() => null)
        .catch((e: unknown) => e);
      expect(motivoDaFalha(erro)).toMatch(/chave_publica|duplicate key/i);
    });
  });

  // -------------------------------------------------------------------------
  describe("um produto tem um anuncio por canal", () => {
    it("o segundo anuncio do mesmo produto no mesmo canal nao entra", async () => {
      await admin
        .insert(publications)
        .values({ companyId: acme, channelId: canalAcme, productId: produtoAcme });
      const erro = await admin
        .insert(publications)
        .values({ companyId: acme, channelId: canalAcme, productId: produtoAcme })
        .then(() => null)
        .catch((e: unknown) => e);
      expect(motivoDaFalha(erro)).toMatch(/uq_ecommerce_publication_produto|duplicate key/i);
    });

    it("o mesmo produto em canais diferentes tem anuncios diferentes", async () => {
      const outro = await criarCanal(acme, filialAcme, depositoAcme, "ML");
      await admin
        .insert(publications)
        .values({ companyId: acme, channelId: canalAcme, productId: produtoAcme });
      const [segundo] = await admin
        .insert(publications)
        .values({ companyId: acme, channelId: outro, productId: produtoAcme, price: "120.00" })
        .returning();
      expect(segundo!.price).toBe("120.000000");
    });

    it("anuncio com preco zero ou negativo nao entra", async () => {
      for (const preco of ["0", "-1"]) {
        const erro = await admin
          .insert(publications)
          .values({ companyId: acme, channelId: canalAcme, productId: produtoAcme, price: preco })
          .then(() => null)
          .catch((e: unknown) => e);
        expect(motivoDaFalha(erro)).toMatch(/publication_preco/i);
      }
    });
  });

  // -------------------------------------------------------------------------
  describe("o item do pedido", () => {
    it("quantidade zero nao e item", async () => {
      const [pedido] = await inserirPedido(acme, canalAcme, filialAcme, "P8");
      const erro = await admin
        .insert(orderItems)
        .values({
          companyId: acme,
          orderId: pedido!.id,
          productId: produtoAcme,
          description: "Produto",
          quantity: "0",
          unitPrice: "10",
          discount: "0",
          total: "0",
        })
        .then(() => null)
        .catch((e: unknown) => e);
      expect(motivoDaFalha(erro)).toMatch(/item_quantidade/i);
    });

    it("apagar o pedido leva os itens junto", async () => {
      const [pedido] = await inserirPedido(acme, canalAcme, filialAcme, "P9");
      await admin.insert(orderItems).values({
        companyId: acme,
        orderId: pedido!.id,
        productId: produtoAcme,
        description: "Produto",
        quantity: "1",
        unitPrice: "10",
        discount: "0",
        total: "10",
      });
      await admin.execute(sql`DELETE FROM ecommerce_orders WHERE id = ${pedido!.id}`);
      const { rows } = await admin.execute(
        sql`SELECT 1 FROM ecommerce_order_items WHERE order_id = ${pedido!.id}`,
      );
      expect(rows).toHaveLength(0);
    });
  });
});
