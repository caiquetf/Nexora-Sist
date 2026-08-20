/**
 * Leitura de CSV.
 *
 * Escrito aqui em vez de trazer uma biblioteca por uma razao de porte: o que
 * este modulo precisa e uma linha, um separador e aspas - e as bibliotecas boas
 * do ecossistema trazem junto fluxo, transformacao, tipagem dinamica e uma
 * superficie que nao vamos usar. Uma dependencia a mais no artefato do cliente
 * precisa se pagar (briefing 46).
 *
 * O que ele PRECISA acertar, e o que uma implementacao ingenua com `split(",")`
 * erra, sao exatamente os casos que aparecem num arquivo real de ERP legado:
 *
 * - campo entre aspas com o separador dentro ("Refrigerante 2L, sabor cola");
 * - aspas duplicadas dentro do campo ("Cerveja ""Puro Malte""");
 * - quebra de linha DENTRO de um campo entre aspas, que uma leitura linha a
 *   linha parte no meio e transforma numa linha invalida e outra fantasma;
 * - separador `;`, que e o que o Excel brasileiro exporta;
 * - BOM no comeco do arquivo, que faz a PRIMEIRA coluna nunca casar com o
 *   mapeamento - e o defeito rende horas porque a coluna aparece certa na tela.
 */

export interface OpcoesDeLeitura {
  /** Ausente: descoberto pela primeira linha. */
  readonly separador?: string;
}

/** Uma linha do arquivo, com o numero dela para o relatorio de erro. */
export interface LinhaLida {
  readonly numero: number;
  readonly campos: readonly string[];
}

const BOM = "﻿";

/**
 * O separador que o arquivo usa.
 *
 * Conta fora das aspas: um nome com virgula dentro nao pode decidir o formato
 * do arquivo inteiro. `;` ganha em caso de empate porque e o que o Excel em
 * portugues exporta - e e o arquivo que mais chega.
 */
export function descobrirSeparador(texto: string): string {
  const primeira = texto.replace(BOM, "").split(/\r?\n/, 1)[0] ?? "";
  const candidatos = [";", ",", "\t", "|"];
  let melhor = ";";
  let melhorContagem = -1;

  for (const candidato of candidatos) {
    let contagem = 0;
    let dentroDeAspas = false;
    for (let i = 0; i < primeira.length; i += 1) {
      const c = primeira[i];
      if (c === '"') dentroDeAspas = !dentroDeAspas;
      else if (c === candidato && !dentroDeAspas) contagem += 1;
    }
    if (contagem > melhorContagem) {
      melhor = candidato;
      melhorContagem = contagem;
    }
  }
  return melhor;
}

/**
 * Le o arquivo inteiro em linhas de campos.
 *
 * Percorre CARACTERE a caractere, e nao linha a linha: e a unica forma de a
 * quebra de linha dentro de um campo entre aspas continuar sendo parte do
 * campo. Ler por linha primeiro parte o registro no meio e produz duas linhas
 * invalidas - e o relatorio de erro aponta para a linha errada, que e o pior
 * jeito de errar num importador.
 */
export function lerCsv(texto: string, opcoes: OpcoesDeLeitura = {}): LinhaLida[] {
  const conteudo = texto.startsWith(BOM) ? texto.slice(BOM.length) : texto;
  const separador = opcoes.separador ?? descobrirSeparador(conteudo);

  const linhas: LinhaLida[] = [];
  let campos: string[] = [];
  let atual = "";
  let dentroDeAspas = false;
  let numero = 1;
  let temConteudo = false;

  const fecharCampo = (): void => {
    campos.push(atual);
    atual = "";
  };
  const fecharLinha = (): void => {
    fecharCampo();
    // Linha em branco no fim do arquivo e o normal, nao um registro vazio.
    if (temConteudo) linhas.push({ numero, campos });
    campos = [];
    numero += 1;
    temConteudo = false;
  };

  for (let i = 0; i < conteudo.length; i += 1) {
    const c = conteudo[i]!;

    if (dentroDeAspas) {
      if (c === '"') {
        // Aspas duplicadas sao uma aspa literal: `""` dentro do campo.
        if (conteudo[i + 1] === '"') {
          atual += '"';
          i += 1;
        } else {
          dentroDeAspas = false;
        }
      } else {
        atual += c;
        temConteudo = true;
      }
      continue;
    }

    if (c === '"') {
      dentroDeAspas = true;
      temConteudo = true;
    } else if (c === separador) {
      fecharCampo();
    } else if (c === "\n") {
      fecharLinha();
    } else if (c === "\r") {
      // `\r\n` do Windows: o `\n` seguinte fecha a linha.
      if (conteudo[i + 1] !== "\n") fecharLinha();
    } else {
      atual += c;
      if (c.trim().length > 0) temConteudo = true;
    }
  }

  if (temConteudo || campos.length > 0 || atual.length > 0) fecharLinha();
  return linhas;
}

/**
 * O cabecalho, normalizado para casar com o mapeamento.
 *
 * Sem acento, sem espaco e em minusculas: "Preço de Venda", "preco de venda" e
 * "PREÇO DE VENDA" sao a mesma coluna, e obrigar o cliente a renomear o arquivo
 * dele antes de importar e o tipo de exigencia que faz a importacao ser
 * abandonada no meio.
 */
export function normalizarCabecalho(nome: string): string {
  return nome
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}
