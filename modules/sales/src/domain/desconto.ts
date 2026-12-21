/**
 * Quanto desconto um documento carrega, e se ele cabe nos limites.
 *
 * "Desconto" aqui e tudo que tira valor do preco SUGERIDO - e nao so o campo
 * chamado desconto. O preco digitado abaixo do sugerido e desconto: era por ele
 * que quem nao podia dar desconto dava, escrevendo R$ 20 num terco de R$ 29,90.
 * O sugerido ja e o preco da tabela do cliente (paroquia, revenda): a tabela e
 * o preco oficial dele, e nao um desconto.
 *
 * Dois limites, e os dois valem:
 *
 *   - o do PRODUTO, por linha: "ate R$ 15 por unidade" ou "ate 10%". O desconto
 *     do documento entra rateado pelo valor de cada linha - sem o rateio, o
 *     teto do produto seria contornado pondo o desconto no total;
 *   - o da PESSOA, sobre o documento inteiro, em percentual do sugerido.
 *
 * Tudo em inteiros na escala do banco (decimal6), e as comparacoes com o rateio
 * sao feitas multiplicando os dois lados, sem dividir: dividir arredonda, e o
 * arredondamento decidiria se um desconto no limite exato passa ou nao.
 */

import { ESCALA_DO_BANCO, paraInteiro, paraTexto } from "@nexora/core";

export type TetoDoProduto =
  | { readonly tipo: "percent"; readonly valor: string }
  | { readonly tipo: "amount"; readonly valor: string };

export interface LinhaParaConferir {
  readonly descricao: string;
  /** O preco sugerido; null quando o produto nao tem preco e o item o trouxe. */
  readonly sugerido: string | null;
  readonly unitPrice: string;
  readonly quantity: string;
  /** Desconto em valor na linha. */
  readonly discount: string;
  readonly teto: TetoDoProduto | null;
}

export interface Conferencia {
  readonly linhas: readonly LinhaParaConferir[];
  /** Desconto em valor no total do documento, dado por quem vende. */
  readonly descontoDoDocumento: string;
  /**
   * Desconto de pagamento (Pix/dinheiro), regra da loja. Conta no limite da
   * pessoa, mas nunca e barrado por ele: a pessoa de limite menor que o
   * desconto da loja continua podendo dar o desconto da loja - so nao da nada
   * por cima.
   */
  readonly descontoDePagamento?: string;
  /** Percentual da pessoa; null e sem limite. */
  readonly limiteDaPessoa: string | null;
}

export type Resultado =
  | { readonly ok: true; readonly descontoTotal: string; readonly sugerido: string }
  | { readonly ok: false; readonly motivo: string };

const UM = 10n ** BigInt(ESCALA_DO_BANCO);
const CEM = 100n * UM;

/** a * b na escala do banco: os dois em escala 6, o produto volta para 6. */
function vezes(a: bigint, b: bigint): bigint {
  return (a * b) / UM;
}

