/**
 * Regras da Central de Licencas, sem banco e sem HTTP.
 *
 * O que sai daqui e o CONTEUDO da licenca - o que o navegador assina. Conteudo
 * e assinatura separados de proposito: o servidor sabe montar, e nao sabe
 * assinar, porque a chave privada nunca chega a ele (LICENSING.md 8.1).
 */

export type Edicao = "starter" | "professional" | "business" | "enterprise";
export type ModeloDeCobranca = "subscription" | "perpetual";

export interface PlanoParaLicenca {
  readonly edition: Edicao;
  readonly billingModel: ModeloDeCobranca;
  readonly modules: readonly string[];
  readonly maxUsers: number | null;
  readonly maxBranches: number | null;
  readonly maxCompanies: number | null;
  readonly termMonths: number;
  readonly graceDays: number;
}

/** A ultima licenca emitida para a mesma instalacao, se houver. */
export interface LicencaAnterior {
  readonly billingModel: ModeloDeCobranca;
  readonly validUntil: Date | null;
  readonly perpetualSince: Date | null;
  readonly maintenanceUntil: Date | null;
}

export interface PedidoDeLicenca {
  readonly plano: PlanoParaLicenca;
  readonly codigoDaInstalacao: string;
  readonly cliente: { readonly name: string; readonly document: string };
  readonly anterior: LicencaAnterior | null;
  readonly licenseId: string;
  readonly keyId: string;
  readonly agora: Date;
}

/**
 * Faixa de kernel que a licenca aceita: qualquer uma.
 *
 * O emissor de linha de comando usa `>=0.1.0 <1.0.0` por padrao, e isso seria
 * uma armadilha aqui: no dia em que o kernel chegasse a 1.0, TODA licenca
 * emitida pela Central viraria "versao nao coberta" na atualizacao automatica,
 * e clientes em dia cairiam para restrito sem ninguem ter decidido isso. O que
 * limita atualizacao da perpetua e `maintenance_until`, e o que limita uso da
 * assinatura e `valid_until` - a versao do kernel nao e alavanca comercial.
 */
export const FAIXA_DE_KERNEL = "*";

/**
 * Soma meses SEM o rolamento do JavaScript.
 *
 * `setUTCMonth(mes + 1)` em 31 de janeiro devolve 3 de marco: o dia 31 nao
 * existe em fevereiro e o excedente rola, calado (CLAUDE.md, armadilhas). Numa
 * assinatura mensal, isso daria ao cliente dias que ninguem vendeu - e, mes a
 * mes, o vencimento andaria sozinho pelo calendario. Aqui o dia e limitado ao
 * ultimo do mes de destino: 31/01 + 1 mes = 28/02 (ou 29/02).
 */
export function somarMeses(data: Date, meses: number): Date {
  if (!Number.isInteger(meses)) throw new Error(`meses precisa ser inteiro: ${meses}`);
  const ano = data.getUTCFullYear();
  const mes = data.getUTCMonth() + meses;
  const ultimoDia = new Date(Date.UTC(ano, mes + 1, 0)).getUTCDate();
  const dia = Math.min(data.getUTCDate(), ultimoDia);
  return new Date(
    Date.UTC(
      ano,
      mes,
      dia,
      data.getUTCHours(),
      data.getUTCMinutes(),
      data.getUTCSeconds(),
      data.getUTCMilliseconds(),
    ),
  );
}

/** Fim do dia (UTC) - a licenca vale o dia do vencimento inteiro. */
function fimDoDia(data: Date): Date {
  return new Date(
    Date.UTC(data.getUTCFullYear(), data.getUTCMonth(), data.getUTCDate(), 23, 59, 59),
  );
}

function maisTarde(a: Date, b: Date | null): Date {
  return b && b > a ? b : a;
}

