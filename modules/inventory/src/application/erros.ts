import { ConflictException } from "@nestjs/common";
// No kernel desde que Vendas precisou da terceira copia.
import { motivoDoBanco, violouUnicidade } from "@nexora/core";

export { motivoDoBanco, violouUnicidade };

/**
 * A recusa do gatilho de saldo, traduzida.
 *
 * "Saldo insuficiente" e uma resposta que o operador entende e resolve - da
 * entrada na compra que faltou, ou usa um deposito com politica diferente. Um
 * 500 nao e nem uma coisa nem outra: parece defeito do sistema, e vira chamado.
 */
export function conflitoDeSaldo(erro: unknown): never {
  const motivo = motivoDoBanco(erro);
  if (/saldo insuficiente/i.test(motivo)) {
    const detalhe = /saldo insuficiente: ([^|]+)/i.exec(motivo);
    throw new ConflictException(
      detalhe ? `Saldo insuficiente: ${detalhe[1]!.trim()}` : "Saldo insuficiente neste depósito.",
    );
  }
  throw erro;
}
