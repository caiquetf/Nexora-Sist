import { ConflictException } from "@nestjs/common";

/**
 * O erro que o PostgreSQL de fato mandou.
 *
 * O Drizzle embrulha a falha numa mensagem sobre a CONSULTA - "Failed query:
 * insert into ..." - e guarda o erro do driver em `cause`. Quem olhasse so a
 * mensagem de cima nunca veria o motivo, e a recusa do gatilho chegaria ao
 * operador como erro interno: um 500 no lugar de "saldo insuficiente".
 */
export function motivoDoBanco(erro: unknown): string {
  const partes: string[] = [];
  let atual: unknown = erro;
  while (atual instanceof Error) {
    partes.push(atual.message);
    atual = atual.cause;
  }
  return partes.join(" | ");
}

export function violouUnicidade(erro: unknown): boolean {
  return /duplicate key|unique constraint/i.test(motivoDoBanco(erro));
}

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
