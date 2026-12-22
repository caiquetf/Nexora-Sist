import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from "@nestjs/common";
import { DATABASE } from "@nexora/api-kit";
import {
  ScopedDb,
  recordAudit,
  verifyLicense,
  withTenantTransaction,
  type Database,
  type EnvelopeRejection,
} from "@nexora/core";
import { and, desc, eq } from "drizzle-orm";
import type { DraftLicenseInput, RecordLicenseInput } from "../api/central.dto.js";
import { montarLicenca, type Edicao, type ModeloDeCobranca } from "../domain/licenca.js";
import { clients, installations, licenses, plans } from "../schema/central.js";
import {
  CadastrosService,
  historico,
  type Ator,
  type InstalacaoDetalhe,
  type Tx,
} from "./cadastros.service.js";
import { CHAVES_DE_LICENCA, type ChavesDeLicenca } from "./ports.js";

export interface RascunhoDeLicenca {
  /** O que o navegador assina, byte a byte. */
  readonly segment: string;
  /** O mesmo conteudo, lido, para a tela mostrar antes de assinar. */
  readonly payload: Record<string, unknown>;
  readonly keyId: string;
  readonly planId: string;
}

export interface LicencaRegistrada {
  readonly envelope: string;
  readonly licenseId: string;
  readonly installation: InstalacaoDetalhe;
}

/** As recusas do verificador, ditas para quem esta emitindo. */
const RECUSAS: Record<EnvelopeRejection, string> = {
  malformed: "O texto da licença está incompleto.",
  payload_not_json: "O texto da licença está corrompido.",
  payload_invalid: "O conteúdo da licença não é válido.",
  unknown_key:
    "Esta licença foi assinada por uma chave que o NEXORA não conhece. Confira se o arquivo " +
    "escolhido é a chave de LICENÇA (chave-privada-NAO-COMPARTILHE.pem), e não a de atualização.",
  bad_signature:
    "A assinatura não confere. O arquivo de chave escolhido não é a chave de licença do NEXORA.",
};

/**
 * Emissao de licenca, em duas idas.
 *
 *   1. `rascunho` monta o conteudo a partir do plano e do historico da maquina,
 *      e devolve o segmento pronto para assinar.
 *   2. O NAVEGADOR assina, com a chave que o operador escolheu no proprio disco.
 *   3. `registrar` recebe o texto assinado, CONFERE a assinatura com as chaves
 *      publicas do sistema e grava no livro.
 *
 * O servidor nunca ve a chave privada - nem de passagem. Por isso a Central
 * pode, mais adiante, morar num servidor na nuvem sem que invadi-lo de acesso
 * a emitir licenca (LICENSING.md 8.1).
 */
