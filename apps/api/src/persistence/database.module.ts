import { DATABASE } from "@nexora/api-kit";
import { Global, Module, type OnApplicationShutdown } from "@nestjs/common";
import { createDatabase, createPool, type Database } from "@nexora/core";
import { Pool } from "pg";
import { loadEnv } from "../config/env";

// O token mora em `@nexora/api-kit` para que os modulos de negocio possam
// injetar a MESMA conexao sem importar de dentro da aplicacao. Quem a PROVE -
// URL, tamanho do pool, encerramento - continua sendo a instalacao, aqui.
export { DATABASE };

/**
 * Conexao unica, compartilhada por toda a aplicacao.
 *
 * Global porque banco e infraestrutura, nao dominio: exigir que cada modulo de
 * negocio importe um `DatabaseModule` seria cerimonia sem beneficio. O que os
 * modulos NAO compartilham e o escopo - esse vem do ScopedDb, por requisicao.
 */
@Global()
@Module({
  providers: [
    {
      provide: Pool,
      useFactory: () => {
        const env = loadEnv();
        return createPool(env.DATABASE_URL, env.DATABASE_POOL_MAX);
      },
    },
    { provide: DATABASE, inject: [Pool], useFactory: (pool: Pool) => createDatabase(pool) },
  ],
  exports: [DATABASE, Pool],
})
export class DatabaseModule implements OnApplicationShutdown {
  constructor(private readonly pool: Pool) {}

  /** Encerra o pool no shutdown para o processo nao ficar preso em conexao aberta. */
  async onApplicationShutdown(): Promise<void> {
    await this.pool.end();
  }
}

export type { Database };
