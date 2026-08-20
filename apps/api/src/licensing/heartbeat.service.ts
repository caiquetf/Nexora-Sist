import { Inject, Injectable, Logger, type OnApplicationShutdown } from "@nestjs/common";
import { users, type Database } from "@nexora/core";
import { and, count, eq, isNull } from "drizzle-orm";
import { DATABASE } from "../persistence/database.module";
import { LICENSE_ENV, type LicenseEnv } from "./license.tokens";
import { LicenseService } from "./license.service";

/**
 * Heartbeat de licenciamento (LICENSING.md 5).
 *
 * Tres propriedades, e as tres sao contratuais e nao detalhe de implementacao:
 *
 * 1. OPCIONAL. Sem `LICENSING_SERVER_URL` nada acontece, e uma instalacao 100%
 *    offline e cenario suportado e vendido - especialmente com licenca perpetua,
 *    em que operar offline para sempre e o esperado. Nao ha degradacao por falta
 *    de rede em lugar nenhum deste arquivo.
 *
 * 2. TOLERANTE A FALHA. Erro de rede nunca degrada operacao. Roda em segundo
 *    plano, com tempo limite curto, e NUNCA no caminho de requisicao do usuario -
 *    ninguem espera pelo servidor do fabricante para emitir uma nota.
 *
 * 3. MINIMO E VISIVEL. Envia o que `payload()` monta, e nada mais: identificacao
 *    da instalacao, da licenca, versao, contagem de usuarios ativos e modulos
 *    contratados. Nenhum dado de negocio, nenhum dado pessoal de cliente final,
 *    nenhum conteudo. O metodo e publico de proposito - a tela do administrador
 *    mostra exatamente isto, porque o cliente tem direito de ver o que sai do
 *    ambiente dele.
 */
@Injectable()
export class HeartbeatService implements OnApplicationShutdown {
  private readonly logger = new Logger("Heartbeat");
  private timer: NodeJS.Timeout | null = null;

  /** Curto: um servidor de licenciamento lento nao pode segurar recurso aqui. */
  private static readonly TIMEOUT_MS = 5_000;

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(LICENSE_ENV) private readonly env: LicenseEnv,
    private readonly license: LicenseService,
  ) {}

  get enabled(): boolean {
    return Boolean(this.env.LICENSING_SERVER_URL);
  }

  /**
   * Agenda o envio periodico.
   *
   * `unref()` para que um processo pronto para encerrar nao fique vivo esperando
   * o proximo envio - o heartbeat nunca deve ser a razao de um contentor demorar
   * a parar.
   */
  start(): void {
    if (!this.enabled || this.timer) return;
    const intervalo = this.env.LICENSE_HEARTBEAT_MINUTES * 60_000;
    this.timer = setInterval(() => void this.beat(), intervalo);
    this.timer.unref();
    this.logger.log(`Heartbeat a cada ${this.env.LICENSE_HEARTBEAT_MINUTES} min.`);
  }

  onApplicationShutdown(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /**
   * Um envio. Devolve o que aconteceu, para o teste e para a tela de diagnostico.
   *
   * NUNCA lanca. Um erro aqui viraria uma rejeicao nao tratada num temporizador,
   * e derrubar o processo do cliente porque o servidor do fabricante esta fora do
   * ar seria o oposto do que este servico promete.
   */
  async beat(): Promise<"disabled" | "sent" | "renewed" | "failed"> {
    const url = this.env.LICENSING_SERVER_URL;
    if (!url) return "disabled";

    try {
      const resposta = await fetch(new URL("/heartbeat", url), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(await this.payload()),
        signal: AbortSignal.timeout(HeartbeatService.TIMEOUT_MS),
      });

      if (!resposta.ok) {
        this.logger.debug(`Heartbeat respondeu ${resposta.status}.`);
        return "failed";
      }

      // Renovacao automatica: o servidor pode devolver uma licenca nova. Ela
      // passa pela MESMA verificacao de assinatura de qualquer outra - a
      // resposta de um servidor nao e mais confiavel que um arquivo, e tratar
      // como se fosse dispensaria a assinatura justamente no canal remoto.
      const corpo: unknown = await resposta.json();
      const renovada =
        typeof corpo === "object" && corpo !== null && "license" in corpo
          ? (corpo as { license: unknown }).license
          : null;

      if (typeof renovada === "string" && renovada.trim().length > 0) {
        const aplicada = await this.license.applyFromHeartbeat(renovada);
        if (aplicada) {
          this.logger.log("Licença renovada pelo heartbeat.");
          return "renewed";
        }
        this.logger.warn("O servidor devolveu uma licença que não passou na verificação.");
      }

      return "sent";
    } catch (error) {
      // Rede fora, DNS quebrado, tempo esgotado, resposta ilegivel: nada disso e
      // problema do cliente. `debug` e nao `warn` porque uma instalacao sem
      // rede de saida por politica encheria o log com um alarme falso diario.
      this.logger.debug(
        `Heartbeat não concluiu: ${error instanceof Error ? error.message : error}`,
      );
      return "failed";
    }
  }

  /**
   * Exatamente o que sai do ambiente do cliente.
   *
   * Documentado e visivel em tela (LICENSING.md 5). Nada aqui identifica pessoa,
   * cliente final, documento fiscal ou qualquer dado de negocio - a contagem de
   * usuarios e um NUMERO, nao uma lista.
   */
  async payload(): Promise<{
    installation_id: string;
    license_id: string | null;
    version: string;
    active_users: number;
    modules: string[];
    state: string;
  }> {
    const [linha] = await this.db
      .select({ total: count() })
      .from(users)
      .where(and(eq(users.isActive, true), isNull(users.deletedAt)));

    const capacidades = this.license.capabilities();
    return {
      installation_id: this.license.code,
      license_id: this.license.active?.license_id ?? null,
      version: process.env.npm_package_version ?? "0.0.0",
      active_users: linha?.total ?? 0,
      modules: [...capacidades.licensedModules].sort(),
      state: capacidades.state,
    };
  }
}
