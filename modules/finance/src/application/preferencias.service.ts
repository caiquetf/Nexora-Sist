import { Inject, Injectable } from "@nestjs/common";
import { DATABASE } from "@nexora/api-kit";
import {
  ScopedDb,
  settings,
  withTenantTransaction,
  type Database,
  type Executor,
} from "@nexora/core";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { uuidv7 } from "uuidv7";
import { accounts } from "../schema/finance.js";
import type { Ator } from "./lancamentos.service.js";

/**
 * As contas PADRAO da empresa.
 *
 * Quando a venda vira titulo a receber, alguem precisa dizer QUAL conta de
 * clientes e QUAL conta de receita. Tres caminhos existiam:
 *
 *   1. Convencao por codigo ("a conta 1.02 e sempre Clientes"). Quebra na
 *      primeira empresa que usa outro plano - e no Brasil isso e a regra, nao a
 *      excecao.
 *   2. Tabela nova no modulo. Seria uma tabela de chave e valor com uma linha,
 *      duplicando o que o kernel ja tem.
 *   3. As `settings` do kernel, por empresa. E o que este arquivo faz.
 *
 * A ausencia de configuracao NAO e erro: ela significa "nao emita titulo
 * automatico ainda". Uma instalacao recem-feita nao tem plano de contas, e
 * recusar a venda por causa disso seria o modulo errado dando a palavra final.
 */

export const CHAVES = Object.freeze({
  clientes: "finance.default_account.receivable",
  fornecedores: "finance.default_account.payable",
  receitaDeVendas: "finance.default_account.sales_revenue",
  caixa: "finance.default_account.cash",
  // A contrapartida da compra: o que a empresa passa a TER quando a mercadoria
  // entra. Acrescentada na Fase 9 - sem ela, o titulo a pagar do recebimento
  // teria credito no fornecedor e nenhum debito, e um lancamento de uma perna
  // so nao e partida dobrada: o banco recusa.
  estoque: "finance.default_account.inventory",
});

export type ChaveDePreferencia = keyof typeof CHAVES;

export interface ContasPadrao {
  readonly clientes: string | null;
  readonly fornecedores: string | null;
  readonly receitaDeVendas: string | null;
  readonly caixa: string | null;
  readonly estoque: string | null;
}

@Injectable()
export class PreferenciasService {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  async contasPadrao(ator: Ator): Promise<ContasPadrao> {
    return withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => this.contasPadraoNaTransacao(tx, ator),
      ator.userId,
    );
  }

  /**
   * O mesmo, dentro de uma transacao ja aberta.
   *
   * Existe pelo motivo de sempre: quem emite o titulo ja esta numa transacao, e
   * abrir outra pegaria uma segunda conexao do pool com a primeira na mao.
   */
  async contasPadraoNaTransacao(tx: Executor, ator: Ator): Promise<ContasPadrao> {
    const linhas = await tx
      .select({ key: settings.key, value: settings.value })
      .from(settings)
      .where(
        and(
          eq(settings.companyId, ator.companyId),
          isNull(settings.branchId),
          isNull(settings.userId),
          inArray(settings.key, Object.values(CHAVES)),
        ),
      );

    const porChave = new Map(linhas.map((l) => [l.key, l.value]));
    const ler = (chave: ChaveDePreferencia) => porChave.get(CHAVES[chave]) ?? null;

    // Confere que as contas apontadas AINDA existem e ainda recebem lancamento:
    // uma conta desativada depois de configurada deixaria a emissao automatica
    // falhando em silencio, e a preferencia apontando para o vazio.
    const apontadas = (["clientes", "fornecedores", "receitaDeVendas", "caixa", "estoque"] as const)
      .map(ler)
      .filter((v): v is string => v !== null);
    if (apontadas.length === 0) {
      return {
        clientes: null,
        fornecedores: null,
        receitaDeVendas: null,
        caixa: null,
        estoque: null,
      };
    }

    const validas = new Set(
      (
        await tx
          .select({ id: accounts.id })
          .from(accounts)
          .where(
            and(
              eq(accounts.companyId, ator.companyId),
              inArray(accounts.id, apontadas),
              eq(accounts.isActive, true),
              eq(accounts.isPostable, true),
              isNull(accounts.deletedAt),
            ),
          )
      ).map((l) => l.id),
    );
    const valida = (chave: ChaveDePreferencia) => {
      const id = ler(chave);
      return id && validas.has(id) ? id : null;
    };

    return {
      clientes: valida("clientes"),
      fornecedores: valida("fornecedores"),
      receitaDeVendas: valida("receitaDeVendas"),
      caixa: valida("caixa"),
      estoque: valida("estoque"),
    };
  }

  async definir(ator: Ator, escolhas: Partial<Record<ChaveDePreferencia, string>>): Promise<void> {
    await withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const escopo = new ScopedDb(tx, { companyId: ator.companyId, userId: ator.userId });
        for (const [chave, valor] of Object.entries(escolhas)) {
          if (!valor) continue;
          const nome = CHAVES[chave as ChaveDePreferencia];
          const [existente] = await tx
            .select({ id: settings.id })
            .from(settings)
            .where(
              and(
                eq(settings.companyId, ator.companyId),
                isNull(settings.branchId),
                isNull(settings.userId),
                eq(settings.key, nome),
              ),
            )
            .limit(1);

          if (existente) {
            await escopo.update(
              settings,
              { value: valor, updatedBy: ator.userId },
              eq(settings.id, existente.id),
            );
          } else {
            await escopo.insertInto(settings, {
              id: uuidv7(),
              key: nome,
              value: valor,
              updatedBy: ator.userId,
            });
          }
        }
      },
      ator.userId,
    );
  }
}
