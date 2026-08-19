import { satisfiesEngine } from "../modules/registry.js";
import {
  graceEndsAt,
  isPerpetual,
  readOnlyStartsAt,
  type License,
  type PerpetualLicense,
  type SubscriptionLicense,
} from "./license.js";

/**
 * Estado da licenca e o que ele permite (LICENSING.md 4.5, 6.1, 6.2).
 *
 * Uma regra atravessa tudo aqui, e e o compromisso central do produto
 * (LICENSING.md 2): **nenhum estado de licenca impede o cliente de ler,
 * exportar ou migrar os proprios dados.** Nao existe estado que negue leitura, e
 * nenhum estado apaga, corrompe ou torna ilegivel qualquer dado. Se uma mudanca
 * futura precisar de um estado assim, a mudanca esta errada.
 */

export type LicenseState =
  /** Ausente, assinatura invalida ou emitida para outra instalacao. */
  | "no_license"
  /** Valida, mas nao da direito a ESTA versao do kernel. */
  | "incompatible"
  /** Em pleno funcionamento. Perpetua fica aqui para sempre. */
  | "active"
  /** Assinatura vencida, dentro da carencia: tudo funciona, com aviso. */
  | "grace"
  /** Assinatura vencida: operacao diaria segue; configuracao e relatorio avancado, nao. */
  | "restricted"
  /** Assinatura muito vencida: leitura, exportacao e backup. Nada de escrita. */
  | "read_only";

/**
 * O que a licenca permite agora.
 *
 * Capacidades, e nao o estado cru, porque quem decide numa rota nao deveria
 * precisar saber a politica: perguntar `canWrite` e correto em qualquer estado,
 * inclusive num que ainda nao existe.
 */
export interface LicenseCapabilities {
  readonly state: LicenseState;
  /** Escrita de negocio. Leitura NUNCA depende disto. */
  readonly canWrite: boolean;
  /** Alterar configuracao do sistema. */
  readonly canConfigure: boolean;
  /** Relatorios avancados. Os basicos nunca sao bloqueados. */
  readonly advancedReports: boolean;
  /**
   * Direito a instalar atualizacao. So a perpetua sem manutencao perde isto, e
   * perder isto NAO afeta mais nada (LICENSING.md 6.2).
   */
  readonly canUpdate: boolean;
  /** Modulos contratados. Vazio sem licenca valida. */
  readonly licensedModules: ReadonlySet<string>;
  /**
   * Tetos contratados. `null` num campo significa ILIMITADO (Enterprise).
   *
   * Expostos aqui, e nao lidos da licenca por quem precisa deles, porque quem
   * decide "cabe mais um usuario?" nao deveria precisar saber se ha licenca, se
   * ela e perpetua ou se o ambiente e de desenvolvimento - as tres coisas mudam
   * a resposta, e nenhuma delas e assunto de um cadastro de usuario.
   */
  readonly limits: {
    readonly users: number | null;
    readonly companies: number | null;
    readonly branches: number | null;
  };
  /** Quando ha algo a dizer ao administrador. `null` quando nao ha. */
  readonly warning: LicenseWarning | null;
}

export interface LicenseWarning {
  readonly kind:
    | "expiring"
    | "grace"
    | "restricted"
    | "read_only"
    | "no_license"
    | "incompatible"
    | "maintenance_expiring"
    | "maintenance_expired";
  readonly daysRemaining: number | null;
  readonly message: string;
  /**
   * Perpetua: deixa explicito que a operacao NAO sera afetada, para nao induzir
   * renovacao por medo (LICENSING.md 6.3 regra 5).
   */
  readonly operationAffected: boolean;
}

/** Avisos antecipados de vencimento, em dias (LICENSING.md 6.3 regra 5). */
export const WARNING_THRESHOLDS: readonly number[] = [30, 15, 7, 1];

function diasAte(alvo: Date, agora: Date): number {
  return Math.ceil((alvo.getTime() - agora.getTime()) / 86_400_000);
}

const SEM_LICENCA: Omit<LicenseCapabilities, "state" | "warning"> = {
  // Sem licenca valida, escrita de negocio nao e concedida - mas LEITURA,
  // exportacao e backup continuam, e o administrador continua entrando. O que
  // falta e o direito de uso, nao o acesso aos dados.
  canWrite: false,
  canConfigure: false,
  advancedReports: false,
  canUpdate: false,
  licensedModules: new Set<string>(),
  // Zero, e nao `null`: sem licenca nao ha teto CONTRATADO, e `null` aqui
  // significaria ilimitado - o oposto do que a ausencia de contrato quer dizer.
  // Nada e desativado por isso; o que nao acontece e criar mais.
  limits: { users: 0, companies: 0, branches: 0 },
};

