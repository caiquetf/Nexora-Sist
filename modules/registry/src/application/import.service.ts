import { Inject, Injectable } from "@nestjs/common";
import { DATABASE } from "@nexora/api-kit";
import { ScopedDb, recordAudit, withTenantTransaction, type Database } from "@nexora/core";
import { and, eq, inArray, sql } from "drizzle-orm";
import { lerCsv, normalizarCabecalho, descobrirSeparador } from "../domain/csv.js";
import { textoDeBusca } from "../domain/busca.js";
import { normalizarGtin, validarGtin } from "../domain/gtin.js";
import { CAMPOS_IMPORTAVEIS, type CampoImportavel } from "../api/import.dto.js";
import {
  attributes,
  attributeValues,
  categories,
  productAttributes,
  products,
  units,
} from "../schema/products.js";
import type { Ator } from "./partners.service.js";

/**
 * Importacao de produtos por arquivo.
 *
 * O risco 10 do briefing em pessoa: migrar do ERP legado e o obstaculo
 * COMERCIAL da venda. Quem ja tem quinze mil produtos num sistema antigo nao
 * troca de ERP se precisar redigitar tudo - e o importador que exige o arquivo
 * num formato exato, sem dizer o que esta errado, e o mesmo que nao existir.
 *
 * Tres decisoes vem disso:
 *
 * 1. **Idempotente pelo codigo.** O SKU e a chave natural: linha com codigo que
 *    ja existe ATUALIZA, e nao duplica. Isso e o que torna seguro rodar o mesmo
 *    arquivo de novo - e rodar de novo e o que a pessoa vai fazer, porque a
 *    primeira tentativa sempre tem erro.
 * 2. **Parcial, com relatorio.** Um arquivo de 15 mil linhas com 12 erradas nao
 *    pode falhar inteiro. As boas entram, as ruins voltam com linha, coluna e
 *    motivo - e como a importacao e idempotente, corrigir as 12 e rodar o
 *    arquivo inteiro de novo nao duplica as 14.988.
 * 3. **Ensaio antes de valer.** `dryRun` percorre o arquivo inteiro e nao grava
 *    nada. E o que permite ler o relatorio ANTES de sujar a base - a alternativa
 *    e descobrir o erro com os dados ja dentro.
 */

export interface ErroDeImportacao {
  readonly linha: number;
  readonly coluna: string | null;
  readonly mensagem: string;
}

export interface ResultadoDaImportacao {
  readonly ensaio: boolean;
  readonly linhas: number;
  readonly criados: number;
  readonly atualizados: number;
  readonly recusados: number;
  /** Categorias do arquivo que nao existiam e foram (ou, no ensaio, seriam) criadas. */
  readonly categoriasCriadas: readonly string[];
  readonly erros: readonly ErroDeImportacao[];
}

export interface PreviaDoArquivo {
  readonly separador: string;
  readonly colunas: readonly string[];
  readonly amostra: readonly (readonly string[])[];
  readonly linhas: number;
  /** Palpite de qual coluna do arquivo alimenta cada campo do cadastro. */
  readonly sugestao: Readonly<Record<string, string>>;
}

/**
 * Como cada campo costuma se chamar num arquivo de ERP legado.
 *
 * A lista existe porque a alternativa e o cliente mapear onze colunas a mao
 * antes de ver qualquer resultado - e e nesse passo que a importacao e
 * abandonada. O palpite acerta a maioria e a tela deixa corrigir.
 */
const APELIDOS: Readonly<Record<CampoImportavel, readonly string[]>> = {
  sku: ["sku", "codigo", "cod", "codigo_produto", "referencia", "ref", "id"],
  name: ["name", "nome", "descricao", "produto", "descricao_produto", "titulo"],
  barcode: ["barcode", "codigo_barras", "ean", "gtin", "cod_barras", "ean13"],
  description: ["description", "descricao_completa", "observacao", "detalhes"],
  categoryPath: ["categoria", "category", "grupo", "familia", "departamento"],
  unitCode: ["unidade", "unit", "un", "unidade_medida", "sigla"],
  costPrice: ["custo", "preco_custo", "cost", "valor_custo", "preco_de_custo"],
  salePrice: ["preco", "preco_venda", "price", "valor", "preco_de_venda", "venda"],
  ncm: ["ncm"],
  cest: ["cest"],
  taxOrigin: ["origem", "origem_mercadoria", "tax_origin"],
  labelName: [
    "nome_etiqueta",
    "nome_na_etiqueta",
    "descricao_etiqueta",
    "abreviado",
    "nome_abreviado",
  ],
  labelModel: ["etiqueta", "tipo_etiqueta", "tipo_de_etiqueta", "modelo_etiqueta"],
  size: ["tamanho", "size", "tam"],
};

