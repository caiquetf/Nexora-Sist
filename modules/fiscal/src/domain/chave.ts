import type { ModeloFiscal } from "./documento.js";

/**
 * A CHAVE DE ACESSO: 44 digitos que identificam a nota no pais inteiro.
 *
 * Ela nao e um identificador que o sistema inventa - e uma COMPOSICAO de dados
 * que ja existem, mais um digito verificador. Por isso ela e derivada aqui, e
 * conferida: uma chave montada errada nao e recusada pela SEFAZ com "chave
 * errada", e sim com um codigo numerico sobre o campo que nao bate, e quem le
 * a rejeicao nao tem como ligar uma coisa na outra.
 *
 *   cUF(2) AAMM(4) CNPJ(14) mod(2) serie(3) nNF(9) tpEmis(1) cNF(8) cDV(1)
 *
 * O `cNF` e um codigo NUMERICO ALEATORIO de oito digitos, e nao um contador:
 * ele existe justamente para que a chave nao seja adivinhavel a partir do
 * numero da nota. Gera-lo sequencialmente tornaria a chave de qualquer
 * concorrente previsivel a partir de uma nota sua.
 *
 * A chave NAO carrega o ambiente: producao e homologacao produzem chaves com a
 * mesma forma. Quem sabe em qual ambiente a nota saiu e o documento, e e por
 * isso que o ambiente e coluna dele.
 */

/** Codigo de cada UF no IBGE, que e o `cUF` da chave. */
export const CODIGO_DA_UF: Readonly<Record<string, string>> = Object.freeze({
  RO: "11",
  AC: "12",
  AM: "13",
  RR: "14",
  PA: "15",
  AP: "16",
  TO: "17",
  MA: "21",
  PI: "22",
  CE: "23",
  RN: "24",
  PB: "25",
  PE: "26",
  AL: "27",
  SE: "28",
  BA: "29",
  MG: "31",
  ES: "32",
  RJ: "33",
  SP: "35",
  PR: "41",
  SC: "42",
  RS: "43",
  MS: "50",
  MT: "51",
  GO: "52",
  DF: "53",
});

export interface PartesDaChave {
  readonly uf: string;
  /** Data de emissao: entram apenas ano e mes. */
  readonly emitidaEm: Date;
  /** CNPJ do emitente, so digitos. */
  readonly cnpj: string;
  readonly modelo: ModeloFiscal;
  readonly serie: number;
  readonly numero: number;
  /** Tipo de emissao: 1 normal, e os demais para contingencia. */
  readonly tipoDeEmissao: number;
  /** Codigo numerico de oito digitos. Aleatorio, nunca sequencial. */
  readonly codigoNumerico: string;
}

function digitos(valor: number | string, tamanho: number, campo: string): string {
  const texto = String(valor).replace(/\D/g, "");
  if (texto.length > tamanho) {
    throw new RangeError(`${campo} nao cabe em ${tamanho} digitos: "${valor}"`);
  }
  return texto.padStart(tamanho, "0");
}

/**
 * Digito verificador, modulo 11 com pesos de 2 a 9 da direita para a esquerda.
 *
 * Resto 0 ou 1 da DV zero. Sem esse caso, a conta produziria 10 ou 11 - dois
 * digitos onde so cabe um -, e a chave sairia com 45 caracteres ou truncada.
 */
export function digitoVerificador(quarentaETres: string): string {
  if (!/^[0-9]{43}$/.test(quarentaETres)) {
    throw new RangeError("o digito verificador exige exatamente 43 digitos");
  }
  let soma = 0;
  let peso = 2;
  for (let i = quarentaETres.length - 1; i >= 0; i -= 1) {
    soma += Number(quarentaETres[i]) * peso;
    peso = peso === 9 ? 2 : peso + 1;
  }
  const resto = soma % 11;
  return resto === 0 || resto === 1 ? "0" : String(11 - resto);
}

export function montarChave(partes: PartesDaChave): string {
  const cUf = CODIGO_DA_UF[partes.uf];
  if (!cUf) throw new RangeError(`UF sem codigo do IBGE: "${partes.uf}"`);

  if (Number.isNaN(partes.emitidaEm.getTime())) {
    throw new RangeError("data de emissao invalida ao montar a chave");
  }

  // Ano com dois digitos e mes com dois: `AAMM`. `getMonth` e base zero, e
  // esquecer o +1 produz uma chave valida no formato e errada no conteudo -
  // exatamente o tipo de erro que so aparece na rejeicao da SEFAZ.
  const ano = digitos(partes.emitidaEm.getUTCFullYear() % 100, 2, "ano");
  const mes = digitos(partes.emitidaEm.getUTCMonth() + 1, 2, "mes");

  const cnpj = partes.cnpj.replace(/\D/g, "");
  if (cnpj.length !== 14) throw new RangeError(`CNPJ do emitente invalido: "${partes.cnpj}"`);

  const codigo = partes.codigoNumerico.replace(/\D/g, "");
  if (codigo.length !== 8) {
    throw new RangeError(`o codigo numerico tem 8 digitos, recebido "${partes.codigoNumerico}"`);
  }

  const semDv =
    cUf +
    ano +
    mes +
    cnpj +
    digitos(partes.modelo, 2, "modelo") +
    digitos(partes.serie, 3, "serie") +
    digitos(partes.numero, 9, "numero") +
    digitos(partes.tipoDeEmissao, 1, "tipo de emissao") +
    codigo;

  return semDv + digitoVerificador(semDv);
}

/** A chave tem 44 digitos E o digito verificador bate? */
export function chaveValida(chave: string): boolean {
  if (!/^[0-9]{44}$/.test(chave)) return false;
  return digitoVerificador(chave.slice(0, 43)) === chave[43];
}

/**
 * Le de volta o que a chave carrega.
 *
 * Serve para conferir uma chave digitada ou lida de um XML de terceiro contra
 * o que se espera dela - e e por isso que ela recusa a chave com DV errado em
 * vez de devolver os campos: uma chave que nao fecha nao descreve nota nenhuma.
 */
export function lerChave(chave: string): {
  readonly cUf: string;
  readonly ano: string;
  readonly mes: string;
  readonly cnpj: string;
  readonly modelo: string;
  readonly serie: number;
  readonly numero: number;
  readonly tipoDeEmissao: number;
  readonly codigoNumerico: string;
} {
  if (!chaveValida(chave)) throw new RangeError(`chave de acesso invalida: "${chave}"`);
  return {
    cUf: chave.slice(0, 2),
    ano: chave.slice(2, 4),
    mes: chave.slice(4, 6),
    cnpj: chave.slice(6, 20),
    modelo: chave.slice(20, 22),
    serie: Number(chave.slice(22, 25)),
    numero: Number(chave.slice(25, 34)),
    tipoDeEmissao: Number(chave.slice(34, 35)),
    codigoNumerico: chave.slice(35, 43),
  };
}

/**
 * Um codigo numerico novo, com oito digitos.
 *
 * `crypto.getRandomValues` e nao `Math.random`: o codigo existe para que a
 * chave nao seja adivinhavel, e um gerador previsivel devolve exatamente a
 * propriedade que ele deveria dar. Recebe o gerador por parametro para que o
 * teste possa fixar a sequencia sem trocar a implementacao.
 */
export function novoCodigoNumerico(
  aleatorio: (buffer: Uint32Array) => Uint32Array = (b) => crypto.getRandomValues(b),
): string {
  const [bruto] = aleatorio(new Uint32Array(1));
  return String(bruto! % 100_000_000).padStart(8, "0");
}
