import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { DATABASE } from "@nexora/api-kit";
import {
  companies,
  recordAudit,
  withTenantTransaction,
  type Database,
  type Executor,
} from "@nexora/core";
import { and, asc, desc, eq, isNull, or } from "drizzle-orm";
import { uuidv7 } from "uuidv7";
import type { RegimeTributario } from "@nexora/contracts";
import { conferirSituacao } from "../domain/situacao.js";
import type { RegraDeTributacao } from "../domain/tributos.js";
import { fiscalTaxRules } from "../schema/fiscal.js";

export interface Ator {
  readonly companyId: string;
  readonly userId: string;
  readonly ipAddress?: string | undefined;
}

/** O que se sabe da operacao na hora de escolher a regra. */
export interface AlvoDaRegra {
  readonly productId?: string | null;
  readonly ncm?: string | null;
  readonly destinationState?: string | null;
  readonly customerProfile?: string | null;
  readonly operation?: string | null;
}

export interface RegraGravada extends RegraDeTributacao {
  readonly id: string;
  readonly productId: string | null;
  readonly ncm: string | null;
  readonly destinationState: string | null;
  readonly customerProfile: string | null;
  readonly operation: string | null;
  readonly cfop: string | null;
  readonly specificity: number;
}

type Linha = typeof fiscalTaxRules.$inferSelect;

/**
 * O resumo da regra, num lugar so.
 *
 * Sao vinte campos, e a tabela cresce com cada tributo novo. Monta-lo em cada
 * metodo seria a garantia de que um deles esqueceria um campo - e o sintoma
 * seria uma aliquota que a tela mostra zerada logo depois de o usuario grava-la
 * (o mesmo defeito que a filial trouxe na fatia do emitente).
 */
function resumo(linha: Linha): RegraGravada {
  return {
    id: linha.id,
    productId: linha.productId,
    ncm: linha.ncm,
    destinationState: linha.destinationState,
    customerProfile: linha.customerProfile,
    operation: linha.operation,
    cfop: linha.cfop,
    specificity: linha.specificity,

    // A origem NAO e da regra: e atributo do produto. Vem como zero so para
    // completar a forma que o calculo espera, e quem a preenche de verdade e
    // quem monta o item do documento.
    origem: "0",
    situacaoIcms: linha.icmsSituation,
    aliquotaIcms: linha.icmsRate,
    reducaoBaseIcms: linha.icmsBaseReduction,
    aliquotaFcp: linha.fcpRate,
    aliquotaIcmsSt: linha.icmsStRate,
    mva: linha.mva,
    reducaoBaseIcmsSt: linha.icmsStBaseReduction,
    aliquotaIpi: linha.ipiRate,
    aliquotaPis: linha.pisRate,
    aliquotaCofins: linha.cofinsRate,
    ipiNaBaseDoIcms: linha.ipiInIcmsBase,
  };
}

export interface EntradaDeRegra extends AlvoDaRegra {
  readonly cfop?: string | null;
  readonly icmsSituation: string;
  readonly icmsRate?: string;
  readonly icmsBaseReduction?: string;
  readonly fcpRate?: string;
  readonly icmsStRate?: string;
  readonly mva?: string;
  readonly icmsStBaseReduction?: string;
  readonly ipiRate?: string;
  readonly pisRate?: string;
  readonly cofinsRate?: string;
  readonly ipiInIcmsBase?: boolean;
}

@Injectable()
export class RegrasTributariasService {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  /**
   * A regra que vale para esta operacao, ou `null`.
   *
   * UMA consulta, com a decisao inteira dentro dela. A alternativa obvia -
   * trazer as regras da empresa e escolher em JavaScript - e o defeito 3 do
   * CLAUDE.md: a janela some com a regra que estava fora dela, e o sistema
   * afirma que "nao ha regra para este produto" enquanto ela existe. Aqui nao
   * ha janela: o banco ordena por especificidade e devolve UMA linha.
   *
   * `col IS NULL OR col = alvo` e o curinga: a regra sem a dimensao casa com
   * qualquer valor dela.
   *
   * Recebe o `tx` de proposito. Quem precisa da regra esta quase sempre no meio
   * de uma escrita, e abrir a propria transacao aqui pegaria uma segunda
   * conexao do pool com a primeira ainda na mao (CLAUDE.md, defeito 2).
   */
  async resolverNaTransacao(
    tx: Executor,
    companyId: string,
    alvo: AlvoDaRegra,
  ): Promise<RegraGravada | null> {
    const [linha] = await tx
      .select()
      .from(fiscalTaxRules)
      .where(
        and(
          eq(fiscalTaxRules.companyId, companyId),
          casa(fiscalTaxRules.productId, alvo.productId),
          casa(fiscalTaxRules.ncm, alvo.ncm),
          casa(fiscalTaxRules.destinationState, alvo.destinationState),
          casa(fiscalTaxRules.customerProfile, alvo.customerProfile),
          casa(fiscalTaxRules.operation, alvo.operation),
        ),
      )
      // O desempate por `id` nao deveria acontecer nunca: o indice unico com
      // `NULLS NOT DISTINCT` impede duas regras com as mesmas dimensoes. Esta
      // aqui porque ordenacao sem criterio final e nao-deterministica por
      // definicao, e a ordem fisica das linhas muda com um VACUUM. Errado e
      // deterministico se conserta; errado em dias alternados, nao.
      .orderBy(desc(fiscalTaxRules.specificity), asc(fiscalTaxRules.id))
      .limit(1);

    return linha ? resumo(linha) : null;
  }

