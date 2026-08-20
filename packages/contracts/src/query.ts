import { z } from "zod";

/**
 * Um booleano vindo da query string.
 *
 * `z.coerce.boolean()` NAO serve aqui: ele aplica `Boolean(valor)`, e
 * `Boolean("false")` e `true` - toda string nao vazia e verdadeira em
 * JavaScript. Na pratica, `?includeInactive=false` ligava o filtro que pedia
 * para desligar, expondo registros inativos a quem pediu explicitamente para
 * nao ve-los.
 *
 * A interface deste produto nunca enviou `false` - ela omite o parametro -, o
 * que escondeu o defeito. Mas a API e produto (briefing 17): um integrador que
 * escreva `false` por clareza receberia o oposto do que pediu, e nao teria como
 * descobrir por que.
 *
 * O conjunto de valores aceitos e fechado. Qualquer outra coisa e RECUSADA em
 * vez de virar `false` em silencio: `?ativo=sim` respondido com "trouxe os
 * inativos tambem" e o tipo de surpresa que so aparece em producao.
 */
const VERDADEIROS = new Set(["true", "1", "yes", "sim", "on"]);
const FALSOS = new Set(["false", "0", "no", "nao", "off", ""]);

export const booleanoDeQuery = z
  .union([z.boolean(), z.string()])
  .optional()
  .transform((valor, ctx) => {
    if (valor === undefined) return undefined;
    if (typeof valor === "boolean") return valor;

    const normalizado = valor.trim().toLowerCase();
    if (VERDADEIROS.has(normalizado)) return true;
    if (FALSOS.has(normalizado)) return false;

    ctx.addIssue({
      code: "custom",
      message: `valor booleano invalido: "${valor}". Use true ou false.`,
    });
    return z.NEVER;
  });

/** O mesmo, com padrao quando o parametro nem aparece. */
export function booleanoDeQueryCom(padrao: boolean) {
  return booleanoDeQuery.transform((valor) => valor ?? padrao);
}
