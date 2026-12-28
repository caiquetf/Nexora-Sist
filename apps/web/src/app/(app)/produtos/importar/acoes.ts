"use server";

import { revalidatePath } from "next/cache";
import { chamarApi, falha } from "../../../../lib/acoes";
import { TRACE_LOCAL, type EstadoDeFormulario } from "../../../../lib/formulario";
import { CAMPOS_IMPORTAVEIS } from "@nexora/module-registry/contracts";

/**
 * Importacao de produtos.
 *
 * Dois passos, e nao um: primeiro a PREVIA - que le o arquivo e devolve as
 * colunas com um palpite de mapeamento -, depois o ensaio e a gravacao. Mandar
 * arquivo e mapeamento de uma vez obrigaria a pessoa a adivinhar os nomes das
 * colunas do proprio arquivo antes de ver qualquer coisa.
 */

export interface EstadoDaPrevia extends EstadoDeFormulario {
  readonly previa?: PreviaDoArquivo;
  /** Guardado para o passo seguinte, sem exigir subir o arquivo de novo. */
  readonly conteudo?: string;
}

export interface ResultadoDaImportacao {
  readonly ensaio: boolean;
  readonly linhas: number;
  readonly criados: number;
  readonly atualizados: number;
  readonly recusados: number;
  /** Ausente em resposta de versao anterior da API. */
  readonly categoriasCriadas?: readonly string[];
  readonly erros: readonly { linha: number; coluna: string | null; mensagem: string }[];
}

export interface EstadoDaImportacao extends EstadoDeFormulario {
  readonly resultado?: ResultadoDaImportacao;
}

export interface PreviaDoArquivo {
  readonly separador: string;
  readonly colunas: readonly string[];
  readonly amostra: readonly (readonly string[])[];
  readonly linhas: number;
  readonly sugestao: Readonly<Record<string, string>>;
}

function texto(dados: FormData, campo: string): string {
  const valor = dados.get(campo);
  return typeof valor === "string" ? valor : "";
}

export async function lerArquivo(
  _anterior: EstadoDaPrevia,
  dados: FormData,
): Promise<EstadoDaPrevia> {
  // O conteudo NAO e aparado: `trim` levaria junto o BOM do Excel e um espaco
  // legitimo no comeco da primeira coluna. O arquivo viaja como veio; quem
  // decide o que e ruido e o leitor de CSV.
  const conteudo = texto(dados, "content");
  if (conteudo.trim().length === 0) {
    return falha({
      code: "VALIDATION_FAILED",
      message: "Escolha um arquivo CSV.",
      details: [],
      traceId: TRACE_LOCAL,
    });
  }

  const resultado = await chamarApi<PreviaDoArquivo>("/registry/imports/products/preview", {
    method: "POST",
    body: { content: conteudo },
  });
  if (!resultado.ok) return falha(resultado.error);

  return { ok: true, previa: resultado.data, conteudo };
}

export async function importar(
  _anterior: EstadoDaImportacao,
  dados: FormData,
): Promise<EstadoDaImportacao> {
  const conteudo = texto(dados, "content");
  if (!conteudo) {
    return falha({
      code: "VALIDATION_FAILED",
      message: "O arquivo se perdeu. Escolha-o de novo.",
      details: [],
      traceId: TRACE_LOCAL,
    });
  }

  // So os campos que a pessoa realmente mapeou: mandar chave vazia faria a API
  // recusar por "coluna vazia" um campo que ninguem quis usar.
  const mapping: Record<string, string> = {};
  for (const campo of CAMPOS_IMPORTAVEIS) {
    const coluna = texto(dados, `map.${campo}`).trim();
    if (coluna) mapping[campo] = coluna;
  }

  // Gravar exige o botao de gravar. O outro caminho e ensaio - e o ensaio e o
  // padrao tambem aqui, para que um envio acidental nao escreva nada.
  const gravar = texto(dados, "acao") === "gravar";

  const resultado = await chamarApi<ResultadoDaImportacao>("/registry/imports/products", {
    method: "POST",
    body: { content: conteudo, mapping, dryRun: !gravar },
  });
  if (!resultado.ok) return falha(resultado.error);

  if (gravar) revalidatePath("/produtos");
  return {
    ok: true,
    mensagem: gravar
      ? `Importação concluída: ${resultado.data.criados} criados, ${resultado.data.atualizados} atualizados.`
      : `Ensaio: ${resultado.data.criados} seriam criados e ${resultado.data.atualizados} atualizados. Nada foi gravado.`,
    resultado: resultado.data,
  };
}
