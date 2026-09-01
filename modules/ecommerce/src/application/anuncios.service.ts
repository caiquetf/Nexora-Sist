import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { DATABASE } from "@nexora/api-kit";
import { recordAudit, withTenantTransaction, type Database } from "@nexora/core";
import { and, eq, sql } from "drizzle-orm";
import { uuidv7 } from "uuidv7";
import {
  CATALOGO_DA_LOJA,
  ESTOQUE_DA_LOJA,
  type CatalogoDaLoja,
  type EstoqueDaLoja,
} from "./ports.js";
import { precoDoAnuncio, publicavel } from "../domain/preco.js";
import { channels, publications } from "../schema/ecommerce.js";
import type { Ator } from "./pedidos.service.js";

export interface EntradaDeCanal {
  readonly code: string;
  readonly name: string;
  readonly branchId: string;
  readonly warehouseId: string;
  readonly kind?: "storefront" | "marketplace";
  readonly publicKey?: string | null;
  readonly credentialRef?: string | null;
  readonly safetyStock?: string | null;
  readonly isActive?: boolean;
}

export interface EntradaDeAnuncio {
  readonly productId: string;
  readonly title?: string | null;
  readonly description?: string | null;
  readonly price?: string | null;
  readonly safetyStock?: string | null;
}

/**
 * CANAIS E ANUNCIOS: a configuracao da loja.
 *
 * O que este servico decide e o que fica VISIVEL para o mundo, e por isso ele
 * recusa mais do que aceita. Um erro aqui aparece na internet antes de aparecer
 * numa tela interna, e quem comprou pelo preco errado tem razao de cobra-lo.
 */