/** O tamanho como a etiqueta de roupa mostra: curto, ou nao cabe. */
const TAMANHO_MAXIMO = 20;

/** Quantas linhas por transacao. Ver a nota em `importar`. */
const TAMANHO_DO_LOTE = 500;

@Injectable()
export class ImportService {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  /**
   * O que o arquivo parece ter, sem gravar nada.
   *
   * A amostra e curta de proposito: quem confere o mapeamento olha tres linhas,
   * nao trezentas, e mandar o arquivo inteiro de volta dobraria o trafego.
   */
  previa(conteudo: string): PreviaDoArquivo {
    const separador = descobrirSeparador(conteudo);
    const linhas = lerCsv(conteudo, { separador });
    const cabecalho = (linhas[0]?.campos ?? []).map(normalizarCabecalho);

    const sugestao: Record<string, string> = {};
    for (const campo of CAMPOS_IMPORTAVEIS) {
      const achado = cabecalho.find((coluna) => APELIDOS[campo].includes(coluna));
      if (achado) sugestao[campo] = achado;
    }

    return {
      separador,
      colunas: cabecalho,
      amostra: linhas.slice(1, 4).map((l) => l.campos),
      linhas: Math.max(0, linhas.length - 1),
      sugestao,
    };
  }

  /**
   * Importa, ou ensaia.
   *
   * Em LOTES, e nao numa transacao unica: 200 mil linhas numa transacao so
   * seguram o banco por minutos e, se cair no fim, perdem tudo. Em lotes, uma
   * queda deixa os lotes anteriores aplicados - e e a idempotencia pelo codigo
   * que torna isso seguro: rodar o arquivo de novo continua de onde parou sem
   * duplicar nada.
   */
  async importar(
    ator: Ator,
    conteudo: string,
    mapa: Readonly<Record<string, string>>,
    ensaio: boolean,
  ): Promise<ResultadoDaImportacao> {
    const separador = descobrirSeparador(conteudo);
    const linhas = lerCsv(conteudo, { separador });
    const erros: ErroDeImportacao[] = [];

    if (linhas.length === 0) {
      return {
        ensaio,
        linhas: 0,
        criados: 0,
        atualizados: 0,
        recusados: 0,
        categoriasCriadas: [],
        erros: [],
      };
    }

    const cabecalho = (linhas[0]?.campos ?? []).map(normalizarCabecalho);
    const indiceDe = (campo: string): number => {
      const coluna = mapa[campo];
      return coluna ? cabecalho.indexOf(normalizarCabecalho(coluna)) : -1;
    };
    const indices = Object.fromEntries(
      CAMPOS_IMPORTAVEIS.map((campo) => [campo, indiceDe(campo)]),
    ) as Record<CampoImportavel, number>;

    // Sem codigo e sem nome nao ha o que importar, e percorrer 200 mil linhas
    // para dizer isso no fim seria cruel.
    for (const obrigatorio of ["sku", "name"] as const) {
      if (indices[obrigatorio] < 0) {
        return {
          ensaio,
          linhas: linhas.length - 1,
          criados: 0,
          atualizados: 0,
          recusados: linhas.length - 1,
          categoriasCriadas: [],
          erros: [
            {
              linha: 1,
              coluna: mapa[obrigatorio] ?? null,
              mensagem: `a coluna de ${obrigatorio === "sku" ? "código" : "nome"} não foi encontrada no arquivo`,
            },
          ],
        };
      }
    }

    const dados = linhas.slice(1);
    let criados = 0;
    let atualizados = 0;

    // Unidades e categorias sao poucas e sao consultadas por TODA linha:
    // resolvidas uma vez, aqui, em vez de uma consulta por linha - que num
    // arquivo de 200 mil linhas seriam 400 mil idas ao banco.
    const { unidades, caminhos, unidadePadrao } = await this.dicionarios(ator);

    // Categorias e tamanhos que o arquivo traz e o cadastro ainda nao tem sao
    // criados ANTES dos lotes, numa transacao so. Recusar a linha obrigava a
    // loja a cadastrar trinta categorias a mao antes de importar o sistema
    // anterior - e e nesse passo que a migracao e abandonada.
    const { categoriasCriadas, tamanhos } = await this.criarReferencias(
      ator,
      dados,
      indices,
      caminhos,
      ensaio,
    );

    // Em que linha cada codigo apareceu. Arquivo de ERP legado repete codigo
    // com frequencia - export com uma linha por deposito, por exemplo -, e a
    // segunda linha do mesmo codigo tentava um INSERT que o indice unico
    // recusa. Como o erro do banco aborta a TRANSACAO, o lote inteiro caia e
    // os lotes seguintes eram abandonados: a importacao respondia 500 e parava
    // no meio, quebrando a promessa de "parcial, com relatorio" que este
    // arquivo faz no cabecalho.
    //
    // A segunda ocorrencia vira erro de linha, e nao atualizacao silenciosa da
    // primeira: o arquivo tem um problema que quem importa precisa ver. Com o
    // relatorio na mao, corrigir e rodar de novo e barato - a importacao e
    // idempotente pelo codigo.
    const linhaDoSku = new Map<string, number>();

    for (let inicio = 0; inicio < dados.length; inicio += TAMANHO_DO_LOTE) {
      const lote = dados.slice(inicio, inicio + TAMANHO_DO_LOTE);
      const resultado = await withTenantTransaction(
        this.db,
        ator.companyId,
        async (tx) => {
          const escopo = new ScopedDb(tx, { companyId: ator.companyId, userId: ator.userId });
          let criadosNoLote = 0;
          let atualizadosNoLote = 0;

          const preparadas = lote
            .map((linha) =>
              this.preparar(
                linha,
                indices,
                unidades,
                caminhos,
                unidadePadrao,
                erros,
                linhaDoSku,
                tamanhos,
              ),
            )
            .filter((p): p is NonNullable<typeof p> => p !== null);

          if (preparadas.length === 0) return { criados: 0, atualizados: 0 };

          // Uma consulta para saber quais codigos ja existem, e nao uma por
          // linha: e a diferenca entre 1 e 500 idas ao banco por lote.
          const existentes = await tx
            .select({ id: products.id, sku: products.sku })
            .from(products)
            .where(
              and(
                eq(products.companyId, ator.companyId),
                inArray(
                  products.sku,
                  preparadas.map((p) => p.sku),
                ),
              ),
            );
          const idPorSku = new Map(existentes.map((e) => [e.sku, e.id]));

          const tamanhoPorProduto: { productId: string; valueId: string }[] = [];
          for (const p of preparadas) {
            const existente = idPorSku.get(p.sku);
            let id = existente ?? null;
            if (existente) {
              if (!ensaio) {
                await escopo.update(
                  products,
                  { ...p.valores, deletedAt: null },
                  eq(products.id, existente),
                );
              }
              atualizadosNoLote += 1;
            } else {
              if (!ensaio) {
                const [novo] = await escopo
                  .insertInto(products, {
                    ...p.valores,
                    sku: p.sku,
                    createdBy: ator.userId,
                  })
                  .returning({ id: products.id });
                id = novo?.id ?? null;
              }
              criadosNoLote += 1;
            }
            if (!ensaio && id && p.tamanho) {
              tamanhoPorProduto.push({ productId: id, valueId: p.tamanho });
            }
          }

          // O tamanho e um atributo do produto (o mesmo que a ficha mostra e a
          // etiqueta de roupa le), e nao uma coluna: troca-se o valor daquele
          // atributo, e os outros atributos do produto ficam como estavam.
          if (tamanhos && tamanhoPorProduto.length > 0) {
            await tx.delete(productAttributes).where(
              and(
                eq(productAttributes.companyId, ator.companyId),
                eq(productAttributes.attributeId, tamanhos.attributeId),
                inArray(
                  productAttributes.productId,
                  tamanhoPorProduto.map((t) => t.productId),
                ),
              ),
            );
            await tx.insert(productAttributes).values(
              tamanhoPorProduto.map((t) => ({
                companyId: ator.companyId,
                productId: t.productId,
                attributeId: tamanhos.attributeId,
                valueId: t.valueId,
                createdBy: ator.userId,
              })),
            );
          }

          return { criados: criadosNoLote, atualizados: atualizadosNoLote };
        },
        ator.userId,
      );

      criados += resultado.criados;
      atualizados += resultado.atualizados;
    }

    if (!ensaio) {
      await withTenantTransaction(
        this.db,
        ator.companyId,
        (tx) =>
          recordAudit(tx, {
            companyId: ator.companyId,
            userId: ator.userId,
            action: "registry.product.import",
            // A importacao nao tem UMA entidade: o registro e do lote inteiro,
            // e o `entityId` fica de fora - inventar um id de produto aqui
            // faria a trilha apontar para uma linha que nao representa o evento.
            entityType: "registry_product",
            after: {
              linhas: dados.length,
              criados,
              atualizados,
              recusados: erros.length,
              categoriasCriadas,
            },
            ...(ator.ipAddress ? { ipAddress: ator.ipAddress } : {}),
          }),
        ator.userId,
      );
    }

    return {
      ensaio,
      linhas: dados.length,
      criados,
      atualizados,
      recusados: erros.length,
      categoriasCriadas,
      // O relatorio e cortado: um arquivo todo errado produziria 200 mil erros,
      // e nenhuma tela - nem pessoa - le isso. As primeiras 200 dizem qual e o
      // problema; o resto e repeticao.
      erros: erros.slice(0, 200),
    };
  }

