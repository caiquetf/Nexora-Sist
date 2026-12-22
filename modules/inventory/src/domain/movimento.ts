/**
 * O que e um movimento de estoque.
 *
 * Regra pura: sem banco, sem HTTP, sem framework. O que esta aqui vale igual
 * para a tela, para a importacao e para o modulo de Vendas que ainda nao
 * existe.
 */

/**
 * Os tipos, e o sentido de cada um.
 *
 * O sentido esta no NOME, e a quantidade e sempre positiva. Um unico tipo de
 * ajuste que fosse para os dois lados obrigaria a quantidade a carregar sinal,
 * e quantidade com sinal e a origem classica do movimento que some da soma: um
 * `-5` digitado numa entrada vira saida e nada acusa.
 */
export const TIPOS_DE_MOVIMENTO = [
  "in",
  "out",
  "adjust_in",
  "adjust_out",
  "transfer_in",
  "transfer_out",
  // Quebra e avaria: saida com motivo obrigatorio e custo congelado no dia.
  // Separada do ajuste para que "quanto perdi em quebra" tenha resposta exata.
  "loss",
] as const;

export type TipoDeMovimento = (typeof TIPOS_DE_MOVIMENTO)[number];

const ENTRADAS = new Set<TipoDeMovimento>(["in", "adjust_in", "transfer_in"]);

/** Entrada soma; o resto subtrai. A mesma regra que o gatilho do banco aplica. */
export function ehEntrada(tipo: TipoDeMovimento): boolean {
  return ENTRADAS.has(tipo);
}

/** `+1` ou `-1`, para conferir a soma do lado da aplicacao. */
export function sinalDoMovimento(tipo: TipoDeMovimento): 1 | -1 {
  return ehEntrada(tipo) ? 1 : -1;
}

/**
 * De onde veio o movimento.
 *
 * Guardado no proprio movimento, e nao inferido de outro modulo: o historico
 * precisa responder "por que o saldo mudou" mesmo numa empresa que nunca
 * instalou Vendas, ou que desativou Compras no trimestre passado.
 */
export const ORIGENS_DE_MOVIMENTO = [
  "manual",
  "import",
  "count",
  "sale",
  "purchase",
  "transfer",
  "reversal",
  // A mercadoria que voltou numa troca de balcao (PDV).
  "exchange",
] as const;

export type OrigemDeMovimento = (typeof ORIGENS_DE_MOVIMENTO)[number];

/** O tipo que ESTORNA um movimento: mesmo tamanho, sentido oposto. */
export function tipoDoEstorno(tipo: TipoDeMovimento): TipoDeMovimento {
  switch (tipo) {
    case "in":
      return "out";
    case "out":
      return "in";
    case "adjust_in":
      return "adjust_out";
    case "adjust_out":
      return "adjust_in";
    case "transfer_in":
      return "transfer_out";
    case "transfer_out":
      return "transfer_in";
    // A quebra registrada por engano volta como ajuste de entrada, ligado a
    // ela por `reverses_id`: o relatorio de quebras a mostra como estornada.
    case "loss":
      return "adjust_in";
  }
}