@Injectable()
export class AnunciosService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(CATALOGO_DA_LOJA) private readonly catalogo: CatalogoDaLoja,
    @Inject(ESTOQUE_DA_LOJA) private readonly estoque: EstoqueDaLoja,
  ) {}

  // -------------------------------------------------------------------------
  // Canais
  // -------------------------------------------------------------------------

  async criarCanal(ator: Ator, entrada: EntradaDeCanal) {
    // PORTA, fora da transacao (defeito 2). O valor entra nela ja conferido.
    const depositoOk = await this.estoque.depositoAtivo(ator.companyId, entrada.warehouseId);
    if (!depositoOk) {
      throw new BadRequestException(
        "O depósito escolhido não existe nesta empresa ou está desativado. " +
          "É dele que a mercadoria vendida neste canal vai sair.",
      );
    }

    const id = uuidv7();
    try {
      return await withTenantTransaction(
        this.db,
        ator.companyId,
        async (tx) => {
          const [canal] = await tx
            .insert(channels)
            .values({
              id,
              companyId: ator.companyId,
              branchId: entrada.branchId,
              warehouseId: entrada.warehouseId,
              code: entrada.code.trim().toUpperCase(),
              name: entrada.name.trim(),
              kind: entrada.kind ?? "storefront",
              publicKey: normalizarChave(entrada.publicKey),
              credentialRef: entrada.credentialRef?.trim() || null,
              safetyStock: entrada.safetyStock ?? "0",
              isActive: entrada.isActive ?? true,
              createdBy: ator.userId,
              updatedBy: ator.userId,
            })
            .returning();

          await recordAudit(tx, {
            companyId: ator.companyId,
            userId: ator.userId,
            action: "ecommerce.channel.created",
            entityType: "ecommerce_channel",
            entityId: id,
            after: { code: canal!.code, kind: canal!.kind },
            ipAddress: ator.ipAddress,
          });
          return canal!;
        },
        ator.userId,
      );
    } catch (erro) {
      throw traduzirConflito(erro);
    }
  }

  async atualizarCanal(ator: Ator, channelId: string, entrada: Partial<EntradaDeCanal>) {
    if (entrada.warehouseId) {
      const ok = await this.estoque.depositoAtivo(ator.companyId, entrada.warehouseId);
      if (!ok) throw new BadRequestException("O depósito escolhido não existe ou está desativado.");
    }

    try {
      return await withTenantTransaction(
        this.db,
        ator.companyId,
        async (tx) => {
          const [antes] = await tx
            .select()
            .from(channels)
            .where(and(eq(channels.companyId, ator.companyId), eq(channels.id, channelId)))
            .limit(1);
          if (!antes) throw new NotFoundException("Canal não encontrado.");

          const [canal] = await tx
            .update(channels)
            .set({
              ...(entrada.name !== undefined ? { name: entrada.name.trim() } : {}),
              ...(entrada.branchId !== undefined ? { branchId: entrada.branchId } : {}),
              ...(entrada.warehouseId !== undefined ? { warehouseId: entrada.warehouseId } : {}),
              ...(entrada.publicKey !== undefined
                ? { publicKey: normalizarChave(entrada.publicKey) }
                : {}),
              ...(entrada.credentialRef !== undefined
                ? { credentialRef: entrada.credentialRef?.trim() || null }
                : {}),
              ...(entrada.safetyStock !== undefined
                ? { safetyStock: entrada.safetyStock ?? "0" }
                : {}),
              ...(entrada.isActive !== undefined ? { isActive: entrada.isActive } : {}),
              updatedBy: ator.userId,
            })
            .where(and(eq(channels.companyId, ator.companyId), eq(channels.id, channelId)))
            .returning();

          await recordAudit(tx, {
            companyId: ator.companyId,
            userId: ator.userId,
            action: "ecommerce.channel.updated",
            entityType: "ecommerce_channel",
            entityId: channelId,
            // A chave publica aparece na auditoria; a credencial nunca aparece
            // - e por isso ela e um NOME de variavel de ambiente, e nao o valor.
            before: { isActive: antes.isActive, publicKey: antes.publicKey },
            after: { isActive: canal!.isActive, publicKey: canal!.publicKey },
            ipAddress: ator.ipAddress,
          });
          return canal!;
        },
        ator.userId,
      );
    } catch (erro) {
      throw traduzirConflito(erro);
    }
  }

  async listarCanais(companyId: string) {
    return withTenantTransaction(this.db, companyId, async (tx) =>
      tx
        .select()
        .from(channels)
        .where(and(eq(channels.companyId, companyId), sql`${channels.deletedAt} IS NULL`))
        .orderBy(channels.code),
    );
  }

  // -------------------------------------------------------------------------
  // Anuncios
  // -------------------------------------------------------------------------

  /**
   * Cria ou atualiza o anuncio de um produto num canal.
   *
   * NAO publica: cria o anuncio desligado. Publicar e um segundo ato, de
   * proposito - quem esta montando o catalogo mexe em titulo, descricao e preco
   * varias vezes, e cada salvamento nao pode empurrar a versao intermediaria
   * para a internet.
   */
  async salvarAnuncio(ator: Ator, channelId: string, entrada: EntradaDeAnuncio) {
    await this.canal(ator.companyId, channelId);

    const produtos = await this.catalogo.produtos(ator.companyId, [entrada.productId]);
    const produto = produtos.get(entrada.productId);
    if (!produto) throw new BadRequestException("O produto não existe nesta empresa.");

    return withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const [existente] = await tx
          .select({ id: publications.id })
          .from(publications)
          .where(
            and(
              eq(publications.companyId, ator.companyId),
              eq(publications.channelId, channelId),
              eq(publications.productId, entrada.productId),
            ),
          )
          .limit(1);

        const campos = {
          title: entrada.title?.trim() || null,
          description: entrada.description?.trim() || null,
          price: entrada.price?.trim() || null,
          safetyStock: entrada.safetyStock?.trim() || null,
          updatedBy: ator.userId,
        };

        const [anuncio] = existente
          ? await tx
              .update(publications)
              .set(campos)
              .where(
                and(eq(publications.companyId, ator.companyId), eq(publications.id, existente.id)),
              )
              .returning()
          : await tx
              .insert(publications)
              .values({
                companyId: ator.companyId,
                channelId,
                productId: entrada.productId,
                ...campos,
                isPublished: false,
                createdBy: ator.userId,
              })
              .returning();

        await recordAudit(tx, {
          companyId: ator.companyId,
          userId: ator.userId,
          action: "ecommerce.publication.saved",
          entityType: "ecommerce_publication",
          entityId: anuncio!.id,
          after: { productId: entrada.productId, price: campos.price },
          ipAddress: ator.ipAddress,
        });
        return anuncio!;
      },
      ator.userId,
    );
  }

  /**
   * Poe o anuncio no ar.
   *
   * A conferencia de preco acontece AQUI e nao no salvamento: o preco pode vir
   * do cadastro, e o produto pode ter perdido o preco de tabela depois que o
   * anuncio foi montado. Conferir so na criacao deixaria passar exatamente esse
   * caso - vitrine mostrando "R$ 0,00", e alguem comprando.
   */
  async publicar(ator: Ator, channelId: string, publicationId: string) {
    const anuncio = await this.anuncio(ator.companyId, channelId, publicationId);

    const produtos = await this.catalogo.produtos(ator.companyId, [anuncio.productId]);
    const produto = produtos.get(anuncio.productId);
    if (!produto) throw new BadRequestException("O produto do anúncio não existe mais.");
    if (!produto.isActive) {
      throw new ConflictException(
        "O produto está desativado no cadastro. Reative-o antes de publicá-lo na loja — " +
          "desativar é a forma de tirar um item de linha, e publicá-lo assim o contradiz.",
      );
    }

    const preco = precoDoAnuncio(anuncio.price, produto.salePrice);
    if (!publicavel(preco)) {
      throw new ConflictException(
        `${produto.name} não tem preço: nem no anúncio, nem no cadastro. ` +
          "Um anúncio sem preço apareceria como R$ 0,00 na vitrine, e alguém compraria.",
      );
    }

    return this.mudarPublicacao(ator, publicationId, true);
  }

  /**
   * Tira o anuncio do ar, e PRESERVA a linha.
   *
   * Despublicar esconde; nao apaga. O anuncio guarda o preco escolhido, o
   * titulo escrito e o id do anuncio na praca - apagar tudo isso a cada pausa
   * sazonal obrigaria a remontar o catalogo toda vez, e perderia o vinculo com
   * o marketplace (MODULE_SYSTEM: desativar preserva dados).
   */
  async despublicar(ator: Ator, channelId: string, publicationId: string) {
    await this.anuncio(ator.companyId, channelId, publicationId);
    return this.mudarPublicacao(ator, publicationId, false);
  }

  private async mudarPublicacao(ator: Ator, publicationId: string, publicado: boolean) {
    return withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const [anuncio] = await tx
          .update(publications)
          .set({
            isPublished: publicado,
            publishedAt: publicado ? new Date() : null,
            updatedBy: ator.userId,
          })
          .where(
            and(eq(publications.companyId, ator.companyId), eq(publications.id, publicationId)),
          )
          .returning();

        await recordAudit(tx, {
          companyId: ator.companyId,
          userId: ator.userId,
          action: publicado ? "ecommerce.publication.published" : "ecommerce.publication.hidden",
          entityType: "ecommerce_publication",
          entityId: publicationId,
          after: { isPublished: publicado },
          ipAddress: ator.ipAddress,
        });
        return anuncio!;
      },
      ator.userId,
    );
  }

  async listarAnuncios(companyId: string, channelId: string) {
    return withTenantTransaction(this.db, companyId, async (tx) =>
      tx
        .select()
        .from(publications)
        .where(and(eq(publications.companyId, companyId), eq(publications.channelId, channelId))),
    );
  }

  private async canal(companyId: string, channelId: string) {
    return withTenantTransaction(this.db, companyId, async (tx) => {
      const [canal] = await tx
        .select()
        .from(channels)
        .where(and(eq(channels.companyId, companyId), eq(channels.id, channelId)))
        .limit(1);
      if (!canal) throw new NotFoundException("Canal não encontrado.");
      return canal;
    });
  }

  private async anuncio(companyId: string, channelId: string, publicationId: string) {
    return withTenantTransaction(this.db, companyId, async (tx) => {
      const [anuncio] = await tx
        .select()
        .from(publications)
        .where(
          and(
            eq(publications.companyId, companyId),
            eq(publications.channelId, channelId),
            eq(publications.id, publicationId),
          ),
        )
        .limit(1);
      if (!anuncio) throw new NotFoundException("Anúncio não encontrado neste canal.");
      return anuncio;
    });
  }
}

