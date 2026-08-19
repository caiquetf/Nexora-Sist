import { Client } from "pg";
import { BANCO_DONO } from "./playwright.config";

/**
 * A instalacao que os testes usam.
 *
 * Uma so, criada uma vez pelo `preparar.setup.ts`. Os testes que precisam de
 * outra conta criam a sua - inventar um segundo proprietario nao e possivel, e
 * e justamente o que a janela do bootstrap impede.
 */
export const PROPRIETARIO = {
  name: "Ana Proprietaria",
  email: "ana@exemplo.com.br",
  password: "uma-frase-bem-longa-1",
} as const;

export const EMPRESA = {
  legalName: "Comercio Exemplo LTDA",
  tradeName: "Exemplo",
  document: "12345678000190",
  baseCurrency: "BRL",
} as const;

/**
 * Apaga tudo, menos o registro das migrations.
 *
 * `TRUNCATE ... CASCADE` numa lista so, e nao tabela a tabela: as chaves
 * estrangeiras entre elas fariam qualquer ordem manual falhar na primeira
 * mudanca de schema. `nexora_migrations` fica de fora porque migration aplicada
 * e fato historico daquela instalacao - apaga-la faria a API recusar a partida
 * na proxima subida.
 */
export async function limparBanco(): Promise<void> {
  const cliente = new Client({ connectionString: BANCO_DONO });
  await cliente.connect();
  try {
    const { rows } = await cliente.query<{ nome: string }>(`
      SELECT quote_ident(tablename) AS nome
      FROM pg_tables
      WHERE schemaname = 'public' AND tablename <> 'nexora_migrations'
    `);
    if (rows.length > 0) {
      await cliente.query(`TRUNCATE ${rows.map((r) => r.nome).join(", ")} CASCADE`);
    }
  } finally {
    await cliente.end();
  }
}
