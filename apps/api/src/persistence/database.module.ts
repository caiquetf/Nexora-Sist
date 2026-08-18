import { Global, Module, type OnApplicationShutdown } from "@nestjs/common";
import { createDatabase, createPool, type Database } from "@nexora/core";
import { Pool } from "pg";
import { loadEnv } from "../config/env";

export const DATABASE = Symbol("NEXORA_DATABASE");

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
    { provide: Pool, useFactory: () => createPool(loadEnv().DATABASE_URL) },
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
