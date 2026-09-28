import { satisfiesEngine } from "../modules/registry.js";
import { EDITIONS, isPerpetual, type License } from "./license.js";

/**
 * O que a renovacao AUTOMATICA pode fazer: manter ou ampliar. Nunca reduzir.
 *
 * O heartbeat aceitava qualquer licenca assinada para esta instalacao - mais
 * antiga, menor, de outro modelo de cobranca. Tres caminhos para o mesmo
 * desfecho, e o desfecho e o que o produto promete que nao existe (CLAUDE.md,
 * regra 1; LICENSING.md 2):
 *
 *   - o servidor do fabricante, por erro ou por decisao, trocando a perpetua do
 *     cliente por uma assinatura vencida - uma trava remota de escrita num
 *     cliente que comprou o direito de nao ter uma;
 *   - quem guardou uma resposta antiga do heartbeat e a repete depois: a
 *     assinatura continua valida, e a licenca de dois anos atras volta a valer;
 *   - uma renovacao que tira modulo, baixa teto ou encurta prazo, aplicada em
 *     segundo plano, sem ninguem na instalacao decidir nada.
 *
 * Reduzir continua possivel - o cliente que mudou de plano aplica a licenca
 * nova pela tela, que e um ato humano, registrado, de quem administra a
 * instalacao. O que deixa de existir e reduzir SEM ninguem pedir.
 *
 * `engineVersion` e a versao que esta rodando: uma licenca cuja faixa de
 * versoes nao a cobre deixaria a instalacao `incompatible` na hora.
 */
export function renovacaoAmplia(
  atual: License,
  nova: License,
  engineVersion: string,
): { readonly ok: true } | { readonly ok: false; readonly motivo: string } {
  const recusa = (motivo: string) => ({ ok: false as const, motivo });

  // Repeticao: so vale o que foi emitido DEPOIS do que esta em uso.
  if (nova.issued_at.getTime() <= atual.issued_at.getTime()) {
    return recusa("não é mais recente que a licença em uso");
  }

  if (isPerpetual(atual)) {
    if (!isPerpetual(nova)) return recusa("trocaria a licença perpétua por uma assinatura");
    // `perpetual_since` e a prova do direito comprado; mudar a data e reescrever
    // o que o cliente adquiriu.
    if (nova.perpetual_since.getTime() !== atual.perpetual_since.getTime()) {
      return recusa("altera a data do direito perpétuo");
    }
    if (nova.maintenance_until.getTime() < atual.maintenance_until.getTime()) {
      return recusa("encurta a manutenção");
    }
  } else if (!isPerpetual(nova)) {
    if (nova.valid_until.getTime() < atual.valid_until.getTime()) {
      return recusa("encurta a validade da assinatura");
    }
    if (nova.grace_days < atual.grace_days) return recusa("encurta a carência");
  }
  // Assinatura virando perpetua amplia por definicao: o uso deixa de vencer.

  if (EDITIONS.indexOf(nova.edition) < EDITIONS.indexOf(atual.edition)) {
    return recusa("rebaixa a edição");
  }

  const modulos = new Set(nova.modules);
  const perdidos = atual.modules.filter((m) => !modulos.has(m));
  if (perdidos.length > 0) return recusa(`retira módulos: ${perdidos.join(", ")}`);

  for (const teto of ["users", "companies", "branches"] as const) {
    const antes = atual.limits[teto];
    const depois = nova.limits[teto];
    // `null` e ilimitado: so outro `null` o mantem.
    if (depois !== null && (antes === null || depois < antes)) {
      return recusa(`reduz o teto de ${teto}`);
    }
  }

  for (const [recurso, ligado] of Object.entries(atual.features)) {
    if (ligado && nova.features[recurso] !== true) return recusa(`desliga o recurso ${recurso}`);
  }

  if (!satisfiesEngine(engineVersion, nova.engine)) {
    return recusa(`não cobre a versão ${engineVersion} em execução`);
  }

  return { ok: true };
}
