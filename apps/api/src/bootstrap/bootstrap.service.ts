import { ConflictException, Inject, Injectable, Logger } from "@nestjs/common";
import {
  branches,
  companies,
  hashPassword,
  recordAudit,
  userCompanyAccess,
  users,
  type Database,
} from "@nexora/core";
import { sql } from "drizzle-orm";
import { uuidv7 } from "uuidv7";
import { LicenseService } from "../licensing/license.service";
import { ModulesService } from "../modules/modules.service";
import { DATABASE } from "../persistence/database.module";
import type { BootstrapInput } from "./bootstrap.dto";

export interface BootstrapResult {
  readonly companyId: string;
  readonly branchId: string;
  readonly userId: string;
}

/**
 * Trava que serializa a instalacao inicial.
 *
 * Constante arbitraria e estavel; identifica ESTA trava entre todas do banco.
 */
const BOOTSTRAP_LOCK_KEY = 8_147_233_902;

@Injectable()
export class BootstrapService {
  private readonly logger = new Logger(BootstrapService.name);

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly modules: ModulesService,
    private readonly license: LicenseService,
  ) {}

  /** Ja existe alguem? E o que decide se a rota de instalacao ainda responde. */
  async isPending(): Promise<boolean> {
    const { rows } = await this.db.execute<{ vazio: boolean }>(
      sql`SELECT NOT EXISTS (SELECT 1 FROM users) AS vazio`,
    );
    return rows[0]?.vazio ?? false;
  }

  /**
   * Cria empresa, filial e o primeiro owner, numa transacao so.
   *
   * A trava de transacao serializa duas requisicoes simultaneas: sem ela, as
   * duas veriam a tabela vazia e criariam duas empresas, e a instalacao
   * nasceria com dois donos que nao sabem um do outro. A perdedora encontra a
   * tabela ja povoada e recebe 409.
   */
  async run(
    input: BootstrapInput,
    meta: { ipAddress?: string | undefined },
  ): Promise<BootstrapResult> {
    const passwordHash = await hashPassword(input.owner.password);

    const resultado = await this.db.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(${BOOTSTRAP_LOCK_KEY})`);

      const { rows } = await tx.execute<{ existe: boolean }>(
        sql`SELECT EXISTS (SELECT 1 FROM users) AS existe`,
      );
      if (rows[0]?.existe) {
        throw new ConflictException("Esta instalação já foi configurada.");
      }

      const [company] = await tx
        .insert(companies)
        .values({
          legalName: input.company.legalName,
          tradeName: input.company.tradeName ?? null,
          document: input.company.document,
          baseCurrency: input.company.baseCurrency,
        })
        .returning();

      // A empresa acabou de nascer, entao o escopo so passa a existir agora.
      // As tabelas seguintes tem Row Level Security e a policy exige
      // `app.company_id`; sem publicar aqui, a insercao da filial seria negada
      // pela propria protecao que queremos - este e o unico ponto do sistema em
      // que o escopo e descoberto no meio da transacao.
      await tx.execute(sql`SELECT set_config('app.company_id', ${company!.id}, true)`);
      await tx.execute(sql`SELECT set_config('app.user_id', '', true)`);

      const [branch] = await tx
        .insert(branches)
        .values({
          companyId: company!.id,
          code: "001",
          name: input.branchName,
          isHeadquarters: true,
        })
        .returning();

      const [user] = await tx
        .insert(users)
        .values({
          email: input.owner.email.trim().toLowerCase(),
          name: input.owner.name,
          passwordHash,
          sessionNonce: uuidv7(),
        })
        .returning();

      await tx.insert(userCompanyAccess).values({
        userId: user!.id,
        companyId: company!.id,
        // Owner, e nao admin: quem instala precisa poder editar a matriz de
        // permissoes e cuidar do ciclo de vida da empresa, que sao owner-only.
        role: "owner",
      });

      await recordAudit(tx, {
        companyId: company!.id,
        userId: user!.id,
        action: "core.installation.bootstrap",
        entityType: "company",
        entityId: company!.id,
        after: { legalName: company!.legalName, ownerEmail: user!.email },
        ipAddress: meta.ipAddress,
      });

      return { companyId: company!.id, branchId: branch!.id, userId: user!.id };
    });

    // DEPOIS do commit, e nao dentro dele.
    //
    // `activate` abre a propria transacao com escopo; chama-la de dentro da
    // transacao acima pegaria uma segunda conexao do pool com a primeira ainda
    // na mao, e com `max` instalacoes simultaneas a API travaria inteira, sem
    // erro e sem log (CLAUDE.md, defeito 2). Aqui a empresa ja existe e o
    // escopo ja e legivel por qualquer conexao.
    await this.ativarOContratado(resultado.companyId, resultado.userId);

    return resultado;
  }

  /**
   * Liga os modulos que a licenca permite.
   *
   * Instalar um ERP e encontrar um sistema sem nenhuma funcionalidade e um
   * chamado de suporte, nao uma decisao comercial: o cliente ja contratou estes
   * modulos, e a tela de Modulos continua ali para desligar o que ele nao usa.
   *
   * Ativacao NAO e licenca. O que a licenca nao cobre nem entra nesta lista, e
   * o gate continua respondendo 403 para modulo nao contratado - a diferenca
   * entre "nao contratado" e "contratado e desligado" permanece intacta.
   *
   * Ordem topologica porque `activateModule` recusa ativar um modulo antes das
   * dependencias dele: Estoque sem Cadastros nao liga. `this.modules.installed`
   * ja vem resolvido na partida.
   *
   * A falha aqui NAO derruba a instalacao. A empresa e o dono ja existem e
   * estao commitados; desfaze-los porque um modulo nao ligou deixaria o sistema
   * sem ninguem para entrar e religar. Fica o aviso, e a tela de Modulos
   * resolve.
   */
  private async ativarOContratado(companyId: string, userId: string): Promise<void> {
    const contratados = this.license.capabilities().licensedModules;

    for (const manifesto of this.modules.installed) {
      if (!manifesto.licensable) continue;
      if (!contratados.has(manifesto.id)) continue;
      try {
        await this.modules.activate(companyId, userId, manifesto.id);
      } catch (erro) {
        this.logger.warn(
          `Modulo "${manifesto.id}" nao foi ativado na instalacao inicial: ` +
            `${erro instanceof Error ? erro.message : String(erro)}. ` +
            "Ative-o na tela de Modulos.",
        );
      }
    }
  }
}