/** String vazia vira nulo: `""` num indice unico parcial e um valor, e colide. */
function normalizarChave(chave: string | null | undefined): string | null {
  const limpa = chave?.trim();
  return limpa ? limpa : null;
}

/**
 * A colisao do indice unico, dita em portugues.
 *
 * Duas colisoes possiveis aqui, e as duas precisam de frases diferentes: o
 * codigo do canal repetido na empresa, e a chave publica repetida na
 * INSTALACAO. A segunda e a mais confusa de todas para quem a encontra, porque
 * a outra empresa que ja usa aquela chave e invisivel para quem esta olhando.
 */
function traduzirConflito(erro: unknown): unknown {
  if (codigoDoPostgres(erro) !== "23505") return erro;
  const texto = mensagemInteira(erro);
  if (texto.includes("chave_publica")) {
    return new ConflictException(
      "Esta chave pública já está em uso. Ela identifica a loja na internet e precisa ser " +
        "única em toda a instalação — escolha outra, mais específica.",
    );
  }
  return new ConflictException("Já existe um canal com este código nesta empresa.");
}

function mensagemInteira(erro: unknown): string {
  const partes: string[] = [];
  let atual: unknown = erro;
  for (let salto = 0; salto < 5 && atual instanceof Error; salto += 1) {
    partes.push(atual.message);
    atual = (atual as { cause?: unknown }).cause;
  }
  return partes.join(" | ");
}

/**
 * O SQLSTATE, procurado na CADEIA de causas.
 *
 * O drizzle embrulha o erro do driver, e o codigo fica na causa. Ler
 * `erro.code` direto devolve `undefined` sempre, e a traducao nunca acontece.
 */
function codigoDoPostgres(erro: unknown): string | undefined {
  let atual: unknown = erro;
  for (let salto = 0; salto < 5 && atual; salto += 1) {
    const codigo = (atual as { code?: unknown }).code;
    if (typeof codigo === "string") return codigo;
    atual = (atual as { cause?: unknown }).cause;
  }
  return undefined;
}