function reais(valor: bigint): string {
  const centavos = Number((valor * 100n) / UM) / 100;
  return centavos.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

function percentual(valor: string): string {
  return `${Number(valor).toLocaleString("pt-BR", { maximumFractionDigits: 4 })}%`;
}

export function conferirDescontos(c: Conferencia): Resultado {
  const linhas = c.linhas.map((l) => {
    const qtd = paraInteiro(l.quantity);
    const preco = paraInteiro(l.unitPrice);
    const sugerido = l.sugerido === null ? preco : paraInteiro(l.sugerido);
    const brutoSugerido = vezes(sugerido, qtd);
    // Preco ACIMA do sugerido nao e credito para dar desconto em outra linha:
    // so conta o que fica abaixo.
    const abaixo = sugerido > preco ? vezes(sugerido - preco, qtd) : 0n;
    const desconto = abaixo + paraInteiro(l.discount);
    const liquido = vezes(preco, qtd) - paraInteiro(l.discount);
    return { l, qtd, sugerido, brutoSugerido, desconto, liquido };
  });

  const descontoDoc = paraInteiro(c.descontoDoDocumento);
  const pagamento = paraInteiro(c.descontoDePagamento ?? "0");
  const somaLiquida = linhas.reduce((s, x) => s + x.liquido, 0n);

  // 1. O teto de cada produto, com o desconto do documento rateado.
  for (const x of linhas) {
    if (!x.l.teto) continue;
    const teto =
      x.l.teto.tipo === "amount"
        ? vezes(paraInteiro(x.l.teto.valor), x.qtd)
        : (x.brutoSugerido * paraInteiro(x.l.teto.valor)) / CEM;
    // desconto + docDesconto * liquido/somaLiquida <= teto, sem dividir:
    const cabe =
      somaLiquida > 0n
        ? x.desconto * somaLiquida + descontoDoc * x.liquido <= teto * somaLiquida
        : x.desconto <= teto;
    if (!cabe) {
      const rotulo =
        x.l.teto.tipo === "amount"
          ? `${reais(paraInteiro(x.l.teto.valor))} por unidade`
          : percentual(x.l.teto.valor);
      return {
        ok: false,
        motivo: `${x.l.descricao}: o desconto passa do limite do produto (${rotulo}).`,
      };
    }
  }

  // 2. O limite da pessoa, sobre o documento.
  const sugeridoTotal = linhas.reduce((s, x) => s + x.brutoSugerido, 0n);
  const manual = linhas.reduce((s, x) => s + x.desconto, 0n) + descontoDoc;
  const total = manual + pagamento;
  if (c.limiteDaPessoa !== null) {
    const permitido = (sugeridoTotal * paraInteiro(c.limiteDaPessoa)) / CEM;
    // O desconto da loja passa sempre; o resto cabe no que sobrar do limite.
    const teto = permitido > pagamento ? permitido : pagamento;
    if (total > teto) {
      return {
        ok: false,
        motivo:
          pagamento > 0n && pagamento >= permitido
            ? `Seu limite de desconto (${percentual(c.limiteDaPessoa)}) já é usado pelo desconto de pagamento: não cabe desconto a mais.`
            : `O desconto (${reais(total)}) passa do seu limite de ${percentual(c.limiteDaPessoa)} (${reais(teto)}). Peça a quem tem limite maior.`,
      };
    }
  }

  return { ok: true, descontoTotal: paraTexto(total), sugerido: paraTexto(sugeridoTotal) };
}

/** Um centavo na escala do banco: o desconto de pagamento nao fraciona centavo. */
const CENTAVO = UM / 100n;

/**
 * O desconto de pagamento de cada linha ("no Pix ou no dinheiro, 10%").
 *
 * POR LINHA, e nao no total, por causa do teto do produto: rateado no total,
 * uma vela com teto de 0% tiraria o desconto do cupom inteiro. Por linha, a
 * vela fica sem e o resto do cupom tem os 10%. E o fisco tambem quer o
 * desconto rateado por item na nota.
 *
 * Arredondado para BAIXO, no centavo: o cliente paga no Pix o valor que a
 * tela mostra, e meio centavo a mais de desconto viraria um total que nenhuma
 * forma de pagamento consegue pagar exato.
 *
 * Calculado sobre o que sobra depois do desconto negociado (da linha e a parte
 * do documento), e limitado ao que o teto ainda deixa.
 */
export function descontoDePagamentoPorLinha(
  linhas: readonly LinhaParaConferir[],
  descontoDoDocumento: string,
  percentualDaLoja: string,
): string[] {
  const taxa = paraInteiro(percentualDaLoja);
  const doc = paraInteiro(descontoDoDocumento);
  const base = linhas.map((l) => {
    const qtd = paraInteiro(l.quantity);
    const preco = paraInteiro(l.unitPrice);
    const sugerido = l.sugerido === null ? preco : paraInteiro(l.sugerido);
    const abaixo = sugerido > preco ? vezes(sugerido - preco, qtd) : 0n;
    return {
      l,
      qtd,
      brutoSugerido: vezes(sugerido, qtd),
      desconto: abaixo + paraInteiro(l.discount),
      liquido: vezes(preco, qtd) - paraInteiro(l.discount),
    };
  });
  const soma = base.reduce((s, x) => s + x.liquido, 0n);

  return base.map((x) => {
    // A parte do desconto do documento que cabe a esta linha, para CIMA: o
    // erro de arredondamento fica contra o desconto de pagamento, nunca contra
    // o teto.
    const parte = soma > 0n ? (doc * x.liquido + soma - 1n) / soma : 0n;
    const sobra = x.liquido - parte;
    if (sobra <= 0n) return paraTexto(0n);
    let valor = (sobra * taxa) / CEM;
    if (x.l.teto) {
      const teto =
        x.l.teto.tipo === "amount"
          ? vezes(paraInteiro(x.l.teto.valor), x.qtd)
          : (x.brutoSugerido * paraInteiro(x.l.teto.valor)) / CEM;
      const cabe = teto - x.desconto - parte;
      if (valor > cabe) valor = cabe > 0n ? cabe : 0n;
    }
    return paraTexto((valor / CENTAVO) * CENTAVO);
  });
}
