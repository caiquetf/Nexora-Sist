import { readFile } from "node:fs/promises";
import { Inject, Injectable, Logger } from "@nestjs/common";
import {
  ensureInstallation,
  licenseSchema,
  readInstallation,
  renovacaoAmplia,
  resolveCapabilities,
  storeLicense,
  verifyLicense,
  type Database,
  type EnvelopeRejection,
  type License,
  type LicenseCapabilities,
  type PublicKeyRing,
} from "@nexora/core";
import type { ModuleManifest } from "@nexora/core";
import { DATABASE } from "../persistence/database.module";
import { ENGINE_VERSION_TOKEN, INSTALLED_MODULES_TOKEN } from "../modules/installed";
import { LICENSE_ENV, type LicenseEnv } from "./license.tokens";
import { licenseKeyRing } from "./keys";

/**
 * A licenca em execucao.
 *
 * Resolve o estado no SERVIDOR a cada requisicao, com cache in-process de
 * segundos - nunca embutida em token (ARCHITECTURE.md 6.2). O Celerp coloca os
 * modulos habilitados como claim no JWT, o que cria cache de autorizacao com TTL
 * de ate 24 horas: uma licenca revogada continuaria valendo por um dia inteiro, e
 * uma renovada demoraria o mesmo para valer.
 *
 * O cache existe porque a alternativa e verificar assinatura Ed25519 em toda
 * requisicao, e e curto porque a unica coisa que ele pode atrasar e a troca de
 * licenca - que, alem disso, invalida o cache explicitamente.
 */
@Injectable()
export class LicenseService {
  private readonly logger = new Logger("License");
  private readonly keys: PublicKeyRing;