  /** Igual, abrindo a propria transacao. Nunca chame de dentro de outra. */
  resolver(companyId: string, alvo: AlvoDaRegra): Promise<RegraGravada | null> {
    return withTenantTransaction(this.db, companyId, (tx) =>
      this.resolverNaTransacao(tx, companyId, alvo),
    );
  }

  listar(companyId: string): Promise<RegraGravada[]> {
    return withTenantTransaction(this.db, companyId, async (tx) => {
      const linhas = await tx
        .select()
        .from(fiscalTaxRules)
        .where(eq(fiscalTaxRules.companyId, companyId))
        .orderBy(desc(fiscalTaxRules.specificity), asc(fiscalTaxRules.id));
      return linhas.map(resumo);
    });
  }

  /**
   * O regime da empresa, quando o chamador nao o informa.
   *
   * A borda HTTP nao o tem: o contexto da requisicao carrega identidade e
   * permissao, e nao dado cadastral. Buscar aqui e melhor do que acrescenta-lo
   * ao contexto - o regime muda por decisao contabil, nao por autenticacao, e
   * carrega-lo em todo request faria uma coluna cadastral virar parte da
   * sessao.
   *
   * Transacao PROPRIA, antes da escrita: aninhar leitura dentro da transacao de
   * escrita pegaria uma segunda conexao do pool com a primeira na mao
   * (CLAUDE.md, defeito 2).
   */
  private async regimeDe(companyId: string): Promise<RegimeTributario> {
    return withTenantTransaction(this.db, companyId, async (tx) => {
      const [empresa] = await tx
        .select({ taxRegime: companies.taxRegime })
        .from(companies)
        .where(eq(companies.id, companyId))
        .limit(1);
      // `3` e o regime normal: o padrao mais restritivo dos dois, porque exige
      // CST e recusa CSOSN. Um padrao permissivo deixaria passar a situacao
      // errada numa empresa sem regime cadastrado.
      return (empresa?.taxRegime ?? "3") as RegimeTributario;
    });
  }

  async criar(
    ator: Ator,
    entrada: EntradaDeRegra,
    regime?: RegimeTributario,
  ): Promise<RegraGravada> {
    // Dominio puro, e antes da transacao: a frase que ele devolve E o conserto.
    const problema = conferirSituacao(
      regime ?? (await this.regimeDe(ator.companyId)),
      entrada.icmsSituation,
    );
    if (problema) throw new BadRequestException(problema);

    return withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const id = uuidv7();
        try {
          const [criada] = await tx
            .insert(fiscalTaxRules)
            .values({ ...valores(entrada), id, companyId: ator.companyId, createdBy: ator.userId })
            .returning();

          await recordAudit(tx, {
            companyId: ator.companyId,
            userId: ator.userId,
            action: "fiscal.tax_rule.create",
            entityType: "fiscal_tax_rule",
            entityId: id,
            after: { situacao: entrada.icmsSituation, ncm: entrada.ncm ?? null },
            ipAddress: ator.ipAddress,
          });

          return resumo(criada!);
        } catch (erro) {
          throw traduzirConflito(erro);
        }
      },
      ator.userId,
    );
  }

  async atualizar(
    ator: Ator,
    id: string,
    entrada: EntradaDeRegra,
    regime?: RegimeTributario,
  ): Promise<RegraGravada> {
    const problema = conferirSituacao(
      regime ?? (await this.regimeDe(ator.companyId)),
      entrada.icmsSituation,
    );
    if (problema) throw new BadRequestException(problema);

    return withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const [antes] = await tx
          .select()
          .from(fiscalTaxRules)
          .where(and(eq(fiscalTaxRules.id, id), eq(fiscalTaxRules.companyId, ator.companyId)))
          .limit(1);
        if (!antes) throw new NotFoundException("Regra tributária não encontrada nesta empresa.");

        try {
          const [depois] = await tx
            .update(fiscalTaxRules)
            .set({ ...valores(entrada), updatedBy: ator.userId })
            .where(eq(fiscalTaxRules.id, id))
            .returning();

          await recordAudit(tx, {
            companyId: ator.companyId,
            userId: ator.userId,
            action: "fiscal.tax_rule.update",
            entityType: "fiscal_tax_rule",
            entityId: id,
            before: { situacao: antes.icmsSituation, aliquotaIcms: antes.icmsRate },
            after: { situacao: depois!.icmsSituation, aliquotaIcms: depois!.icmsRate },
            ipAddress: ator.ipAddress,
          });

          return resumo(depois!);
        } catch (erro) {
          throw traduzirConflito(erro);
        }
      },
      ator.userId,
    );
  }

  /**
   * Remove a regra.
   *
   * Sem `deleted_at`, e de proposito: regra tributaria nao e documento. O
   * imposto ja calculado esta gravado no DOCUMENTO, como fato daquela emissao,
   * entao apagar a regra nao mexe em nota nenhuma ja emitida.
   */
  async excluir(ator: Ator, id: string): Promise<void> {
    await withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const apagadas = await tx
          .delete(fiscalTaxRules)
          .where(and(eq(fiscalTaxRules.id, id), eq(fiscalTaxRules.companyId, ator.companyId)))
          .returning({ id: fiscalTaxRules.id });
        if (apagadas.length === 0) {
          throw new NotFoundException("Regra tributária não encontrada nesta empresa.");
        }

        await recordAudit(tx, {
          companyId: ator.companyId,
          userId: ator.userId,
          action: "fiscal.tax_rule.delete",
          entityType: "fiscal_tax_rule",
          entityId: id,
          ipAddress: ator.ipAddress,
        });
      },
      ator.userId,
    );
  }
}