@Injectable()
export class LicencasService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(CHAVES_DE_LICENCA) private readonly chaves: ChavesDeLicenca,
    private readonly cadastros: CadastrosService,
  ) {}

  async rascunho(
    ator: Ator,
    installationId: string,
    entrada: DraftLicenseInput,
  ): Promise<RascunhoDeLicenca> {
    const keyId = this.chaveAtual();
    return withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const [maquina] = await tx
          .select({
            code: installations.code,
            planId: installations.planId,
            isActive: installations.isActive,
            clientName: clients.name,
            clientDocument: clients.document,
          })
          .from(installations)
          .innerJoin(
            clients,
            and(
              eq(clients.companyId, installations.companyId),
              eq(clients.id, installations.clientId),
            ),
          )
          .where(eq(installations.id, installationId));
        if (!maquina) throw new NotFoundException("Instalação não encontrada.");
        if (!maquina.isActive) {
          throw new BadRequestException(
            "Esta instalação está desativada. Reative antes de emitir.",
          );
        }

        const planId = entrada.planId ?? maquina.planId;
        if (!planId) {
          throw new BadRequestException("Escolha o plano desta instalação antes de emitir.");
        }
        const [plano] = await tx.select().from(plans).where(eq(plans.id, planId));
        if (!plano) throw new NotFoundException("Plano não encontrado.");

        const [anterior] = await tx
          .select({
            billingModel: licenses.billingModel,
            validUntil: licenses.validUntil,
            perpetualSince: licenses.perpetualSince,
            maintenanceUntil: licenses.maintenanceUntil,
          })
          .from(licenses)
          .where(eq(licenses.installationId, installationId))
          .orderBy(desc(licenses.issuedAt), desc(licenses.createdAt))
          .limit(1);

        const agora = new Date();
        let payload: Record<string, unknown>;
        try {
          payload = montarLicenca({
            plano: {
              edition: plano.edition as Edicao,
              billingModel: plano.billingModel as ModeloDeCobranca,
              modules: plano.modules,
              maxUsers: plano.maxUsers,
              maxBranches: plano.maxBranches,
              maxCompanies: plano.maxCompanies,
              termMonths: plano.termMonths,
              graceDays: plano.graceDays,
            },
            codigoDaInstalacao: maquina.code,
            cliente: { name: maquina.clientName, document: maquina.clientDocument },
            anterior: anterior
              ? {
                  billingModel: anterior.billingModel as ModeloDeCobranca,
                  validUntil: anterior.validUntil,
                  perpetualSince: anterior.perpetualSince,
                  maintenanceUntil: anterior.maintenanceUntil,
                }
              : null,
            licenseId: `LIC-${agora.getUTCFullYear()}-${agora.getTime()}`,
            keyId,
            agora,
          });
        } catch (erro) {
          throw new BadRequestException(erro instanceof Error ? erro.message : String(erro));
        }

        return {
          segment: Buffer.from(JSON.stringify(payload), "utf8").toString("base64url"),
          payload,
          keyId,
          planId,
        };
      },
      ator.userId,
    );
  }

  async registrar(
    ator: Ator,
    installationId: string,
    entrada: RecordLicenseInput,
  ): Promise<LicencaRegistrada> {
    // A conferencia vem ANTES de abrir transacao: e CPU pura, e um texto
    // recusado nao tem por que segurar uma conexao do pool.
    const resultado = verifyLicense(entrada.envelope, this.chaves);
    if (!resultado.ok) {
      throw new UnprocessableEntityException(RECUSAS[resultado.reason]);
    }
    const segmento = entrada.envelope.split(".")[0]!;
    // O payload CRU, e nao o objeto do Zod: o Zod converte datas em `Date` e
    // preenche padroes, e o que se grava e o que o cliente vai ler.
    const payload = JSON.parse(Buffer.from(segmento, "base64url").toString("utf8")) as Record<
      string,
      unknown
    >;

    return withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const [maquina] = await tx
          .select({ code: installations.code })
          .from(installations)
          .where(eq(installations.id, installationId));
        if (!maquina) throw new NotFoundException("Instalação não encontrada.");
        if (resultado.license.installation_id !== maquina.code) {
          throw new BadRequestException(
            `Esta licença é do código ${resultado.license.installation_id}, e esta ficha é do ` +
              `${maquina.code}.`,
          );
        }

        const escopo = new ScopedDb(tx, { companyId: ator.companyId, userId: ator.userId });
        // ON CONFLICT, e nao try/catch: um erro de unicidade aborta a transacao
        // inteira, e a leitura logo abaixo (para responder ao reenvio) morreria
        // com "current transaction is aborted".
        const gravadas = await escopo
          .insertInto(licenses, {
            installationId,
            planId: entrada.planId,
            envelope: entrada.envelope.trim(),
            payload,
            createdBy: ator.userId,
          })
          .onConflictDoNothing()
          .returning({ id: licenses.id });
        const gravou = gravadas.length > 0;

        if (!gravou) {
          // Clique duplo, ou a tela reenviando depois de uma queda de rede: o
          // MESMO texto de novo e a mesma licenca, e a resposta e a mesma.
          // Outro texto com o mesmo numero nao e - recusa.
          const [existente] = await tx
            .select({ envelope: licenses.envelope })
            .from(licenses)
            .where(eq(licenses.licenseId, resultado.license.license_id));
          if (existente?.envelope !== entrada.envelope.trim()) {
            throw new ConflictException("Já existe outra licença com este número.");
          }
        } else {
          if (entrada.planId) {
            // Emitir por um plano o torna o plano da maquina: a proxima
            // renovacao sai dele sem ninguem precisar lembrar.
            await escopo.update(
              installations,
              { planId: entrada.planId, updatedBy: ator.userId },
              eq(installations.id, installationId),
            );
          }
          await recordAudit(tx, {
            companyId: ator.companyId,
            userId: ator.userId,
            action: "central.license.issue",
            entityType: "central_installation",
            entityId: installationId,
            after: {
              licenseId: resultado.license.license_id,
              edition: resultado.license.edition,
              billingModel: resultado.license.billing_model,
              modules: resultado.license.modules,
            },
            ...(ator.ipAddress ? { ipAddress: ator.ipAddress } : {}),
            ...(ator.userAgent ? { userAgent: ator.userAgent } : {}),
          });
        }

        return {
          envelope: entrada.envelope.trim(),
          licenseId: resultado.license.license_id,
          installation: await this.cadastros.umaInstalacao(tx, installationId),
        };
      },
      ator.userId,
    );
  }

  /** O texto de uma licenca ja emitida, para reenviar ao cliente. */
  async texto(ator: Ator, installationId: string, licenseRowId: string): Promise<string> {
    return withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx: Tx) => {
        const [linha] = await tx
          .select({ envelope: licenses.envelope })
          .from(licenses)
          .where(and(eq(licenses.installationId, installationId), eq(licenses.id, licenseRowId)));
        if (!linha) throw new NotFoundException("Licença não encontrada.");
        return linha.envelope;
      },
      ator.userId,
    );
  }

  /**
   * A chave com que se assina AGORA: a mais nova das embarcadas.
   *
   * Os ids seguem `nxr-AAAA-x`, entao a ordem do texto e a ordem do tempo. Na
   * rotacao (LICENSING.md 4.4), a chave nova entra no artefato junto com a
   * antiga, e a Central passa a pedir a nova sem configuracao nenhuma.
   */
  private chaveAtual(): string {
    const ids = [...this.chaves.keys()].sort();
    const atual = ids.at(-1);
    if (!atual) {
      throw new UnprocessableEntityException(
        "Esta instalação não tem chave pública de licença embarcada; não há como conferir.",
      );
    }
    return atual;
  }
}

export { historico };
