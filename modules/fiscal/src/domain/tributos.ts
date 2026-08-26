import { multiplicarDecimais, somarDecimais, toStoredAmount } from "@nexora/core";
import type { OrigemDaMercadoria } from "./situacao.js";
import { icmsJaRetidoAntes, temSubstituicaoTributaria } from "./situacao.js";

/**
 * O calculo dos tributos de um item.
 *
 * Regra de negocio pura: sem NestJS, sem ORM, sem HTTP (MODULE_SYSTEM.md 6).
 *
 * ---
 *
 * A ORDEM DO ARREDONDAMENTO E PARTE DA REGRA, e nao um detalhe de apresentacao.
 *
 * No XML da NF-e a base (`vBC`) e o imposto (`vICMS`) sao campos de DUAS casas,
 * e a SEFAZ reconfere o segundo a partir do primeiro - do valor que a nota
 * DECLAROU, nao do que o emissor tinha internamente. Calcular o imposto sobre a
 * base cheia e so depois arredondar os dois produz, em parte dos casos, um
 * imposto que nao bate com a base declarada por um centavo. A nota e rejeitada,
 * e a mensagem fala de um codigo de validacao, nao de arredondamento.
 *
 * Entao: arredonda a BASE, e so entao aplica a aliquota sobre a base
 * arredondada. Toda funcao daqui segue essa ordem.
 *
 * ---
 *
 * O QUE ESTE ARQUIVO NAO FAZ: decidir a aliquota. Ele recebe a regra pronta e
 * aplica. Qual regra vale para este produto, nesta operacao, para este destino
 * e assunto da tabela de regra tributaria - outra fatia, e outro tipo de erro.
 */

/** As parcelas que formam a base, antes de qualquer aliquota. */
export interface ComposicaoDoItem {
  /** Quantidade x valor unitario, ja calculado. */
  readonly valorProdutos: string;
  /** Desconto INCONDICIONAL: reduz a base. O condicional nao entra aqui. */
  readonly desconto: string;
  readonly frete: string;
  readonly seguro: string;
  readonly outrasDespesas: string;
}

export interface RegraDeTributacao {
  readonly situacaoIcms: string;
  readonly origem: OrigemDaMercadoria;

  readonly aliquotaIcms: string;
  /** Fracao da base que NAO e tributada: `0.3` reduz a base em 30%. */
  readonly reducaoBaseIcms: string;
  readonly aliquotaFcp: string;

  /** Aliquota INTERNA do estado de destino. E ela que forma o ST, nao a daqui. */
  readonly aliquotaIcmsSt: string;
  /** Margem de valor agregado, como fracao: `0.4` e MVA de 40%. */
  readonly mva: string;
  readonly reducaoBaseIcmsSt: string;

  readonly aliquotaIpi: string;
  readonly aliquotaPis: string;
  readonly aliquotaCofins: string;

  /**
   * O IPI entra na base do ICMS?
   *
   * Entra quando a operacao NAO e entre contribuintes para revenda ou
   * industrializacao - venda a consumidor final, por exemplo. Nao e propriedade
   * do produto nem da empresa: e da OPERACAO, e por isso vem decidido de fora.
   */
  readonly ipiNaBaseDoIcms: boolean;
}

export interface TributosDoItem {
  readonly baseIcms: string;
  readonly valorIcms: string;
  readonly baseFcp: string;
  readonly valorFcp: string;

  readonly baseIcmsSt: string;
  readonly valorIcmsSt: string;

  readonly baseIpi: string;
  readonly valorIpi: string;

  readonly basePis: string;
  readonly valorPis: string;
  readonly baseCofins: string;
  readonly valorCofins: string;
}

/**
 * As situacoes em que o ICMS NAO e destacado.
 *
 * Todo CSOSN esta aqui por construcao - no Simples o ICMS vai na guia unica -,
 * e junto os CST de isencao, nao tributacao, suspensao, diferimento e ICMS ja
 * retido antes. Destacar ICMS num deles da ao cliente da nota um credito a que
 * ele nao tem direito, e a glosa cai sobre ele.
 */
function destacaIcms(situacao: string): boolean {
  if (situacao.length === 3) return false; // CSOSN: nunca destaca
  return !["40", "41", "50", "51", "60"].includes(situacao);
}

/** Soma das parcelas que compoem a base, sem nenhuma aliquota. */
function montante(item: ComposicaoDoItem): string {
  return somarDecimais([
    item.valorProdutos,
    item.frete,
    item.seguro,
    item.outrasDespesas,
    `-${item.desconto}`,
  ]);
}

/**
 * `valor * aliquota`, com o valor JA arredondado pela moeda.
 *
 * O arredondamento do resultado vem depois, e nunca antes: e a base declarada
 * que a SEFAZ reconfere.
 */
function aplicar(baseArredondada: string, aliquota: string, moeda: string): string {
  return toStoredAmount(multiplicarDecimais(baseArredondada, aliquota), moeda);
}

function reduzir(valor: string, reducao: string): string {
  return multiplicarDecimais(valor, somarDecimais(["1", `-${reducao}`]));
}

