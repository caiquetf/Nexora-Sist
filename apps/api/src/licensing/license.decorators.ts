import { SetMetadata } from "@nestjs/common";

/**
 * Classificacao de rota diante do ESTADO da licenca (LICENSING.md 6).
 *
 * O gate falha FECHADO: por padrao, todo metodo que muda estado (POST, PUT,
 * PATCH, DELETE) exige direito de escrita. Isentar e uma decisao explicita, com
 * decorator - assim uma rota nova nasce protegida, e esquecer o decorator erra
 * para o lado seguro.
 *
 * Leitura NUNCA e verificada. Nao ha estado de licenca que negue GET, e isso e o
 * compromisso central do produto: nenhum estado impede o cliente de ler,
 * exportar ou migrar os proprios dados.
 */

export const LICENSE_EXEMPT = "nexora:license:exempt";
export const LICENSE_CAPABILITY = "nexora:license:capability";

/**
 * A rota funciona em QUALQUER estado de licenca, inclusive sem licenca.
 *
 * Reservado ao que o LICENSING.md 6.3 garante sempre: entrar no sistema,
 * exportar, fazer e restaurar backup, aplicar licenca, e a propria instalacao
 * inicial - que por definicao acontece antes de existir licenca.
 *
 * O motivo e obrigatorio e vai para o codigo, nao para um comentario: cada
 * isencao afrouxa o gate, e quem revisar precisa ver por que ela existe.
 */
export const LicenseExempt = (reason: string) => SetMetadata(LICENSE_EXEMPT, reason);

/**
 * Exige uma capacidade especifica alem da escrita.
 *
 *   canConfigure      alterar configuracao do sistema; suspensa em RESTRITO
 *   advancedReports   relatorio avancado; suspenso em RESTRITO. Os basicos nao.
 */
export type RequiredCapability = "canConfigure" | "advancedReports";

export const RequiresLicense = (capability: RequiredCapability) =>
  SetMetadata(LICENSE_CAPABILITY, capability);
