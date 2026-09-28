import { Inject, Injectable } from "@nestjs/common";
import { sql } from "drizzle-orm";
import { withTenantTransaction, type Database, type Executor } from "@nexora/core";
import { DATABASE } from "../persistence/database.module";

/**
 * Exportacao completa dos dados da empresa, em formato aberto.
 *
 * Existe por causa da regra que nao se negocia: os dados sao do cliente, e
 * nenhum mecanismo pode impedi-lo de le-los, exporta-los ou migra-los - em
 * nenhuma circunstancia, licenca vencida inclusive. Uma exportacao que so
 * funciona enquanto o contrato esta em dia nao e exportacao, e refem.
 *
 * O formato e NDJSON: uma linha de JSON por registro, precedida de um
 * manifesto. Aberto, legivel sem o NEXORA, processavel em fluxo por qualquer
 * ferramenta - e convertivel para CSV com uma linha de `jq`. Um unico arquivo
 * JSON com tudo dentro exigiria carregar a base inteira na memoria de quem le,
 * o que derrota o proposito para a instalacao que mais precisa exportar.
 */

/**
 * Colunas que NUNCA saem.
 *
 * Hash de senha num arquivo exportado e um alvo de quebra offline entregue de
 * bandeja: quem receber o arquivo - o contador, o consultor, o proximo
 * fornecedor - passa a poder tentar as senhas de todos os usuarios, para
 * sempre, sem limite de tentativas e sem ninguem perceber. O mesmo vale para o
 * nonce de sessao, que permitiria forjar sessao.
 *
 * A exportacao continua completa no que importa: quem sao os usuarios, o que
 * podem e o que fizeram. O que fica de fora e o que autentica, nao o que
 * identifica.
 */
const COLUNAS_OCULTAS = new Set(["password_hash", "session_nonce"]);

/**
 * Tabelas que nao entram.
 *
 * Sao credenciais em transito - token de sessao viva e pedido de recuperacao de
 * senha - e nao dado de negocio. Exporta-las seria exportar a capacidade de
 * entrar como qualquer pessoa, e nenhuma delas tem valor para quem esta
 * migrando ou auditando a propria base.
 *
 * `nexora_migrations` fica de fora por outro motivo: e historico do schema
 * DESTA instalacao, nao dado do cliente.
 */
const TABELAS_OCULTAS = new Set(["refresh_tokens", "password_reset_tokens", "nexora_migrations"]);

export interface LinhaExportada {
  readonly tabela: string;
  readonly linha: Record<string, unknown>;
}

@Injectable()
export class ExportService {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  /**
   * Percorre tudo o que pertence a empresa, tabela a tabela.
   *
   * Em fluxo, e nao acumulando: uma instalacao com anos de movimento nao cabe
   * na memoria do servidor, e "carregue tudo primeiro" e o atalho que so falha
   * na instalacao maior - justamente a que mais depende da exportacao.
   *
   * Tudo dentro de UMA transacao com escopo publicado: as tabelas protegidas
   * por Row Level Security devolvem zero linhas fora dela, em silencio, e uma
   * exportacao silenciosamente vazia e pior do que uma que falha.
   */
  async *exportar(companyId: string): AsyncGenerator<LinhaExportada> {
    const tabelas = await this.tabelasDaEmpresa();

    // A propria empresa, que nao tem `company_id` - ela e a empresa.
    const empresa = await withTenantTransaction(this.db, companyId, (tx: Executor) =>
      tx.execute<Record<string, unknown>>(sql`SELECT * FROM companies WHERE id = ${companyId}`),
    );
    for (const linha of empresa.rows) yield { tabela: "companies", linha: this.limpar(linha) };

    // O gerador nao pode manter a transacao aberta entre `yield`s de forma
    // segura, entao cada tabela roda na propria - o escopo e republicado a cada
    // uma. E uma leitura de arquivo, nao um relatorio: consistencia entre
    // tabelas nesse nivel exigiria uma transacao longa segurando conexao do
    // pool durante todo o download.
    for (const tabela of tabelas) {
      // O `WHERE` e explicito, e nao herdado da Row Level Security. Nem toda
      // tabela com `company_id` esta sob RLS - `user_company_access` e
      // `audit_log` sao excecoes documentadas no 0001, porque sao lidas antes
      // de existir empresa resolvida. Confiar na policy aqui exportaria os
      // vinculos de TODAS as empresas da instalacao, e a primeira versao deste
      // arquivo fazia exatamente isso ate o teste de isolamento reprovar.
      const linhas = await withTenantTransaction(this.db, companyId, (tx: Executor) =>
        // O nome da tabela vem do catalogo do proprio banco - nao ha entrada de
        // usuario nele -, e o `company_id` entra como parametro.
        tx.execute<Record<string, unknown>>(
          // eslint-disable-next-line no-restricted-syntax -- nome de tabela do catalogo do banco
          sql`${sql.raw(`SELECT * FROM "${tabela}"`)} WHERE company_id = ${companyId}`,
        ),
      );
      for (const linha of linhas.rows) {
        yield { tabela, linha: this.limpar(linha) };
      }
    }

    // `users` nao tem `company_id` - um usuario e da INSTALACAO, e o vinculo e
    // que e por empresa. Sem este passo, a exportacao traria quem fez o que sem
    // trazer quem sao as pessoas.
    const usuarios = await this.db.execute<Record<string, unknown>>(sql`
      SELECT u.*
      FROM users u
      JOIN user_company_access a ON a.user_id = u.id
      WHERE a.company_id = ${companyId}
    `);
    for (const linha of usuarios.rows) {
      yield { tabela: "users", linha: this.limpar(linha) };
    }
  }

  /** Manifesto: a primeira linha do arquivo diz o que ele e. */
  async manifesto(companyId: string): Promise<Record<string, unknown>> {
    const { rows } = await this.db.execute<{ legal_name: string; document: string }>(sql`
      SELECT legal_name, document FROM companies WHERE id = ${companyId}
    `);
    return {
      formato: "nexora-export-ndjson-1",
      geradoEm: new Date().toISOString(),
      empresa: { id: companyId, ...(rows[0] ?? {}) },
      observacao:
        "Uma linha JSON por registro, no formato {tabela, linha}. " +
        "Hash de senha e token de sessão ficam de fora de propósito.",
    };
  }

  /**
   * Tabelas com `company_id`, lidas do catalogo.
   *
   * Do catalogo, e nao de uma lista escrita a mao: uma tabela nova de um modulo
   * futuro entra na exportacao sozinha. Uma lista fixa envelheceria em
   * silencio, e o cliente descobriria a lacuna no dia em que tentasse migrar.
   */
  private async tabelasDaEmpresa(): Promise<string[]> {
    const { rows } = await this.db.execute<{ tabela: string }>(sql`
      SELECT c.table_name AS tabela
      FROM information_schema.columns c
      JOIN information_schema.tables t
        ON t.table_schema = c.table_schema AND t.table_name = c.table_name
      WHERE c.table_schema = 'public'
        AND c.column_name = 'company_id'
        AND t.table_type = 'BASE TABLE'
      ORDER BY c.table_name
    `);
    return rows.map((r) => r.tabela).filter((t) => !TABELAS_OCULTAS.has(t));
  }

  private limpar(linha: Record<string, unknown>): Record<string, unknown> {
    const limpa: Record<string, unknown> = {};
    for (const [chave, valor] of Object.entries(linha)) {
      if (COLUNAS_OCULTAS.has(chave)) continue;
      limpa[chave] = valor;
    }
    return limpa;
  }
}