export function calcularTributos(
  item: ComposicaoDoItem,
  regra: RegraDeTributacao,
  moeda = "BRL",
): TributosDoItem {
  const bruto = montante(item);

  // O IPI e o primeiro porque pode entrar na base do ICMS e na do ST. A base
  // dele nao sofre reducao de base de ICMS: sao tributos de competencia
  // diferente, e misturar as reducoes e um erro que passa por plausivel.
  const baseIpi = toStoredAmount(bruto, moeda);
  const valorIpi = aplicar(baseIpi, regra.aliquotaIpi, moeda);

  const comIpi = regra.ipiNaBaseDoIcms ? somarDecimais([bruto, valorIpi]) : bruto;

  // O ICMS proprio e calculado SEMPRE, e destacado so quando cabe.
  //
  // Parece redundante e nao e: no Simples com substituicao tributaria o ICMS
  // proprio nao vai na nota - o ICMS esta na guia unica - mas E ABATIDO do ST,
  // pelo mesmo motivo de sempre (senao a operacao seria tributada duas vezes).
  // Zerar o proprio junto com o destaque inflaria o ST em exatamente o valor do
  // ICMS, e o numero sai plausivel: ninguem percebe olhando a nota.
  const baseCalculada = toStoredAmount(reduzir(comIpi, regra.reducaoBaseIcms), moeda);
  const icmsCalculado = aplicar(baseCalculada, regra.aliquotaIcms, moeda);

  const destaca = destacaIcms(regra.situacaoIcms);
  const baseIcms = destaca ? baseCalculada : "0.00";
  const valorIcms = destaca ? icmsCalculado : "0.00";

  // O FCP acompanha a base do ICMS, e nao a do ST: quando ha ST, o FCP dele e
  // apurado sobre a base do ST, e nao aqui.
  const baseFcp = destaca ? baseIcms : "0.00";
  const valorFcp = destaca ? aplicar(baseFcp, regra.aliquotaFcp, moeda) : "0.00";

  const { baseIcmsSt, valorIcmsSt } = calcularSt({
    aplicaSt:
      temSubstituicaoTributaria(regra.situacaoIcms) && !icmsJaRetidoAntes(regra.situacaoIcms),
    montanteComIpi: somarDecimais([bruto, valorIpi]),
    icmsProprio: icmsCalculado,
    regra,
    moeda,
  });

  // PIS e COFINS nao levam o IPI na base.
  const basePisCofins = toStoredAmount(bruto, moeda);

  return {
    baseIcms,
    valorIcms,
    baseFcp,
    valorFcp,
    baseIcmsSt,
    valorIcmsSt,
    baseIpi,
    valorIpi,
    basePis: basePisCofins,
    valorPis: aplicar(basePisCofins, regra.aliquotaPis, moeda),
    baseCofins: basePisCofins,
    valorCofins: aplicar(basePisCofins, regra.aliquotaCofins, moeda),
  };
}

/**
 * ICMS por substituicao tributaria.
 *
 * A base e o montante mais o IPI, agregado pela MVA; a aliquota e a INTERNA do
 * estado de DESTINO, porque o ST antecipa o imposto que sera devido la. Do
 * resultado se abate o ICMS proprio - senao a mesma operacao seria tributada
 * duas vezes.
 *
 * O piso em zero nao e defensivo: quando a aliquota interna do destino e menor
 * que a daqui e a MVA e baixa, a conta da negativo. ST negativo nao existe -
 * seria o Estado devolvendo imposto na nota -, e um numero negativo passaria
 * pelo XML e apareceria como credito no cliente.
 */
function calcularSt(entrada: {
  aplicaSt: boolean;
  montanteComIpi: string;
  icmsProprio: string;
  regra: RegraDeTributacao;
  moeda: string;
}): { baseIcmsSt: string; valorIcmsSt: string } {
  const { aplicaSt, montanteComIpi, icmsProprio, regra, moeda } = entrada;
  if (!aplicaSt) return { baseIcmsSt: "0.00", valorIcmsSt: "0.00" };

  const agregado = multiplicarDecimais(montanteComIpi, somarDecimais(["1", regra.mva]));
  const baseIcmsSt = toStoredAmount(reduzir(agregado, regra.reducaoBaseIcmsSt), moeda);

  const cheio = aplicar(baseIcmsSt, regra.aliquotaIcmsSt, moeda);
  const liquido = somarDecimais([cheio, `-${icmsProprio}`]);

  return {
    baseIcmsSt,
    valorIcmsSt: liquido.startsWith("-") ? "0.00" : toStoredAmount(liquido, moeda),
  };
}

/**
 * DIFAL: a diferenca de aliquota devida ao estado de DESTINO.
 *
 * Vale na venda interestadual a CONSUMIDOR FINAL NAO CONTRIBUINTE (EC 87/2015).
 * Nao e uma variacao do ICMS normal: e um tributo devido a outro ente, apurado
 * separadamente, e desde 2019 vai 100% para o destino - a partilha com a origem
 * acabou. Guardar o resquicio da partilha aqui seria escrever hoje um bug para
 * daqui a uma refatoracao.
 *
 * Quem decide se ha DIFAL e a operacao, e nao esta funcao: ela recebe a decisao
 * ja tomada. Consumidor final CONTRIBUINTE recolhe por conta propria, e a nota
 * nao destaca nada.
 */
export function calcularDifal(
  entrada: {
    readonly base: string;
    readonly aliquotaInterestadual: string;
    readonly aliquotaInternaDestino: string;
    readonly aliquotaFcpDestino: string;
  },
  moeda = "BRL",
): { readonly valorDifal: string; readonly valorFcpDestino: string } {
  const base = toStoredAmount(entrada.base, moeda);
  const diferenca = somarDecimais([
    entrada.aliquotaInternaDestino,
    `-${entrada.aliquotaInterestadual}`,
  ]);

  // Aliquota interna do destino MENOR que a interestadual da diferenca
  // negativa. Nao existe DIFAL a devolver: e zero.
  const bruto = diferenca.startsWith("-") ? "0.00" : aplicar(base, diferenca, moeda);

  return {
    valorDifal: bruto,
    valorFcpDestino: aplicar(base, entrada.aliquotaFcpDestino, moeda),
  };
}
