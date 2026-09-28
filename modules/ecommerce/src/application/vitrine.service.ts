import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import { DATABASE } from "@nexora/api-kit";
import { activeModuleIds, somarDecimais, withTenantTransaction, type Database } from "@nexora/core";
import { and, eq, inArray, sql } from "drizzle-orm";
import {
  CATALOGO_DA_LOJA,
  ESTOQUE_DA_LOJA,
  VENDAS_DA_LOJA,
  type CatalogoDaLoja,
  type EstoqueDaLoja,
  type VendasDaLoja,
} from "./ports.js";
import { disponivelParaVenda, faixaDaVitrine, type Promessas } from "../domain/disponibilidade.js";
import { precoDoAnuncio } from "../domain/preco.js";
import { channels, orderItems, orders, publications } from "../schema/ecommerce.js";

export interface ItemDaVitrine {
  readonly productId: string;
  readonly sku: string;
  readonly titulo: string;
  readonly descricao: string | null;
  readonly preco: string;
  readonly unitCode: string;
  readonly temEstoque: boolean;
  readonly restam: number | null;
}

export interface CanalResolvido {
  readonly companyId: string;
  readonly channelId: string;
  readonly warehouseId: string;
  readonly branchId: string;
  readonly safetyStock: string;
  readonly nome: string;
}

/**
 * A VITRINE: o que a loja mostra, e quanto ela diz ter.
 *
 * Este servico existe separado do resto porque ele e o unico que responde a
 * quem NAO esta autenticado. Toda decisao aqui e tomada com essa pessoa em
 * mente: o que ela pode ver, o que ela nao pode descobrir, e o que ela pode
 * fazer clicando muitas vezes.
 */
