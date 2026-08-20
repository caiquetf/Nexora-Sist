import { Test } from "@nestjs/testing";
import { INestApplication, Logger, type Type } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import {
  companies,
  createDatabase,
  createPool,
  hashPassword,
  runMigrations,
  userCompanyAccess,
  users,
  type Database,
  type Role,
} from "@nexora/core";
import { sql } from "drizzle-orm";
import { uuidv7 } from "uuidv7";
import { resolve } from "node:path";
import { AppModule } from "../app.module";
import { configureApp } from "../app.setup";
import { LicenseService } from "../licensing/license.service";
import { loadEnv } from "../config/env";

// Sem `import.meta`: a API compila para CommonJS, e o vitest roda com o
// diretorio do pacote como cwd.
const MIGRATIONS_DIR =
  process.env.MIGRATIONS_DIR ?? resolve(process.cwd(), "../../database/migrations");

/**
 * Duas conexoes, com papeis diferentes - a mesma separacao da producao.
 *
 * `admin`  dono do schema: aplica migrations, limpa e semeia o cenario.
 * `app`    o papel que a APLICACAO usa: NOSUPERUSER e NOBYPASSRLS, entao esta
 *          sujeito as policies de Row Level Security.
 *
 * A aplicacao sob teste conecta pelo papel `app`. Isso e o que faz a suite
 * exercitar a RLS de verdade: enquanto ela rodou como superusuario, uma policy
 * quebrada passava despercebida - foi assim que a leitura das concessoes de
 * permissao ficou invisivel em producao com todos os testes verdes.
 */
export const ADMIN_DATABASE_URL =
  process.env.TEST_ADMIN_DATABASE_URL ?? "postgresql://nexora@127.0.0.1:5432/nexora_test";
export const APP_DATABASE_URL =
  process.env.TEST_APP_DATABASE_URL ?? "postgresql://nexora_app@127.0.0.1:5432/nexora_test";

export interface Harness {
  readonly app: INestApplication;
  /** O licenciamento desta instancia: o teste aplica licenca e adianta o relogio por aqui. */
  readonly license: LicenseService;
  /**
   * Limpa o banco E devolve o licenciamento ao estado de uma partida limpa.
   *
   * Prefira este a `resetDatabase(h.db)` cru: `TRUNCATE users CASCADE` leva
   * junto a `installation`, porque ela referencia `users` em
   * `license_applied_by`. Truncar sem reinicializar deixa o codigo da instalacao
   * em memoria apontando para uma linha que nao existe mais - e o proximo teste
   * que aplicar licenca falha com uma mensagem sobre identidade ausente, longe
   * da causa.
   */
  reset(): Promise<void>;
  /** Conexao de administracao: montagem e verificacao do cenario. */
  readonly db: Database;
  /** Conexao com o papel da aplicacao, sujeita a RLS. */
  readonly appDb: Database;
  close(): Promise<void>;
}

/**
 * Sobe a aplicacao inteira contra o banco de teste.
 *
 * Deliberadamente sem mocks: o que interessa provar aqui e o comportamento das
 * rotas com guards globais, banco real e Argon2 real. Um teste com repositorio
 * falso provaria que o teste combina com o teste.
 */
export interface HarnessOptions {
  /**
   * Quantos proxies reversos simular na frente da aplicacao.
   *
   * Espelha `TRUST_PROXY_HOPS`. O padrao 0 e o da producao sem proxy; os casos
   * que verificam a leitura do IP do cliente atras do Nginx passam 1.
   */
  readonly trustProxyHops?: number;
  /**
   * Chaves publicas confiaveis, em JSON `{ "key_id": "<PEM>" }`.
   *
   * O teste gera um par efemero e passa a metade publica aqui, o que permite
   * assinar licencas de teste sem a chave real do fabricante - que nao existe
   * nem deve existir numa maquina de desenvolvimento.
   */
  readonly publicKeys?: string;
  /** Caminho de um arquivo de licenca, para exercitar a adocao na partida. */
  readonly licenseFilePath?: string;
  /** Controladores extras, para exercitar gates que o kernel ainda nao expoe. */
  readonly controllers?: readonly Type<unknown>[];
}

