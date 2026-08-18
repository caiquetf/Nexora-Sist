import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { uuidv7 } from "uuidv7";
import type { Database } from "../persistence/db.js";
import { recordAudit, redact } from "../audit/service.js";
import { auditLog } from "../audit/schema.js";
import { allocateNumber } from "../numbering/service.js";
import { companies } from "../tenancy/schema.js";
import { adminDatabase, closeTestDatabases, truncateAll } from "./support.js";

describe("numeracao de documentos", () => {
  let db: Database;
  let companyId: string;

  beforeAll(async () => {
    db = await adminDatabase();
  });
  afterAll(closeTestDatabases);

  beforeEach(async () => {
    await truncateAll(db);
    const [company] = await db
      .insert(companies)
      .values({ legalName: "Acme Ltda", document: "11111111000111" })
      .returning();
    companyId = company!.id;
  });

  it("comeca em 1 e avanca de um em um", async () => {
    const numbers: number[] = [];
    for (let i = 0; i < 5; i++) {
      const n = await db.transaction((tx) =>
        allocateNumber(tx, { companyId, series: "sales_order" }),
      );
      numbers.push(n.value);
    }
    expect(numbers).toEqual([1, 2, 3, 4, 5]);
  });

  it("formata com prefixo e preenchimento", async () => {
    const n = await db.transaction((tx) =>
      allocateNumber(tx, { companyId, series: "invoice", prefix: "NF-", padding: 6 }),
    );
    expect(n.formatted).toBe("NF-000001");
  });

  it("series diferentes tem contagens independentes", async () => {
    const a = await db.transaction((tx) => allocateNumber(tx, { companyId, series: "a" }));
    const b = await db.transaction((tx) => allocateNumber(tx, { companyId, series: "b" }));
    expect(a.value).toBe(1);
    expect(b.value).toBe(1);
  });

  it("filiais diferentes tem contagens independentes na mesma serie", async () => {
    const branch1 = uuidv7();
    const branch2 = uuidv7();
    const a = await db.transaction((tx) =>
      allocateNumber(tx, { companyId, branchId: branch1, series: "invoice" }),
    );
    const b = await db.transaction((tx) =>
      allocateNumber(tx, { companyId, branchId: branch2, series: "invoice" }),
    );
    expect(a.value).toBe(1);
    expect(b.value).toBe(1);
  });

  it("NAO deixa lacuna quando a transacao do documento volta atras", async () => {
    // A razao de existir deste modulo. Uma SEQUENCE do PostgreSQL queimaria o
    // numero aqui, e a proxima emissao sairia 3 - lacuna em documento fiscal.
    await db.transaction((tx) => allocateNumber(tx, { companyId, series: "invoice" }));

    await expect(
      db.transaction(async (tx) => {
        await allocateNumber(tx, { companyId, series: "invoice" });
        throw new Error("documento rejeitado depois de numerado");
      }),
    ).rejects.toThrow();

    const seguinte = await db.transaction((tx) =>
      allocateNumber(tx, { companyId, series: "invoice" }),
    );
    expect(seguinte.value).toBe(2);
  });

  it("serializa emissoes concorrentes da mesma serie, sem repetir numero", async () => {
    const results = await Promise.all(
      Array.from({ length: 10 }, () =>
        db.transaction((tx) => allocateNumber(tx, { companyId, series: "concorrente" })),
      ),
    );
    const values = results.map((r) => r.value).sort((a, b) => a - b);
    expect(values).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  });
});

describe("redacao de dado sensivel na auditoria", () => {
  it("substitui o valor mas preserva a chave", () => {
    const out = redact({ email: "a@b.com", passwordHash: "$argon2id$...", name: "Ana" }) as Record<
      string,
      unknown
    >;
    expect(out.email).toBe("a@b.com");
    expect(out.name).toBe("Ana");
    // A chave permanece: saber QUE a senha mudou e o que a auditoria registra.
    expect(out.passwordHash).toBe("[redigido]");
  });

  it("alcanca objeto aninhado e lista", () => {
    const out = redact({
      user: { token: "abc", nested: [{ secret: "x" }] },
    }) as Record<string, Record<string, unknown>>;
    expect(out.user!.token).toBe("[redigido]");
    expect((out.user!.nested as Record<string, unknown>[])[0]!.secret).toBe("[redigido]");
  });
});

describe("trilha de auditoria", () => {
  let db: Database;
  let companyId: string;

  beforeAll(async () => {
    db = await adminDatabase();
  });
  afterAll(closeTestDatabases);

  beforeEach(async () => {
    await truncateAll(db);
    const [company] = await db
      .insert(companies)
      .values({ legalName: "Acme Ltda", document: "11111111000111" })
      .returning();
    companyId = company!.id;
  });

  it("grava o evento com ator, entidade e resultado", async () => {
    const userId = uuidv7();
    await db.transaction((tx) =>
      recordAudit(tx, {
        companyId,
        userId,
        action: "core.user.login",
        entityType: "user",
        entityId: userId,
        ipAddress: "192.168.0.10",
      }),
    );

    const [row] = await db.select().from(auditLog).where(eq(auditLog.userId, userId));
    expect(row!.action).toBe("core.user.login");
    expect(row!.outcome).toBe("success");
    expect(row!.ipAddress).toBe("192.168.0.10");
  });

  it("redige o dado sensivel antes de persistir", async () => {
    await db.transaction((tx) =>
      recordAudit(tx, {
        companyId,
        action: "core.user.password_change",
        before: { passwordHash: "$argon2id$antigo" },
        after: { passwordHash: "$argon2id$novo" },
      }),
    );

    const [row] = await db.select().from(auditLog);
    expect(JSON.stringify(row!.before)).not.toContain("argon2id");
    expect(JSON.stringify(row!.after)).not.toContain("argon2id");
  });

  it("volta atras junto com a operacao auditada", async () => {
    // A trilha nunca afirma algo que nao aconteceu.
    await expect(
      db.transaction(async (tx) => {
        await recordAudit(tx, { companyId, action: "core.company.update" });
        throw new Error("operacao falhou depois de auditada");
      }),
    ).rejects.toThrow();

    expect(await db.select().from(auditLog)).toHaveLength(0);
  });

  it("aceita evento sem empresa, para login que falhou antes de resolver o escopo", async () => {
    await db.transaction((tx) =>
      recordAudit(tx, {
        action: "core.user.login",
        outcome: "failure",
        ipAddress: "203.0.113.7",
      }),
    );
    const [row] = await db.select().from(auditLog);
    expect(row!.companyId).toBeNull();
    expect(row!.outcome).toBe("failure");
  });
});