/**
 * O conteudo da licenca, pronto para assinar.
 *
 * Renovar SOMA ao que ainda falta, e nunca ao passado: quem paga a mensalidade
 * cinco dias antes de vencer nao perde os cinco dias, e quem deixou vencer ha
 * dois meses nao recebe uma licenca que ja nasce vencida - conta de hoje.
 *
 * Na perpetua, `perpetual_since` e PRESERVADO da licenca anterior: e a prova de
 * quando o direito permanente foi comprado (LICENSING.md 4.2), e reescreve-lo a
 * cada renovacao de manutencao apagaria justamente o que o cliente pagou.
 */
export function montarLicenca(pedido: PedidoDeLicenca): Record<string, unknown> {
  const { plano, anterior, agora } = pedido;

  if (plano.billingModel === "perpetual" && !["business", "enterprise"].includes(plano.edition)) {
    throw new Error(`perpetua so em business ou enterprise (pedido: ${plano.edition})`);
  }
  if (plano.modules.length === 0) throw new Error("o plano nao tem modulo nenhum");

  const comum = {
    license_id: pedido.licenseId,
    installation_id: pedido.codigoDaInstalacao,
    customer: { name: pedido.cliente.name, document: pedido.cliente.document },
    edition: plano.edition,
    modules: [...plano.modules],
    limits: {
      users: plano.maxUsers,
      companies: plano.maxCompanies,
      branches: plano.maxBranches,
    },
    features: {},
    engine: FAIXA_DE_KERNEL,
    issued_at: agora.toISOString(),
    key_id: pedido.keyId,
  };

  if (plano.billingModel === "subscription") {
    const restante = anterior?.billingModel === "subscription" ? anterior.validUntil : null;
    const base = maisTarde(agora, restante);
    return {
      ...comum,
      billing_model: "subscription",
      valid_until: fimDoDia(somarMeses(base, plano.termMonths)).toISOString(),
      grace_days: plano.graceDays,
    };
  }

  const eraPerpetua = anterior?.billingModel === "perpetual";
  const desde = eraPerpetua && anterior.perpetualSince ? anterior.perpetualSince : agora;
  const base = maisTarde(agora, eraPerpetua ? anterior.maintenanceUntil : null);
  return {
    ...comum,
    billing_model: "perpetual",
    perpetual_since: desde.toISOString(),
    maintenance_until: fimDoDia(somarMeses(base, plano.termMonths)).toISOString(),
  };
}

// ---------------------------------------------------------------------------
// Situacoes, calculadas na LEITURA, com a data de agora.
//
// Nao ha coluna de situacao: "vencida" depende do dia em que se olha, e uma
// coluna escrita viraria mentira na meia-noite seguinte (CLAUDE.md, defeito 4).
// ---------------------------------------------------------------------------

export type SituacaoDaCobranca = "paid" | "canceled" | "overdue" | "open";

export function situacaoDaCobranca(
  cobranca: {
    readonly paidOn: string | null;
    readonly canceledAt: Date | null;
    readonly dueDate: string;
  },
  hoje: string,
): SituacaoDaCobranca {
  if (cobranca.canceledAt) return "canceled";
  if (cobranca.paidOn) return "paid";
  // Datas `AAAA-MM-DD` comparam certo como texto - e evitam o fuso: "vencida"
  // e decidido pelo calendario de quem cobra, nao por um instante em UTC.
  return cobranca.dueDate < hoje ? "overdue" : "open";
}

export type SituacaoDaInstalacao =
  "unlicensed" | "perpetual" | "active" | "expiring" | "grace" | "expired";

/** Avisar com antecedencia: cobrar 30 dias antes e o que da tempo de pagar. */
export const DIAS_DE_AVISO = 30;

export function situacaoDaInstalacao(
  ultima: (LicencaAnterior & { readonly graceDays?: number | null }) | null,
  agora: Date,
): SituacaoDaInstalacao {
  if (!ultima) return "unlicensed";
  if (ultima.billingModel === "perpetual") return "perpetual";
  const vence = ultima.validUntil!;
  if (vence >= agora) {
    return vence.getTime() - agora.getTime() <= DIAS_DE_AVISO * 86_400_000 ? "expiring" : "active";
  }
  const carencia = (ultima.graceDays ?? 0) * 86_400_000;
  return agora.getTime() <= vence.getTime() + carencia ? "grace" : "expired";
}