export async function createHarness(options: HarnessOptions = {}): Promise<Harness> {
  // A aplicacao conecta pelo papel restrito, como em producao.
  process.env.DATABASE_URL = APP_DATABASE_URL;
  process.env.NODE_ENV = "development";
  // O limitador conta por IP, e todo o teste sai do mesmo. Desligado aqui para
  // que os casos de autenticacao testem autenticacao; o limitador tem os
  // proprios testes em rate-limit.test.ts.
  process.env.RATE_LIMIT_ENABLED = "false";
  process.env.TRUST_PROXY_HOPS = String(options.trustProxyHops ?? 0);
  if (options.publicKeys) process.env.LICENSE_PUBLIC_KEYS = options.publicKeys;
  else delete process.env.LICENSE_PUBLIC_KEYS;
  if (options.licenseFilePath) process.env.LICENSE_FILE_PATH = options.licenseFilePath;
  else delete process.env.LICENSE_FILE_PATH;

  const adminPool = createPool(ADMIN_DATABASE_URL, 5);
  const db = createDatabase(adminPool);
  await runMigrations(db, MIGRATIONS_DIR);
  await grantAppPrivileges(db);

  const appPool = createPool(APP_DATABASE_URL, 5);
  const appDb = createDatabase(appPool);

  const moduleRef = await Test.createTestingModule({
    imports: [AppModule],
    controllers: [...(options.controllers ?? [])],
  }).compile();
  const app = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
  // A MESMA configuracao da partida de producao (app.setup.ts), e nao uma copia
  // parcial: helmet, `trust proxy`, filtro de erro e prefixo. Antes daqui o
  // `trust proxy` e os cabecalhos de seguranca existiam so em `main.ts`, fora do
  // alcance de qualquer teste.
  configureApp(app, loadEnv());
  await app.init();

  // Identidade da instalacao e licenca, como na partida de producao. Sem isto o
  // codigo da instalacao ficaria vazio e toda licenca de teste seria recusada
  // por "emitida para outra instalacao" - com a suite testando um caminho que
  // producao nao percorre.
  const license = app.get(LicenseService);
  await license.initialize();

  // O aviso de chave efemera e esperado nos testes; silencia o ruido.
  Logger.overrideLogger(false);

  return {
    app,
    license,
    reset: async () => {
      await resetDatabase(db);
      await license.initialize();
    },
    db,
    appDb,
    close: async () => {
      await app.close();
      await appPool.end();
      await adminPool.end();
    },
  };
}

/**
 * Concede ao papel da aplicacao o acesso as tabelas criadas pelas migrations.
 *
 * Migration nova cria tabela nova, e sem isto o papel restrito nao a enxerga.
 * O equivalente em producao e o ALTER DEFAULT PRIVILEGES do
 * database/scripts/bootstrap-roles.sh.
 */
async function grantAppPrivileges(db: Database): Promise<void> {
  await db.execute(
    sql`GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO nexora_app`,
  );
  await db.execute(sql`GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO nexora_app`);
}

/**
 * Limpa as tabelas de negocio entre testes.
 *
 * A lista vem do BANCO, e nao escrita a mao. Uma lista fixa envelhece: a tabela
 * `company_modules` da Fase 2 ficou de fora dela e passou a vazar estado entre
 * testes, o que aparece como teste instavel e nunca como erro claro. Derivando
 * do catalogo, uma migration nova entra sozinha.
 *
 * `nexora_migrations` fica de fora de proposito: ela e o historico do schema,
 * nao dado de teste, e apaga-la faria o runner reaplicar tudo.
 */
export async function resetDatabase(db: Database): Promise<void> {
  const { rows } = await db.execute<{ tabela: string }>(sql`
    SELECT tablename AS tabela
    FROM pg_tables
    WHERE schemaname = 'public' AND tablename <> 'nexora_migrations'
  `);
  if (rows.length === 0) return;

  const lista = rows.map((r) => `"${r.tabela}"`).join(", ");
  // CASCADE resolve as chaves estrangeiras entre elas; RESTART IDENTITY zera
  // qualquer sequence.
  await db.execute(sql.raw(`TRUNCATE TABLE ${lista} RESTART IDENTITY CASCADE`));
}

export interface SeededUser {
  readonly userId: string;
  readonly companyId: string;
  readonly email: string;
  readonly password: string;
}

/** Cria uma empresa e um usuario com acesso a ela. */
export async function seedUser(
  db: Database,
  options: { email?: string; password?: string; role?: Role; companyId?: string } = {},
): Promise<SeededUser> {
  const email = options.email ?? `user-${uuidv7()}@exemplo.com.br`;
  const password = options.password ?? "senha-de-teste-longa";

  let companyId = options.companyId;
  if (!companyId) {
    const [company] = await db
      .insert(companies)
      .values({
        legalName: `Empresa ${uuidv7().slice(0, 8)}`,
        document: String(Date.now()) + Math.floor(Math.random() * 1000),
      })
      .returning();
    companyId = company!.id;
  }

  const [user] = await db
    .insert(users)
    .values({
      email,
      name: "Usuário de Teste",
      passwordHash: await hashPassword(password),
      sessionNonce: uuidv7(),
    })
    .returning();

  await db.insert(userCompanyAccess).values({
    userId: user!.id,
    companyId,
    role: options.role ?? "admin",
  });

  return { userId: user!.id, companyId, email, password };
}