/**
 * Resolve o estado a partir da licenca ja VERIFICADA.
 *
 * Recebe a licenca autenticada, nunca o envelope: a verificacao de assinatura
 * acontece antes (`envelope.ts`), e misturar as duas coisas aqui abriria espaco
 * para alguem decidir estado a partir de payload nao verificado.
 */
export function resolveCapabilities(input: {
  readonly license: License | null;
  readonly installationCode: string;
  readonly engineVersion: string;
  readonly now?: Date;
}): LicenseCapabilities {
  const agora = input.now ?? new Date();
  const { license } = input;

  if (!license) {
    return {
      ...SEM_LICENCA,
      state: "no_license",
      warning: {
        kind: "no_license",
        daysRemaining: null,
        message:
          "Nenhuma licenca valida foi encontrada. Os dados continuam legiveis, " +
          "exportaveis e podem ser copiados em backup; a escrita fica suspensa " +
          "ate aplicar uma licenca.",
        operationAffected: true,
      },
    };
  }

  // Licenca de outra instalacao nao vale nesta. Igual a ausencia: recusa o
  // direito de uso, jamais o acesso aos dados.
  if (license.installation_id !== input.installationCode) {
    return {
      ...SEM_LICENCA,
      state: "no_license",
      warning: {
        kind: "no_license",
        daysRemaining: null,
        message:
          `Esta licenca foi emitida para a instalacao ${license.installation_id}, ` +
          `e esta e a ${input.installationCode}. Os dados seguem legiveis e exportaveis.`,
        operationAffected: true,
      },
    };
  }

  if (!satisfiesEngine(input.engineVersion, license.engine)) {
    return {
      ...SEM_LICENCA,
      state: "incompatible",
      warning: {
        kind: "incompatible",
        daysRemaining: null,
        message:
          `Esta licenca da direito ao kernel ${license.engine}, e esta versao e ` +
          `${input.engineVersion}. Os dados seguem legiveis e exportaveis.`,
        operationAffected: true,
      },
    };
  }

  return isPerpetual(license)
    ? perpetualCapabilities(license, agora)
    : subscriptionCapabilities(license, agora);
}

/**
 * Perpetua: o uso NUNCA degrada (LICENSING.md 6.2).
 *
 * Nao ha carencia, nao ha estado restrito, nao ha somente leitura. Manutencao
 * vencida congela ATUALIZACAO e encerra suporte, e nao altera absolutamente nada
 * na operacao diaria. Uma perpetua sem manutencao e um produto plenamente
 * funcional, congelado na versao a que o cliente teve direito.
 *
 * Esta funcao devolve `canWrite: true` e `canConfigure: true` de forma
 * incondicional, e isso e deliberado: e a regra mais facil de quebrar por
 * descuido numa refatoracao futura - alguem "unificando" os dois modelos
 * bloquearia uma perpetua, que e quebra de contrato. Ha teste para exatamente
 * isso.
 */
function perpetualCapabilities(license: PerpetualLicense, agora: Date): LicenseCapabilities {
  const comManutencao = license.maintenance_until >= agora;
  const dias = diasAte(license.maintenance_until, agora);

  let warning: LicenseWarning | null = null;
  if (!comManutencao) {
    warning = {
      kind: "maintenance_expired",
      daysRemaining: null,
      message:
        "A manutencao venceu. A operacao NAO e afetada: o sistema continua " +
        "funcionando integralmente, por tempo indeterminado. O que fica suspenso " +
        "e a instalacao de novas versoes e o suporte. Correcoes de seguranca " +
        "continuam disponiveis.",
      operationAffected: false,
    };
  } else if (WARNING_THRESHOLDS.some((t) => dias <= t)) {
    warning = {
      kind: "maintenance_expiring",
      daysRemaining: dias,
      message:
        `A manutencao vence em ${dias} dia(s). A operacao NAO sera afetada - ` +
        "o sistema continuara funcionando integralmente. Vence apenas o direito " +
        "a novas versoes e ao suporte.",
      operationAffected: false,
    };
  }

  return {
    state: "active",
    canWrite: true,
    canConfigure: true,
    advancedReports: true,
    canUpdate: comManutencao,
    licensedModules: new Set(license.modules),
    limits: license.limits,
    warning,
  };
}