  /**
   * Cria as categorias e os valores de tamanho que o arquivo usa e o cadastro
   * nao tem. No ensaio nada e gravado: a categoria entra no dicionario com um
   * id de mentira, so para a linha nao ser recusada, e o relatorio diz o que
   * SERIA criado.
   *
   * O caminho "Imagens > Gesso" vira duas categorias, uma dentro da outra; a
   * barra NAO separa nivel ao criar, porque o sistema anterior escreve grupo
   * como "BANHOS/ COLONIAS/ LIQUIDOS", e isso e um nome so.
   */
  private async criarReferencias(
    ator: Ator,
    dados: readonly { numero: number; campos: readonly string[] }[],
    indices: Record<CampoImportavel, number>,
    caminhos: Map<string, string>,
    ensaio: boolean,
  ): Promise<{
    categoriasCriadas: string[];
    tamanhos: { attributeId: string; valores: Map<string, string> } | null;
  }> {
    const valorDe = (linha: { campos: readonly string[] }, campo: CampoImportavel) =>
      indices[campo] >= 0 ? (linha.campos[indices[campo]] ?? "").trim() : "";

    const faltam = new Map<string, string>();
    for (const linha of dados) {
      const caminho = valorDe(linha, "categoryPath");
      // A primeira grafia do arquivo e a que vira nome; as outras so casam.
      const chave = chaveDeCategoria(caminho);
      if (caminho && !caminhos.has(chave) && !faltam.has(chave)) faltam.set(chave, caminho);
    }
    const tamanhosDoArquivo = new Map<string, string>();
    for (const linha of dados) {
      const t = valorDe(linha, "size");
      if (t && t.length <= TAMANHO_MAXIMO && !tamanhosDoArquivo.has(t.toLowerCase())) {
        tamanhosDoArquivo.set(t.toLowerCase(), t);
      }
    }

    const categoriasCriadas = [...faltam.values()];
    if (ensaio) {
      for (const chave of faltam.keys()) caminhos.set(chave, "ensaio");
      return {
        categoriasCriadas,
        tamanhos:
          tamanhosDoArquivo.size > 0
            ? {
                attributeId: "ensaio",
                valores: new Map([...tamanhosDoArquivo.keys()].map((k) => [k, "ensaio"])),
              }
            : null,
      };
    }
    if (faltam.size === 0 && tamanhosDoArquivo.size === 0) {
      return { categoriasCriadas, tamanhos: null };
    }

    return withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const escopo = new ScopedDb(tx, { companyId: ator.companyId, userId: ator.userId });

        for (const caminho of faltam.values()) {
          const niveis = caminho
            .split(">")
            .map((n) => n.trim())
            .filter(Boolean);
          let pai: string | null = null;
          for (let i = 0; i < niveis.length; i += 1) {
            const chave = chaveDeCategoria(niveis.slice(0, i + 1).join(">"));
            let id: string | null = caminhos.get(chave) ?? null;
            if (!id) {
              const [nova]: { id: string }[] = await escopo
                .insertInto(categories, {
                  name: niveis[i]!,
                  parentId: pai,
                  createdBy: ator.userId,
                })
                .returning({ id: categories.id });
              id = nova!.id;
              caminhos.set(chave, id);
            }
            pai = id;
          }
          // O caminho como o arquivo escreveu tambem casa, com ou sem barra.
          caminhos.set(chaveDeCategoria(caminho), pai!);
        }

        if (tamanhosDoArquivo.size === 0) return { categoriasCriadas, tamanhos: null };

        let [atributo] = await tx
          .select({ id: attributes.id })
          .from(attributes)
          .where(
            and(
              eq(attributes.companyId, ator.companyId),
              sql`lower(btrim(${attributes.name})) = 'tamanho'`,
            ),
          );
        if (!atributo) {
          [atributo] = await escopo
            .insertInto(attributes, { name: "Tamanho", createdBy: ator.userId })
            .returning({ id: attributes.id });
        }
        const attributeId = atributo!.id;
        const existentes = await tx
          .select({ id: attributeValues.id, value: attributeValues.value })
          .from(attributeValues)
          .where(
            and(
              eq(attributeValues.companyId, ator.companyId),
              eq(attributeValues.attributeId, attributeId),
            ),
          );
        const valores = new Map(existentes.map((v) => [v.value.trim().toLowerCase(), v.id]));
        for (const [chave, texto] of tamanhosDoArquivo) {
          if (valores.has(chave)) continue;
          const [novo] = await escopo
            .insertInto(attributeValues, { attributeId, value: texto, createdBy: ator.userId })
            .returning({ id: attributeValues.id });
          valores.set(chave, novo!.id);
        }
        return { categoriasCriadas, tamanhos: { attributeId, valores } };
      },
      ator.userId,
    );
  }

  /** Unidades, categorias e o padrao, resolvidos uma vez para o arquivo inteiro. */
  private async dicionarios(ator: Ator): Promise<{
    unidades: Map<string, string>;
    caminhos: Map<string, string>;
    unidadePadrao: string | null;
  }> {
    return withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const escopo = new ScopedDb(tx, { companyId: ator.companyId, userId: ator.userId });
        const listaDeUnidades = (await escopo.selectFrom(units)) as (typeof units.$inferSelect)[];
        const listaDeCategorias = (await escopo.selectFrom(
          categories,
        )) as (typeof categories.$inferSelect)[];

        const porId = new Map(listaDeCategorias.map((c) => [c.id, c]));
        const caminhos = new Map<string, string>();
        for (const c of listaDeCategorias) {
          // O caminho legivel - "Bebidas > Refrigerantes" - e como a categoria
          // aparece no arquivo do sistema antigo. Casar so pelo nome da folha
          // poria o produto na "Importados" errada quando existem duas.
          const nomes: string[] = [];
          let atual: typeof c | undefined = c;
          for (let i = 0; atual && i < 10; i += 1) {
            nomes.unshift(atual.name);
            atual = atual.parentId ? porId.get(atual.parentId) : undefined;
          }
          caminhos.set(chaveDeCategoria(nomes.join(">")), c.id);
          caminhos.set(chaveDeCategoria(c.name), c.id);
        }

        return {
          unidades: new Map(listaDeUnidades.map((u) => [u.code.toUpperCase(), u.id])),
          caminhos,
          unidadePadrao: listaDeUnidades[0]?.id ?? null,
        };
      },
      ator.userId,
    );
  }

  /** Uma linha do arquivo virando valores de coluna, ou `null` se recusada. */
  private preparar(
    linha: { numero: number; campos: readonly string[] },
    indices: Record<CampoImportavel, number>,
    unidades: Map<string, string>,
    caminhos: Map<string, string>,
    unidadePadrao: string | null,
    erros: ErroDeImportacao[],
    linhaDoSku: Map<string, number>,
    tamanhos: { attributeId: string; valores: Map<string, string> } | null,
  ): { sku: string; valores: Record<string, unknown>; tamanho: string | null } | null {
    const campo = (nome: CampoImportavel): string => {
      const i = indices[nome];
      return i >= 0 ? (linha.campos[i] ?? "").trim() : "";
    };
    const recusar = (coluna: string | null, mensagem: string): null => {
      erros.push({ linha: linha.numero, coluna, mensagem });
      return null;
    };

    const sku = campo("sku");
    if (!sku) return recusar("sku", "código vazio");
    if (sku.length > 60) return recusar("sku", "código com mais de 60 caracteres");
    const repetido = linhaDoSku.get(sku);
    if (repetido !== undefined) {
      return recusar("sku", `código repetido no arquivo: já usado na linha ${repetido}`);
    }
    linhaDoSku.set(sku, linha.numero);

    const nome = campo("name");
    if (!nome) return recusar("name", "nome vazio");

    const barcode = campo("barcode");
    if (barcode && !validarGtin(barcode)) {
      return recusar("barcode", `código de barras inválido: ${barcode}`);
    }

    const codigoDaUnidade = campo("unitCode").toUpperCase();
    let unitId = unidadePadrao;
    if (codigoDaUnidade) {
      const achada = unidades.get(codigoDaUnidade);
      // Criar a unidade sozinho seria pior: um erro de digitacao no arquivo
      // viraria uma unidade nova no cadastro, e ninguem repara.
      if (!achada)
        return recusar("unitCode", `unidade "${codigoDaUnidade}" não existe no cadastro`);
      unitId = achada;
    }
    if (!unitId) return recusar("unitCode", "nenhuma unidade cadastrada nesta empresa");

    const caminhoDaCategoria = campo("categoryPath");
    let categoryId: string | null = null;
    if (caminhoDaCategoria) {
      const achada = caminhos.get(chaveDeCategoria(caminhoDaCategoria));
      if (!achada) {
        return recusar("categoryPath", `categoria "${caminhoDaCategoria}" não existe no cadastro`);
      }
      categoryId = achada;
    }

    const custo = this.decimal(campo("costPrice"));
    if (custo === false) return recusar("costPrice", "preço de custo inválido");
    const venda = this.decimal(campo("salePrice"));
    if (venda === false) return recusar("salePrice", "preço de venda inválido");

    const ncm = campo("ncm").replace(/[^0-9]/g, "");
    if (ncm && ncm.length !== 8) return recusar("ncm", "NCM precisa ter 8 dígitos");
    const cest = campo("cest").replace(/[^0-9]/g, "");
    if (cest && cest.length !== 7) return recusar("cest", "CEST precisa ter 7 dígitos");
    const origem = campo("taxOrigin").trim();
    if (origem && !/^[0-8]$/.test(origem)) return recusar("taxOrigin", "origem vai de 0 a 8");

    const nomeNaEtiqueta = campo("labelName").trim();
    if (nomeNaEtiqueta.length > 30) {
      return recusar("labelName", "nome na etiqueta tem no máximo 30 letras");
    }
    const tipoDeEtiqueta = lerTipoDeEtiqueta(campo("labelModel"));
    if (tipoDeEtiqueta === false) {
      return recusar("labelModel", 'tipo de etiqueta: use "produto" (ou "acessório") ou "roupa"');
    }

    // Tamanho vazio nao mexe no que o produto ja tem, como as outras colunas
    // de etiqueta.
    const tamanho = campo("size");
    if (tamanho.length > TAMANHO_MAXIMO) {
      return recusar("size", `tamanho tem no máximo ${TAMANHO_MAXIMO} letras`);
    }
    const valorDoTamanho = tamanho ? (tamanhos?.valores.get(tamanho.toLowerCase()) ?? null) : null;

    const codigoDeBarras = barcode ? normalizarGtin(barcode) : null;
    return {
      sku,
      tamanho: valorDoTamanho,
      valores: {
        name: nome,
        barcode: codigoDeBarras,
        description: campo("description") || null,
        categoryId,
        unitId,
        costPrice: custo,
        // O arquivo trouxe o custo: ele vale, e o preco de compra da ficha
        // sai. Com os dois, o gatilho (registry:0010) recalcularia o custo pela
        // compra antiga e jogaria fora o do arquivo, calado.
        ...(custo !== null ? { purchasePrice: null, costExtraPercent: null } : {}),
        salePrice: venda,
        ncm: ncm || null,
        cest: cest || null,
        taxOrigin: origem || null,
        // So com a coluna no arquivo: reimportar uma planilha sem ela nao pode
        // apagar os nomes abreviados que a loja ja digitou.
        ...(indices.labelName >= 0 ? { labelName: nomeNaEtiqueta || null } : {}),
        // Coluna vazia nao muda o tipo: reimportar um arquivo sem ela nao pode
        // devolver todas as roupas para a etiqueta de produto.
        ...(tipoDeEtiqueta ? { labelModel: tipoDeEtiqueta } : {}),
        searchText: textoDeBusca([nome, sku, codigoDeBarras]),
      },
    };
  }

  /**
   * O decimal como o arquivo do cliente escreve.
   *
   * "1.234,56" e "1234.56" sao o mesmo numero em arquivos diferentes, e recusar
   * o primeiro faria a importacao falhar em toda planilha exportada por um
   * sistema brasileiro. `false` distingue "invalido" de "vazio".
   */
  private decimal(bruto: string): string | null | false {
    const texto = bruto.trim();
    if (!texto) return null;

    // A ULTIMA pontuacao e a decimal: "1.234,56" tem virgula decimal, "1,234.56"
    // tem ponto. Escolher pela primeira erraria um dos dois formatos sempre.
    const ultimaVirgula = texto.lastIndexOf(",");
    const ultimoPonto = texto.lastIndexOf(".");
    let normalizado = texto;
    if (ultimaVirgula > ultimoPonto) {
      normalizado = texto.replace(/\./g, "").replace(",", ".");
    } else if (ultimoPonto > -1) {
      normalizado = texto.replace(/,/g, "");
    }
    normalizado = normalizado.replace(/\s|R\$/gi, "");

    if (!/^\d+(\.\d+)?$/.test(normalizado)) return false;
    // Seis casas e o que a coluna guarda; mais do que isso o banco arredondaria
    // em silencio, e o preco importado sairia diferente do preco do arquivo.
    const [inteira, decimal = ""] = normalizado.split(".");
    return decimal.length > 6 ? `${inteira}.${decimal.slice(0, 6)}` : normalizado;
  }
}

/**
 * O tipo de etiqueta como o arquivo do sistema anterior escreve: "ETIQUETA
 * ROUPAS", "Etiqueta acessório", "roupa". Pelo texto, e nao pelo numero do
 * modelo no sistema antigo (17, 18), que e da instalacao de cada loja e nao
 * significa nada aqui. `null` e coluna vazia; `false`, valor que nao se le.
 */
export function lerTipoDeEtiqueta(bruto: string): "produto" | "roupa" | null | false {
  const texto = bruto
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
  if (!texto) return null;
  if (/roupa|vestuario/.test(texto)) return "roupa";
  if (/produto|acessorio/.test(texto)) return "produto";
  return false;
}

/** A categoria como ela casa: sem acento, sem espaco em volta do separador. */
function chaveDeCategoria(texto: string): string {
  return texto
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .split(/[>/]/)
    .map((p) => p.trim())
    .filter(Boolean)
    .join(">");
}
