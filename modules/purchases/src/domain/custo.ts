/**
 * O custo de AQUISICAO, e o rateio que o produz.
 *
 * O que uma mercadoria custou nao e o preco que o fornecedor cobrou por ela. E
 * esse preco mais o frete, mais o seguro, mais a despesa acessoria - menos o
 * desconto que ele deu no total do pedido. Tudo isso chega no documento como
 * um valor SO, sobre o pedido inteiro, e precisa virar custo POR ITEM: e esse
 * custo, e nao o preco de compra, que entra no estoque e forma a margem.
 *
 * Errar aqui nao produz erro nenhum. Produz um custo medio ligeiramente errado,
 * que vira uma margem ligeiramente errada, que vira uma decisao de preco
 * tomada sobre um numero em que todo mundo confia.
 */

import {
  ESCALA_DO_BANCO,
  dividirDecimais,
  paraInteiro,
  paraTexto,
  somarDecimais,
} from "@nexora/core";

export interface LinhaParaRatear {
  readonly quantity: string;
  /** O valor da linha, com o desconto DELA ja aplicado. */
  readonly total: string;
}

export interface CustoDaLinha {
  /** O que o fornecedor cobrou pela mercadoria desta linha. */
  readonly mercadoria: string;
  /** A parte que coube a esta linha do que foi rateado. Negativa em desconto. */
  readonly rateio: string;
  /**
   * `mercadoria + rateio`. E ESTE o numero que fecha com o documento.
   *
   * A soma dos `custoTotal` de todas as linhas e exatamente igual ao total do
   * documento - garantido pelo metodo do maior resto abaixo, e nao por
   * arredondamento feliz.
   */
  readonly custoTotal: string;
  /**
   * `custoTotal / quantidade`, truncado na sexta casa.
   *
   * DERIVADO, e por isso nao e a verdade: `custoUnitario * quantidade` pode
   * faltar fracao de centavo em relacao a `custoTotal` quando a divisao nao e
   * exata - tres itens dividindo dez reais nao tem resposta exata em nenhuma
   * escala finita. Quem precisa de valor que fecha usa `custoTotal`; o unitario
   * existe porque e ele que o livro de estoque guarda por unidade.
   */
  readonly custoUnitario: string;
}

/**
 * Distribui um montante entre pesos, sem perder nem inventar uma unidade.
 *
 * Metodo do MAIOR RESTO: cada um leva a parte inteira do que lhe cabe, e as
 * unidades que sobram da divisao vao para quem tem o maior resto - o criterio
 * que minimiza o desvio de cada parte em relacao a proporcao exata.
 *
 * A alternativa comum - dividir cada um e jogar toda a diferenca na ultima
 * linha - e mais simples e cria um efeito visivel: a ultima linha de um pedido
 * com muitos itens baratos acumula uma diferenca que nao tem explicacao para
 * quem ler o documento.
 *
 * A soma do resultado e SEMPRE exatamente `montante`. Nao aproximadamente: essa
 * e a razao de a funcao existir, e o teste que a acompanha tenta quebra-la com
 * valores sorteados.
 */
export function ratearProporcional(montante: bigint, pesos: readonly bigint[]): bigint[] {
  if (pesos.length === 0) throw new RangeError("não há linhas para ratear");
  if (pesos.some((p) => p < 0n)) throw new RangeError("peso negativo não rateia");

  const soma = pesos.reduce((a, b) => a + b, 0n);
  if (soma === 0n) throw new RangeError("a soma dos pesos é zero: não há como ratear");
  if (montante === 0n) return pesos.map(() => 0n);

  // Opera no valor absoluto e reaplica o sinal no fim. BigInt trunca em direcao
  // a zero, entao um montante negativo - o desconto do documento - produziria
  // restos negativos, e "maior resto" deixaria de ordenar o que se pensa que
  // ordena.
  const negativo = montante < 0n;
  const abs = negativo ? -montante : montante;

  const partes = pesos.map((peso) => (abs * peso) / soma);
  const restos = pesos.map((peso) => (abs * peso) % soma);

  let residuo = abs - partes.reduce((a, b) => a + b, 0n);
  // Maior resto primeiro; empate pelo indice, para que a mesma entrada produza
  // sempre a mesma saida - um rateio que muda de ordem entre duas execucoes
  // faria dois recebimentos identicos gravarem custos diferentes.
  const ordem = pesos
    .map((_, i) => i)
    .sort((a, b) => (restos[a]! === restos[b]! ? a - b : restos[b]! > restos[a]! ? 1 : -1));

  // `residuo` e sempre menor que o numero de pesos - e o resto de uma divisao
  // por `soma` distribuido entre eles -, entao o `%` nunca da a volta na
  // pratica. Ele fica como cinto de seguranca: se a aritmetica acima mudar e a
  // sobra passar do tamanho da lista, o pior desfecho e uma unidade a mais na
  // primeira linha, e nao um `undefined` somado a um BigInt.
  for (let k = 0; residuo > 0n; k += 1, residuo -= 1n) {
    const alvo = ordem[k % ordem.length] ?? 0;
    partes[alvo] = (partes[alvo] ?? 0n) + 1n;
  }

  return negativo ? partes.map((p) => -p) : partes;
}