/** Assinatura: degradacao em tres estagios (LICENSING.md 6.1). */
function subscriptionCapabilities(license: SubscriptionLicense, agora: Date): LicenseCapabilities {
  const licensedModules = new Set(license.modules);
  const fimCarencia = graceEndsAt(license);
  const inicioLeitura = readOnlyStartsAt(license);

  if (agora <= license.valid_until) {
    const dias = diasAte(license.valid_until, agora);
    return {
      state: "active",
      canWrite: true,
      canConfigure: true,
      advancedReports: true,
      canUpdate: true,
      licensedModules,
      limits: license.limits,
      warning: WARNING_THRESHOLDS.some((t) => dias <= t)
        ? {
            kind: "expiring",
            daysRemaining: dias,
            message:
              `A licenca vence em ${dias} dia(s). Depois do vencimento ha ` +
              `${license.grace_days} dia(s) de carencia com tudo funcionando; em ` +
              "seguida configuracao e relatorios avancados ficam suspensos, e " +
              "por fim a escrita. Leitura, exportacao e backup nunca param.",
            operationAffected: false,
          }
        : null,
    };
  }

  if (agora <= fimCarencia) {
    return {
      state: "grace",
      canWrite: true,
      canConfigure: true,
      advancedReports: true,
      canUpdate: true,
      licensedModules,
      limits: license.limits,
      warning: {
        kind: "grace",
        daysRemaining: diasAte(fimCarencia, agora),
        message:
          `A licenca venceu e esta em carencia por ${diasAte(fimCarencia, agora)} dia(s). ` +
          "Tudo continua funcionando. Depois disso, configuracao e relatorios " +
          "avancados ficam suspensos.",
        operationAffected: false,
      },
    };
  }

  if (agora <= inicioLeitura) {
    return {
      state: "restricted",
      // Operacao DIARIA segue: faturar, vender e movimentar estoque continuam.
      canWrite: true,
      canConfigure: false,
      advancedReports: false,
      canUpdate: false,
      licensedModules,
      limits: license.limits,
      warning: {
        kind: "restricted",
        daysRemaining: diasAte(inicioLeitura, agora),
        message:
          "A licenca esta vencida. A operacao diaria continua; configuracao e " +
          `relatorios avancados estao suspensos. Em ${diasAte(inicioLeitura, agora)} ` +
          "dia(s) o sistema passa a somente leitura. Exportacao e backup seguem " +
          "disponiveis em qualquer estado.",
        operationAffected: true,
      },
    };
  }

  return {
    state: "read_only",
    canWrite: false,
    canConfigure: false,
    advancedReports: false,
    canUpdate: false,
    licensedModules,
    // Os tetos continuam conhecidos: reativar a licenca restaura tudo, e ate la
    // a tela ainda mostra o que foi contratado.
    limits: license.limits,
    warning: {
      kind: "read_only",
      daysRemaining: null,
      message:
        "A licenca esta vencida ha muito tempo e o sistema esta em somente " +
        "leitura. Nenhum dado foi apagado ou alterado: leitura, exportacao " +
        "completa e backup continuam disponiveis, e reativar a licenca restaura " +
        "tudo imediatamente.",
      operationAffected: true,
    },
  };
}

/**
 * Uma release pode ser instalada com esta licenca?
 *
 * Verificacao puramente local e offline (LICENSING.md 6.2): o cliente pode
 * instalar a versao a que tem direito dez anos depois, sem rede.
 *
 * Correcao de seguranca e EXCECAO e passa sempre. Deixar um cliente exposto a
 * vulnerabilidade conhecida por questao de cobranca e indefensavel, e o custo de
 * reputacao de um incidente supera qualquer receita de renovacao forcada.
 */
export function canInstallRelease(input: {
  readonly capabilities: LicenseCapabilities;
  readonly releasedAt: Date;
  readonly securityCritical: boolean;
  readonly license: License | null;
}): boolean {
  if (input.securityCritical) return true;
  if (!input.license) return false;

  if (isPerpetual(input.license)) {
    // Congelamento de versao: aceita a release publicada ATE o fim da
    // manutencao a que o cliente teve direito.
    return input.releasedAt <= input.license.maintenance_until;
  }

  return input.capabilities.canUpdate;
}
