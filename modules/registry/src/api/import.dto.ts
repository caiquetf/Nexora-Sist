import { z } from "zod";

/**
 * Campos que a importacao sabe preencher.
 *
 * Declarado AQUI, e nao no servico, para que este arquivo continue livre de
 * framework: a interface precisa da lista para montar a tela de mapeamento, e
 * importa-la de um modulo que puxa o NestJS arrastaria o framework de servidor
 * para o bundle do navegador.
 */
export const CAMPOS_IMPORTAVEIS = [
  "sku",
  "name",
  "barcode",
  "description",
  "categoryPath",
  "unitCode",
  "costPrice",
  "salePrice",
  "ncm",
  "cest",
  "taxOrigin",
  "labelName",
  "labelModel",
  "size",
] as const;
export type CampoImportavel = (typeof CAMPOS_IMPORTAVEIS)[number];

/**
 * O arquivo chega como TEXTO no corpo, e nao como upload multipart.
 *
 * Menos peca movel: nenhum armazenamento temporario de arquivo, nenhum
 * `multer`, nada que sobre no disco se a requisicao cair no meio. O limite de
 * tamanho e o do corpo da requisicao, que acompanha o do Nginx.
 */
const conteudo = z
  .string()
  .min(1, "o arquivo está vazio")
  // 20 MB de texto e da ordem de 200 mil linhas de cadastro - o teto do
  // criterio de saida da fase. Acima disso, o caminho e o comando de
  // importacao no servidor, e nao a tela.
  .max(20_000_000, "arquivo grande demais para a tela: use a importação pelo servidor");

/** Chaves opcionais, uma por campo importavel. Ver a nota em `runImportSchema`. */
const mappingSchema = z
  .object(
    Object.fromEntries(
      CAMPOS_IMPORTAVEIS.map((campo) => [campo, z.string().trim().min(1).optional()]),
    ) as Record<CampoImportavel, z.ZodOptional<z.ZodString>>,
  )
  .strict();

export const previewImportSchema = z.object({ content: conteudo });
export type PreviewImportInput = z.infer<typeof previewImportSchema>;

export const runImportSchema = z.object({
  content: conteudo,
  /**
   * Qual coluna do arquivo alimenta cada campo do cadastro.
   *
   * Do campo PARA a coluna, e nao o contrario: o arquivo do cliente tem colunas
   * que nao nos interessam, e mapear na outra direcao obrigaria a listar todas
   * elas para dizer "ignore".
   *
   * PARCIAL, e por isso um objeto de chaves opcionais e nao um `z.record` sobre
   * o enum: `z.record` exige TODAS as chaves, e o arquivo de um cliente
   * praticamente nunca tem as onze colunas - exigi-las recusaria justamente o
   * caso comum, com uma mensagem sobre campos que a pessoa nem tem.
   *
   * `strict` porque chave desconhecida e engano: um campo escrito errado seria
   * silenciosamente ignorado, e a coluna simplesmente nao importaria - sem
   * nenhum aviso, com o arquivo parecendo ter entrado inteiro.
   */
  mapping: mappingSchema,
  /** Percorre o arquivo inteiro e NAO grava. O caminho seguro de conferir. */
  dryRun: z.boolean().default(true),
});
export type RunImportInput = z.infer<typeof runImportSchema>;