/**
 * O custo de aquisicao de cada linha do documento.
 *
 * O que se rateia e o LIQUIDO - frete mais seguro mais despesa acessoria menos
 * o desconto do documento -, e nao cada parcela separada. Ratear quatro vezes
 * produziria quatro residuos para acomodar em vez de um, e a soma das quatro
 * aproximacoes nao fecha com a soma dos quatro valores.
 *
 * A base do rateio e o VALOR da linha, que e o criterio fiscal usual: o item
 * mais caro carrega mais frete. Quando o documento inteiro vale zero - uma
 * remessa de bonificacao, em que o fornecedor cobra so o frete - o valor nao
 * serve de base, e a divisao seria por zero; nesse caso a base passa a ser a
 * QUANTIDADE, que e o unico outro criterio que a linha oferece.
 */
export function custoDeAquisicao(
  linhas: readonly LinhaParaRatear[],
  extras: {
    readonly freight?: string | null;
    readonly insurance?: string | null;
    readonly otherCosts?: string | null;
    readonly discount?: string | null;
  } = {},
): readonly CustoDaLinha[] {
  if (linhas.length === 0) return [];

  const aRatear =
    paraInteiro(extras.freight ?? "0") +
    paraInteiro(extras.insurance ?? "0") +
    paraInteiro(extras.otherCosts ?? "0") -
    paraInteiro(extras.discount ?? "0");

  const valores = linhas.map((l) => paraInteiro(l.total));
  const somaDosValores = valores.reduce((a, b) => a + b, 0n);
  const base =
    somaDosValores > 0n ? valores : linhas.map((l) => paraInteiro(l.quantity));

  const partes = ratearProporcional(aRatear, base);

  return linhas.map((linha, i) => {
    const custoTotal = valores[i]! + partes[i]!;
    if (custoTotal < 0n) {
      // Acontece quando o desconto do documento e maior do que a mercadoria da
      // linha - o que so e possivel se a base do rateio for a quantidade, em
      // que uma linha barata pode receber um desconto grande. Custo negativo
      // entraria no estoque como credito de mercadoria, que nao existe.
      throw new RangeError(
        "O desconto informado deixa o custo de um item negativo. Revise o desconto do documento.",
      );
    }
    const total = paraTexto(custoTotal);
    return {
      mercadoria: paraTexto(valores[i]!),
      rateio: paraTexto(partes[i]!),
      custoTotal: total,
      custoUnitario: dividirDecimais(total, linha.quantity),
    };
  });
}

/**
 * O total do documento de compra.
 *
 * A ordem e a que o fornecedor imprime na nota: soma dos itens, menos o
 * desconto, mais frete, mais seguro, mais despesa acessoria. Diferente de
 * Vendas em um ponto que importa: aqui o frete ENTRA no custo da mercadoria -
 * numa venda ele e custo de terceiro que passa pela empresa, numa compra ele e
 * parte do que a mercadoria custou para chegar.
 */
export function totalDaCompra(
  linhas: readonly LinhaParaRatear[],
  extras: {
    readonly freight?: string | null;
    readonly insurance?: string | null;
    readonly otherCosts?: string | null;
    readonly discount?: string | null;
  } = {},
): {
  readonly itemsTotal: string;
  readonly discount: string;
  readonly freight: string;
  readonly insurance: string;
  readonly otherCosts: string;
  readonly total: string;
} {
  const itemsTotal = linhas.reduce((soma, l) => soma + paraInteiro(l.total), 0n);
  const discount = paraInteiro(extras.discount ?? "0");
  const freight = paraInteiro(extras.freight ?? "0");
  const insurance = paraInteiro(extras.insurance ?? "0");
  const otherCosts = paraInteiro(extras.otherCosts ?? "0");

  if (discount > itemsTotal) {
    throw new RangeError("o desconto é maior que o total dos itens");
  }

  return {
    itemsTotal: paraTexto(itemsTotal),
    discount: paraTexto(discount),
    freight: paraTexto(freight),
    insurance: paraTexto(insurance),
    otherCosts: paraTexto(otherCosts),
    total: paraTexto(itemsTotal - discount + freight + insurance + otherCosts),
  };
}

/** `quantidade * preco - desconto` da linha, sem passar por ponto flutuante. */
export function totalDoItem(item: {
  readonly quantity: string;
  readonly unitPrice: string;
  readonly discount?: string | null;
}): string {
  const bruto =
    (paraInteiro(item.quantity) * paraInteiro(item.unitPrice)) / 10n ** BigInt(ESCALA_DO_BANCO);
  const liquido = bruto - paraInteiro(item.discount ?? "0");
  if (liquido < 0n) {
    // Desconto maior que a linha nao e desconto: e um erro de digitacao que
    // viraria credito do fornecedor sem ninguem ter decidido isso.
    throw new RangeError("o desconto do item é maior que o valor da linha");
  }
  return paraTexto(liquido);
}

export { somarDecimais };
