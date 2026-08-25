/**
 * A condicao de pagamento, e as parcelas que ela produz.
 *
 * Escrita nesta fase por uma divida deixada na anterior: a emissao automatica
 * de titulo de Vendas venceu na propria data de emissao, com o comentario "a
 * condicao de pagamento e da Fase 9, e inventar trinta dias aqui seria pior do
 * que o obvio". E aqui.
 *
 * A notacao e a que o comprador ja usa ao telefone com o fornecedor: `"30"` e
 * trinta dias, `"30/60/90"` sao tres parcelas, `"0"` e a vista. Nao existe
 * cadastro de condicao: uma tabela de condicoes seria mais uma tela para
 * manter, e o formato acima cabe num campo de texto que qualquer comprador le.
 */

import { paraInteiro, paraTexto } from "@nexora/core";
import { ratearProporcional } from "./custo.js";

/** Dez anos. Prazo maior do que isso e quase sempre um digito a mais. */
const DIAS_MAXIMO = 3650;
const PARCELAS_MAXIMO = 60;

export interface Parcela {
  /** 1, 2, 3... Para "Parcela 2/3" na descricao do titulo. */
  readonly numero: number;
  readonly dias: number;
  /** `YYYY-MM-DD`. */
  readonly vencimento: string;
  readonly valor: string;
}

/**
 * `"30/60/90"` para `[30, 60, 90]`.
 *
 * Vazio, nulo ou so espaco significam A VISTA - `[0]`, uma parcela na data de
 * emissao. A ausencia de condicao nao e erro: a maior parte das compras
 * pequenas e paga na hora, e obrigar o comprador a digitar "0" seria atrito sem
 * ganho.
 *
 * Cada pedaco e validado com `Number.isInteger`, e nao com comparacao: o
 * `Number` de um texto invalido e `NaN`, e `NaN` atravessa toda comparacao sem
 * reclamar - `NaN <= 3650` e falso, mas `NaN < 0` tambem e, entao uma
 * conferencia por comparacao deixaria `"30/trinta"` passar como um prazo que
 * depois viraria `Invalid Date` (CLAUDE.md, armadilhas de JavaScript).
 */
export function parcelasDaCondicao(condicao: string | null | undefined): readonly number[] {
  const texto = (condicao ?? "").trim();
  if (texto.length === 0) return [0];

  const pedacos = texto.split("/").map((p) => p.trim());
  if (pedacos.length > PARCELAS_MAXIMO) {
    throw new RangeError(`a condição de pagamento aceita no máximo ${PARCELAS_MAXIMO} parcelas`);
  }

  const dias = pedacos.map((pedaco) => {
    // `Number("")` e `0`, e `Number(" 30 ")` e `30`: a expressao regular vem
    // antes justamente porque `Number` e permissivo demais para validar entrada.
    if (!/^\d+$/.test(pedaco)) {
      throw new RangeError(
        `condição de pagamento inválida: "${condicao}". Use dias separados por barra, como "30/60/90".`,
      );
    }
    const valor = Number(pedaco);
    if (!Number.isInteger(valor) || valor < 0 || valor > DIAS_MAXIMO) {
      throw new RangeError(`prazo inválido na condição de pagamento: "${pedaco}"`);
    }
    return valor;
  });

  // Nao decrescente: `"90/60/30"` e quase sempre a mesma condicao digitada ao
  // contrario, e aceita-la geraria a primeira parcela vencendo por ultimo - o
  // tipo de coisa que so aparece quando o boleto chega errado.
  for (let i = 1; i < dias.length; i += 1) {
    if (dias[i]! < dias[i - 1]!) {
      throw new RangeError(
        `os prazos precisam estar em ordem crescente: "${condicao}" tem ${dias[i - 1]} antes de ${dias[i]}.`,
      );
    }
  }

  return dias;
}

/**
 * As parcelas de um valor, na condicao dada.
 *
 * O valor e dividido pelo MESMO rateio do custo de aquisicao - pesos iguais -,
 * e nao por uma segunda implementacao de resto: a soma das parcelas e
 * exatamente o total, e com pesos iguais o empate de restos e desfeito pelo
 * indice, o que poe a sobra na PRIMEIRA parcela. E a pratica brasileira: a
 * entrada absorve a diferenca, e as seguintes ficam redondas.
 */
export function gerarParcelas(
  total: string,
  condicao: string | null | undefined,
  emissao: string,
): readonly Parcela[] {
  const dias = parcelasDaCondicao(condicao);
  const partes = ratearProporcional(
    paraInteiro(total),
    dias.map(() => 1n),
  );

  return dias.map((prazo, i) => ({
    numero: i + 1,
    dias: prazo,
    vencimento: somarDias(emissao, prazo),
    valor: paraTexto(partes[i]!),
  }));
}

/**
 * `YYYY-MM-DD` mais N dias, em UTC.
 *
 * UTC de proposito: `new Date("2026-03-01")` e meia-noite UTC, e somar dias com
 * `setDate` no fuso local faz a data recuar um dia em qualquer fuso a oeste de
 * Greenwich - o Brasil inteiro. Um vencimento que anda um dia para tras nao
 * parece defeito: parece o fornecedor ter mandado o boleto errado.
 *
 * A validade da data e conferida por IDA E VOLTA, e nao por `Invalid Date`.
 * Esta e a armadilha que o teste desta funcao encontrou: `new Date("2026-02-30")`
 * NAO produz `Invalid Date` - o JavaScript rola o dia excedente e devolve 2 de
 * marco, calado. Um 30 de fevereiro digitado viraria um vencimento dois dias
 * adiante sem que nada acusasse. So o formato que volta identico ao que entrou
 * prova que a data existe.
 */
export function somarDias(data: string, dias: number): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(data)) {
    throw new RangeError(`data inválida: "${data}". Use o formato YYYY-MM-DD.`);
  }
  const base = new Date(`${data}T00:00:00.000Z`);
  if (Number.isNaN(base.getTime()) || base.toISOString().slice(0, 10) !== data) {
    throw new RangeError(`data inexistente: "${data}"`);
  }
  if (!Number.isInteger(dias)) throw new RangeError(`prazo inválido: ${dias}`);

  base.setUTCDate(base.getUTCDate() + dias);
  return base.toISOString().slice(0, 10);
}