/** O curinga: a regra sem a dimensao casa com qualquer valor dela. */
function casa<T extends Parameters<typeof isNull>[0]>(coluna: T, valor: string | null | undefined) {
  return valor === null || valor === undefined
    ? isNull(coluna)
    : or(isNull(coluna), eq(coluna as never, valor));
}

function valores(entrada: EntradaDeRegra) {
  return {
    productId: entrada.productId ?? null,
    ncm: entrada.ncm ?? null,
    destinationState: entrada.destinationState ?? null,
    customerProfile: entrada.customerProfile ?? null,
    operation: entrada.operation ?? null,
    cfop: entrada.cfop ?? null,
    icmsSituation: entrada.icmsSituation,
    icmsRate: entrada.icmsRate ?? "0",
    icmsBaseReduction: entrada.icmsBaseReduction ?? "0",
    fcpRate: entrada.fcpRate ?? "0",
    icmsStRate: entrada.icmsStRate ?? "0",
    mva: entrada.mva ?? "0",
    icmsStBaseReduction: entrada.icmsStBaseReduction ?? "0",
    ipiRate: entrada.ipiRate ?? "0",
    pisRate: entrada.pisRate ?? "0",
    cofinsRate: entrada.cofinsRate ?? "0",
    ipiInIcmsBase: entrada.ipiInIcmsBase ?? false,
  };
}

/**
 * A colisao do indice unico, dita em portugues.
 *
 * Sem isto o usuario recebe 500 com "duplicate key value violates unique
 * constraint uq_fiscal_tax_rule_dimensoes", que nao diz o que ele fez nem o que
 * fazer. E a colisao aqui e informacao util: ja existe uma regra para
 * exatamente estas dimensoes, e o caminho e editar aquela.
 */
function traduzirConflito(erro: unknown): unknown {
  if (codigoDoPostgres(erro) === "23505") {
    return new ConflictException(
      "Já existe uma regra com exatamente estas dimensões. Edite a regra existente — " +
        "duas regras iguais empatariam, e o imposto sairia de uma das duas sem critério.",
    );
  }
  return erro;
}

/**
 * O SQLSTATE, procurado na CADEIA de causas.
 *
 * O drizzle embrulha o erro do driver num `DrizzleQueryError` que carrega a
 * consulta e os parametros, e o codigo fica na causa. Ler `erro.code` direto
 * devolve `undefined` sempre - e a traducao nunca acontece, com o usuario
 * recebendo 500 e a consulta inteira no log. Foi assim que este arquivo
 * comecou, e o teste pegou.
 */
function codigoDoPostgres(erro: unknown): string | undefined {
  let atual: unknown = erro;
  for (let salto = 0; salto < 5 && atual; salto += 1) {
    const codigo = (atual as { code?: unknown }).code;
    if (typeof codigo === "string") return codigo;
    atual = (atual as { cause?: unknown }).cause;
  }
  return undefined;
}