@Injectable()
export class VitrineService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(CATALOGO_DA_LOJA) private readonly catalogo: CatalogoDaLoja,
    @Inject(ESTOQUE_DA_LOJA) private readonly estoque: EstoqueDaLoja,
    @Inject(VENDAS_DA_LOJA) private readonly vendas: VendasDaLoja,
  ) {}

  /**
   * Descobre a empresa a partir da chave publica do canal.
   *
   * O UNICO ponto do sistema que le sem escopo, e ele existe por necessidade
   * mecanica: no instante da consulta ainda nao ha empresa para publicar em
   * `app.company_id`, entao com a RLS valendo a busca devolveria zero linhas - e
   * a vitrine responderia "loja nao encontrada" para toda loja que existe.
   *
   * A funcao do banco devolve APENAS os dois identificadores. Todo o resto -
   * inclusive o nome do canal, logo abaixo - vem de uma transacao com escopo,
   * ja sabendo a empresa, passando pela RLS como qualquer outra leitura.
   *
   * O GATE DE MODULO ACONTECE AQUI, e nao por decorador.
   *
   * `@RequiresModule` le a empresa do contexto AUTENTICADO, e na vitrine nao
   * ha contexto autenticado: a empresa so passa a existir depois desta funcao.
   * Sem esta conferencia, desligar o modulo Loja fecharia todas as telas
   * internas e deixaria a vitrine no ar, vendendo - que e o pior desfecho
   * possivel, porque ninguem estaria olhando.
   *
   * E devolve `null`, e nao um erro com codigo: quem chama transforma em 404
   * sem mensagem. Responder `MODULE_NOT_ACTIVE` a um desconhecido na internet
   * entregaria o estado comercial da empresa - que ela usa este sistema, e que
   * desligou (ou nao contratou) este modulo.
   */
  async resolverCanal(chavePublica: string): Promise<CanalResolvido | null> {
    const chave = chavePublica.trim();
    if (!chave) return null;

    const { rows } = await this.db.execute<{ company_id: string; channel_id: string }>(
      sql`SELECT * FROM nexora_ecommerce_canal_por_chave(${chave})`,
    );
    const encontrado = rows[0];
    if (!encontrado) return null;

    return withTenantTransaction(this.db, encontrado.company_id, async (tx) => {
      const ativos = await activeModuleIds(tx, encontrado.company_id);
      if (!ativos.has("ecommerce")) return null;

      const [canal] = await tx
        .select({
          warehouseId: channels.warehouseId,
          branchId: channels.branchId,
          safetyStock: channels.safetyStock,
          nome: channels.name,
        })
        .from(channels)
        .where(
          and(
            eq(channels.companyId, encontrado.company_id),
            eq(channels.id, encontrado.channel_id),
          ),
        )
        .limit(1);
      if (!canal) return null;

      return {
        companyId: encontrado.company_id,
        channelId: encontrado.channel_id,
        warehouseId: canal.warehouseId,
        branchId: canal.branchId,
        safetyStock: canal.safetyStock,
        nome: canal.nome,
      };
    });
  }

  /**
   * O catalogo publicado de um canal, com a disponibilidade ja calculada.
   *
   * Tres consultas em LOTE - saldo, reservado em vendas, pendente na loja - e
   * nao tres por produto. Uma vitrine de cinquenta itens que perguntasse item a
   * item abriria cento e cinquenta transacoes, e cada porta abre a propria.
   */
  async catalogoDoCanal(
    canal: CanalResolvido,
    opcoes: { readonly busca?: string; readonly sku?: string; readonly limite?: number } = {},
  ): Promise<readonly ItemDaVitrine[]> {
    const limite = Math.min(Math.max(opcoes.limite ?? 60, 1), 200);
    const busca = (opcoes.busca ?? "").trim();
    const sku = (opcoes.sku ?? "").trim();

    // A decisao de QUAIS produtos aparecem e do banco, e nao um recorte feito
    // aqui depois: filtrar em JavaScript uma janela fixa faria o item fora da
    // janela sumir da vitrine - e a loja afirmaria nao ter um produto que tem
    // (CLAUDE.md, defeito 3).
    const anuncios = await withTenantTransaction(this.db, canal.companyId, async (tx) =>
      tx
        .select({
          productId: publications.productId,
          title: publications.title,
          description: publications.description,
          price: publications.price,
          safetyStock: publications.safetyStock,
        })
        .from(publications)
        .where(
          and(
            eq(publications.companyId, canal.companyId),
            eq(publications.channelId, canal.channelId),
            eq(publications.isPublished, true),
            busca
              ? sql`(${publications.title} ILIKE ${`%${busca}%`} OR EXISTS (
                  SELECT 1 FROM registry_products p
                  WHERE p.id = ${publications.productId}
                    AND p.company_id = ${canal.companyId}
                    AND (p.name ILIKE ${`%${busca}%`} OR p.sku ILIKE ${`%${busca}%`})
                ))`
              : sql`true`,
            // SKU por IGUALDADE, e nao por trecho: a busca acima casa quem
            // CONTEM o texto, e o item certo podia ficar fora da janela.
            sku
              ? sql`EXISTS (
                  SELECT 1 FROM registry_products p
                  WHERE p.id = ${publications.productId}
                    AND p.company_id = ${canal.companyId}
                    AND upper(p.sku) = upper(${sku})
                )`
              : sql`true`,
          ),
        )
        .limit(limite),
    );
    if (anuncios.length === 0) return [];

    const ids = anuncios.map((a) => a.productId);

    // As portas ficam FORA de qualquer transacao (defeito 2): cada uma abre a
    // propria, e chama-las de dentro travaria a API quando o pool esgotasse.
    const [produtos, saldos, reservados, pendentes] = await Promise.all([
      this.catalogo.produtos(canal.companyId, ids),
      this.estoque.saldos(canal.companyId, canal.warehouseId, ids),
      this.vendas.reservados(canal.companyId, ids),
      this.pendenteNaLoja(canal.companyId, ids),
    ]);

    const itens: ItemDaVitrine[] = [];
    for (const anuncio of anuncios) {
      const produto = produtos.get(anuncio.productId);
      // Produto removido ou desativado no cadastro sai da vitrine na hora, sem
      // depender de alguem lembrar de despublicar. Publicar e uma decisao;
      // desativar no cadastro e outra, e a segunda tem de valer.
      if (!produto || !produto.isActive) continue;

      const preco = precoDoAnuncio(anuncio.price, produto.salePrice);
      // Sem preco nao ha anuncio. Mostrar "R$ 0,00" faria alguem comprar.
      if (preco === null) continue;

      const disponivel = disponivelParaVenda({
        saldo: saldos.get(anuncio.productId) ?? "0",
        reservadoEmVendas: reservados.get(anuncio.productId) ?? "0",
        pendenteNaLoja: pendentes.get(anuncio.productId) ?? "0",
        reservaDeSeguranca: anuncio.safetyStock ?? canal.safetyStock,
      });
      const faixa = faixaDaVitrine(disponivel);

      itens.push({
        productId: anuncio.productId,
        sku: produto.sku,
        titulo: anuncio.title ?? produto.name,
        descricao: anuncio.description,
        preco,
        unitCode: produto.unitCode,
        temEstoque: faixa.temEstoque,
        restam: faixa.restam,
      });
    }
    return itens;
  }

  /**
   * Um item da vitrine, pelo SKU exato.
   *
   * A rota de detalhe buscava por TRECHO - `ILIKE '%sku%'` no titulo, no nome
   * e no SKU -, pegava os duzentos primeiros e procurava o exato ali dentro. O
   * comentario dela dizia o contrario. Um SKU curto, contido no nome de
   * duzentos outros anuncios, ficava fora da janela: a loja respondia 404 para
   * um produto publicado e com estoque (CLAUDE.md, defeitos 3 e 5).
   */
  async itemPorSku(canal: CanalResolvido, sku: string): Promise<ItemDaVitrine | null> {
    const alvo = sku.trim().toUpperCase();
    if (!alvo) return null;
    const itens = await this.catalogoDoCanal(canal, { sku: alvo, limite: 2 });
    return itens.find((i) => i.sku.toUpperCase() === alvo) ?? null;
  }

  /**
   * Quanto de cada produto esta preso em pedido da loja ainda NAO aceito.
   *
   * O termo que some das implementacoes ingenuas. Entre o cliente comprar e
   * alguem aqui aceitar, o item nao aparece em Vendas - a venda nao existe
   * ainda -, entao o reservado de Vendas nao o cobre. Sem esta consulta a loja
   * continua anunciando o que ja foi comprado.
   *
   * O filtro de status vai no SQL: trazer todos os itens da empresa para
   * descartar quase todos e o defeito 3, e num produto vendido milhares de
   * vezes a diferenca deixa de ser teorica.
   */
  private async pendenteNaLoja(
    companyId: string,
    productIds: readonly string[],
  ): Promise<ReadonlyMap<string, string>> {
    if (productIds.length === 0) return new Map();

    const linhas = await withTenantTransaction(this.db, companyId, async (tx) =>
      tx
        .select({ productId: orderItems.productId, quantity: orderItems.quantity })
        .from(orderItems)
        .innerJoin(orders, eq(orders.id, orderItems.orderId))
        .where(
          and(
            eq(orderItems.companyId, companyId),
            inArray(orderItems.productId, [...productIds]),
            // `recebido` e o unico estado que segura estoque. Contar o aceito
            // junto com a venda somaria a mesma peca duas vezes, e a loja
            // anunciaria menos do que tem.
            eq(orders.status, "recebido"),
          ),
        ),
    );

    const porProduto = new Map<string, string[]>();
    for (const linha of linhas) {
      const lista = porProduto.get(linha.productId) ?? [];
      lista.push(linha.quantity);
      porProduto.set(linha.productId, lista);
    }

    const total = new Map<string, string>();
    for (const [productId, quantidades] of porProduto) {
      // `somarDecimais` e nao `reduce` com `Number`: somar milhares de
      // quantidades em ponto flutuante acumula erro que aparece como reserva
      // que nao bate com o pedido.
      total.set(productId, somarDecimais(quantidades));
    }
    return total;
  }

  /**
   * As TRES promessas de um produto, cruas.
   *
   * Devolve as parcelas e nao o resultado de proposito: quem chama e o aceite,
   * e o aceite precisa de uma pergunta diferente da vitrine. A vitrine quer "o
   * que da para anunciar", com piso em zero; o aceite quer saber se o saldo
   * livre - que pode ser negativo - continua cabendo. Entregar so o numero com
   * piso obrigaria o chamador a reconstruir a conta, e a reconstrucao natural
   * da uma tautologia (ver `cabeNoQueExiste`).
   */
  async promessasDe(canal: CanalResolvido, productId: string): Promise<Promessas> {
    const anuncio = await withTenantTransaction(this.db, canal.companyId, async (tx) => {
      const [linha] = await tx
        .select({ safetyStock: publications.safetyStock })
        .from(publications)
        .where(
          and(
            eq(publications.companyId, canal.companyId),
            eq(publications.channelId, canal.channelId),
            eq(publications.productId, productId),
            eq(publications.isPublished, true),
          ),
        )
        .limit(1);
      return linha ?? null;
    });
    // Nao publicado neste canal nao tem disponibilidade: nao esta a venda aqui.
    if (!anuncio) throw new NotFoundException("Produto não está publicado neste canal.");

    const ids = [productId];
    const [saldos, reservados, pendentes] = await Promise.all([
      this.estoque.saldos(canal.companyId, canal.warehouseId, ids),
      this.vendas.reservados(canal.companyId, ids),
      this.pendenteNaLoja(canal.companyId, ids),
    ]);

    return {
      saldo: saldos.get(productId) ?? "0",
      reservadoEmVendas: reservados.get(productId) ?? "0",
      pendenteNaLoja: pendentes.get(productId) ?? "0",
      reservaDeSeguranca: anuncio.safetyStock ?? canal.safetyStock,
    };
  }
}