  private cache: { readonly at: number; readonly capabilities: LicenseCapabilities } | null = null;
  private license: License | null = null;
  private envelope: string | null = null;
  private installationCode = "";

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(LICENSE_ENV) private readonly env: LicenseEnv,
    @Inject(ENGINE_VERSION_TOKEN) private readonly engineVersion: string,
    @Inject(INSTALLED_MODULES_TOKEN) private readonly installed: readonly ModuleManifest[],
  ) {
    this.keys = licenseKeyRing(this.env);
  }

  /** Duracao do cache. Segundos, nao minutos: e o atraso maximo de uma troca de licenca. */
  private static readonly CACHE_MS = 5_000;

  get code(): string {
    return this.installationCode;
  }

  get active(): License | null {
    return this.license;
  }

  /**
   * Prepara o licenciamento para a partida: garante a identidade, adota o
   * arquivo se o banco ainda nao tem licenca, e resolve o estado uma vez.
   *
   * Nada aqui derruba a partida por licenca ausente ou vencida. Uma instalacao
   * sem licenca precisa subir: e por ela que o administrador entra, exporta os
   * dados e aplica a licenca nova. Recusar a partida transformaria uma pendencia
   * comercial em indisponibilidade total, que e exatamente o que o LICENSING.md 2
   * proibe.
   */
  async initialize(): Promise<LicenseCapabilities> {
    const identidade = await ensureInstallation(this.db);
    this.installationCode = identidade.code;

    if (identidade.licenseEnvelope) {
      this.adopt(identidade.licenseEnvelope);
    } else {
      // Sem licenca no banco, o estado em memoria tambem nao pode ter uma. Sem
      // isto, uma licenca removida do banco continuaria valendo no processo ate
      // o proximo restart - e quem a removeu nao teria nenhum sinal disso.
      this.adopt(null);
      await this.adoptFromFile();
    }

    return this.capabilities();
  }

  /**
   * Adota a licenca do arquivo em `LICENSE_FILE_PATH`, quando ha uma.
   *
   * Falha de leitura nunca derruba a partida: arquivo ausente e o caso normal de
   * uma instalacao recem-criada, e arquivo ilegivel vira aviso com o motivo, nao
   * processo que nao sobe.
   */
  private async adoptFromFile(): Promise<void> {
    const caminho = this.env.LICENSE_FILE_PATH;
    if (!caminho) return;

    let conteudo: string;
    try {
      conteudo = (await readFile(caminho, "utf8")).trim();
    } catch (error) {
      const codigo = (error as NodeJS.ErrnoException).code;
      if (codigo !== "ENOENT") {
        this.logger.warn(`Não foi possível ler ${caminho}: ${codigo ?? "erro"}`);
      }
      return;
    }
    if (conteudo.length === 0) return;

    const resultado = this.verify(conteudo);
    if (!resultado.ok) {
      this.logger.warn(`Licença em ${caminho} recusada: ${resultado.reason}`);
      return;
    }

    // A MESMA conferencia que `apply` e `applyFromHeartbeat` fazem. Assinatura
    // valida diz apenas que o fabricante emitiu aquele envelope - nao que ele
    // pertence a ESTA instalacao. Sem isto, uma licenca de outro cliente
    // copiada para o caminho do arquivo seria adotada e GRAVADA no banco: a
    // instalacao ficaria com uma licenca que nao vale para ela, e o canal do
    // arquivo se fecharia carregando o registro errado.
    if (resultado.license.installation_id !== this.installationCode) {
      this.logger.warn(
        `Licença em ${caminho} recusada: foi emitida para a instalação ` +
          `${resultado.license.installation_id}, e esta é a ${this.installationCode}.`,
      );
      return;
    }

    // Registra no banco para que o arquivo deixe de ser necessario daqui em
    // diante: a licenca passa a acompanhar o backup do cliente.
    await storeLicense(this.db, {
      envelope: conteudo,
      licenseId: resultado.license.license_id,
      source: "file",
    });
    this.adopt(conteudo);
    this.logger.log(`Licença ${resultado.license.license_id} adotada de ${caminho}.`);
  }

  private verify(
    envelope: string,
  ): { ok: true; license: License } | { ok: false; reason: EnvelopeRejection; detail?: string } {
    return verifyLicense(envelope, this.keys);
  }

  private adopt(envelope: string | null): void {
    this.cache = null;
    if (envelope === null) {
      this.envelope = null;
      this.license = null;
      return;
    }

    const resultado = this.verify(envelope);
    this.envelope = envelope;
    // Envelope recusado deixa a licenca NULA, e o estado resolvido vira
    // `no_license`. Guardar uma licenca nao verificada aqui seria transformar o
    // conteudo assinado por qualquer um em decisao de autorizacao.
    this.license = resultado.ok ? resultado.license : null;
    this.cache = null;
  }

  /**
   * Aplica uma licenca nova, vinda da API.
   *
   * Recusa antes de gravar: uma licenca invalida gravada substituiria a valida em
   * uso e derrubaria o cliente por um erro de digitacao no suporte.
   */
  async apply(
    envelope: string,
    appliedBy: string,
  ): Promise<
    | { ok: true; capabilities: LicenseCapabilities }
    | { ok: false; reason: EnvelopeRejection; detail?: string }
  > {
    const resultado = this.verify(envelope.trim());
    if (!resultado.ok) return resultado;

    // Licenca de outra instalacao tambem e recusada na aplicacao, e nao apenas
    // ignorada na resolucao: aceitar e depois ignorar deixaria o administrador
    // achando que aplicou.
    if (resultado.license.installation_id !== this.installationCode) {
      return {
        ok: false,
        reason: "payload_invalid",
        detail:
          `Esta licença foi emitida para a instalação ${resultado.license.installation_id}, ` +
          `e esta é a ${this.installationCode}.`,
      };
    }

    await storeLicense(this.db, {
      envelope: envelope.trim(),
      licenseId: resultado.license.license_id,
      source: "api",
      appliedBy,
    });
    this.adopt(envelope.trim());
    return { ok: true, capabilities: this.capabilities() };
  }

  /**
   * O que a licenca permite agora.
   *
   * Sem argumento, usa o relogio e o cache. COM um instante explicito, calcula
   * sempre e nao guarda: um `now` que caisse no cache devolveria o estado de
   * outro momento em silencio - e quem passa um instante especifico esta
   * perguntando exatamente sobre aquele. Tambem nao ENVENENA o cache, senao uma
   * pergunta sobre o futuro passaria a valer para as requisicoes seguintes.
   */
  capabilities(now?: Date): LicenseCapabilities {
    if (now) return this.compute(now);

    const agora = Date.now();
    if (this.cache && agora - this.cache.at < LicenseService.CACHE_MS) {
      return this.cache.capabilities;
    }

    const capabilities = this.compute(new Date());
    this.cache = { at: agora, capabilities };
    return capabilities;
  }

  private compute(now: Date): LicenseCapabilities {
    return usesDevelopmentLicense(this.env.NODE_ENV, this.license)
      ? this.developmentCapabilities()
      : resolveCapabilities({
          license: this.license,
          installationCode: this.installationCode,
          engineVersion: this.engineVersion,
          now,
        });
  }

  /**
   * Licenca permissiva em memoria, FORA de producao.
   *
   * Sem isto, uma instalacao de desenvolvimento recem-criada entraria em "sem
   * licenca" e toda escrita seria negada - inclusive a que constroi as proximas
   * fases. Nao ha chave privada do fabricante numa maquina de desenvolvimento,
   * entao exigir uma licenca assinada ali tornaria o proprio desenvolvimento
   * dependente do processo de emissao.
   *
   * O ramo e inalcancavel em producao, e isso e verificado por teste: a condicao
   * exige `NODE_ENV !== "production"`, e nao a ausencia de um arquivo ou de uma
   * variavel qualquer, justamente para que nao exista configuracao capaz de
   * liga-lo num servidor de cliente.
   */
  private developmentCapabilities(): LicenseCapabilities {
    if (!this.avisouDesenvolvimento) {
      this.logger.warn(
        "Sem licença válida: usando permissões de DESENVOLVIMENTO. " +
          "Nenhuma instalação de produção passa por aqui.",
      );
      this.avisouDesenvolvimento = true;
    }
    return {
      state: "active",
      canWrite: true,
      canConfigure: true,
      advancedReports: true,
      canUpdate: true,
      licensedModules: new Set(this.installed.map((m) => m.id)),
      limits: { users: null, companies: null, branches: null },
      warning: {
        kind: "no_license",
        daysRemaining: null,
        message:
          "Ambiente de desenvolvimento sem licença: todas as capacidades estão " +
          "liberadas. Isto não acontece em produção.",
        operationAffected: false,
      },
    };
  }

  private avisouDesenvolvimento = false;

  /**
   * Aplica uma licenca vinda do servidor de licenciamento.
   *
   * Passa pela MESMA verificacao de qualquer outra, e recusa em silencio quando
   * nao confere: a resposta de um servidor nao e mais confiavel que um arquivo,
   * e um canal remoto que dispensasse a assinatura seria justamente o mais
   * atacavel dos tres.
   *
   * E so AMPLIA: assinatura valida e instalacao certa nao bastam. Sem a
   * conferencia de `renovacaoAmplia`, o servidor - ou quem repetisse uma
   * resposta antiga dele - trocava a perpetua do cliente por uma assinatura
   * vencida e travava a escrita remotamente. Reduzir continua possivel, pela
   * tela, por quem administra a instalacao.
   */
  async applyFromHeartbeat(envelope: string): Promise<boolean> {
    const limpo = envelope.trim();
    const resultado = this.verify(limpo);
    if (!resultado.ok) return false;
    if (resultado.license.installation_id !== this.installationCode) return false;
    if (this.license) {
      const renovacao = renovacaoAmplia(this.license, resultado.license, this.engineVersion);
      if (!renovacao.ok) {
        this.logger.warn(
          `Licença ${resultado.license.license_id} recebida pelo heartbeat e NÃO aplicada: ` +
            `${renovacao.motivo}. A renovação automática só amplia; para aplicá-la, use a tela ` +
            "de licença.",
        );
        return false;
      }
    }

    await storeLicense(this.db, {
      envelope: limpo,
      licenseId: resultado.license.license_id,
      source: "heartbeat",
    });
    this.adopt(limpo);
    return true;
  }

  /** Descarta o cache. Usado ao trocar a licenca e pelo teste. */
  invalidate(): void {
    this.cache = null;
  }

  /**
   * Relê a licenca do banco.
   *
   * Existe para o caso de a licenca ter sido trocada por outro processo - o
   * aplicador de migrations, um segundo contentor da API atras do balanceador, ou
   * o instalador escrevendo direto no banco.
   */
  async reload(): Promise<void> {
    const identidade = await readInstallation(this.db);
    if (!identidade) return;
    this.installationCode = identidade.code;
    if (identidade.licenseEnvelope && identidade.licenseEnvelope !== this.envelope) {
      this.adopt(identidade.licenseEnvelope);
    }
  }

  /**
   * Dados da licenca para a tela do administrador.
   *
   * `licensedModules` sai como ARRAY, e nao como o `Set` interno: `Set` vira
   * `{}` no `JSON.stringify`, entao os modulos contratados nunca chegavam a
   * cliente nenhum - e a tela de licenca mostraria "nenhum modulo" numa
   * instalacao com todos contratados. Ordenado, para que a mesma licenca
   * produza sempre a mesma resposta.
   */
  snapshot(): {
    installationCode: string;
    license: Omit<License, "key_id"> | null;
    capabilities: SerializableCapabilities;
  } {
    const capabilities = serializavel(this.capabilities());
    if (!this.license)
      return { installationCode: this.installationCode, license: null, capabilities };
    // `key_id` fica de fora: e detalhe da infraestrutura de assinatura do
    // fabricante, sem valor para quem opera a instalacao.
    const visivel: Record<string, unknown> = { ...this.license };
    delete visivel.key_id;
    return {
      installationCode: this.installationCode,
      license: visivel as unknown as Omit<License, "key_id">,
      capabilities,
    };
  }
}

/** As capacidades como elas atravessam JSON. Ver `snapshot`. */
export type SerializableCapabilities = Omit<LicenseCapabilities, "licensedModules"> & {
  readonly licensedModules: readonly string[];
};

function serializavel(capabilities: LicenseCapabilities): SerializableCapabilities {
  const { licensedModules, ...resto } = capabilities;
  return { ...resto, licensedModules: [...licensedModules].sort() };
}

/**
 * A instalacao cai nas permissoes de DESENVOLVIMENTO?
 *
 * Funcao separada e exportada de proposito: e a unica condicao do sistema que
 * concede tudo sem licenca assinada, entao precisa ser encontravel por busca,
 * legivel numa linha e testavel sem montar a aplicacao. A condicao e
 * `NODE_ENV !== "production"` - e nao a ausencia de um arquivo, de uma variavel
 * ou de uma chave - justamente para que nao exista configuracao capaz de liga-la
 * no servidor de um cliente.
 */
export function usesDevelopmentLicense(
  nodeEnv: LicenseEnv["NODE_ENV"],
  license: License | null,
): boolean {
  return license === null && nodeEnv !== "production";
}

/** Reexporta o schema para quem precisa validar payload de licenca fora daqui. */
export { licenseSchema };
