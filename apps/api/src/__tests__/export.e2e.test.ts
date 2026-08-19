import { generateKeyPairSync } from "node:crypto";
import { signLicense, withTenantTransaction, branches } from "@nexora/core";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createHarness, seedUser, type Harness } from "./app.harness";

const api = "/api/v1";
const par = generateKeyPairSync("ed25519");
const KEY_ID = "teste-export";
const PUBLIC_KEYS = JSON.stringify({
  [KEY_ID]: par.publicKey.export({ type: "spki", format: "pem" }).toString(),
});

/**
 * Exportacao completa.
 *
 * A regra que esta rota existe para cumprir: os dados sao do cliente, e nenhum
 * estado de licenca pode impedi-lo de leva-los embora. Os casos aqui provam as
 * duas metades disso - que a exportacao traz tudo, e que ela nao traz o que
 * transformaria o arquivo numa arma contra quem o gerou.
 */
describe("exportacao de dados", () => {
  let h: Harness;

  beforeAll(async () => {
    h = await createHarness({ publicKeys: PUBLIC_KEYS });
  });
  afterAll(() => h.close());
  beforeEach(() => h.reset());

  async function entrar(role: "owner" | "admin" | "manager" | "viewer" = "admin") {
    const user = await seedUser(h.db, { role });
    const { body } = await request(h.app.getHttpServer())
      .post(`${api}/auth/login`)
      .send({ email: user.email, password: user.password })
      .expect(200);
    return { user, auth: `Bearer ${body.accessToken}` };
  }

  /** As linhas do NDJSON, ja separadas do manifesto. */
  function analisar(texto: string): {
    manifesto: Record<string, unknown>;
    registros: { tabela: string; linha: Record<string, unknown> }[];
  } {
    const linhas = texto.trim().split("\n").filter(Boolean);
    return {
      manifesto: JSON.parse(linhas[0]!) as Record<string, unknown>,
      registros: linhas
        .slice(1)
        .map((l) => JSON.parse(l) as { tabela: string; linha: Record<string, unknown> }),
    };
  }

  it("traz os dados da empresa, uma linha JSON por registro", async () => {
    const { auth, user } = await entrar();
    await withTenantTransaction(h.db, user.companyId, (tx) =>
      tx.insert(branches).values({ companyId: user.companyId, code: "001", name: "Matriz" }),
    );

    const res = await request(h.app.getHttpServer())
      .get(`${api}/export`)
      .set("Authorization", auth)
      .expect(200);

    const { manifesto, registros } = analisar(res.text);
    expect(manifesto.formato).toBe("nexora-export-ndjson-1");
    expect(registros.some((r) => r.tabela === "companies")).toBe(true);
    expect(registros.some((r) => r.tabela === "branches" && r.linha.code === "001")).toBe(true);
    // Sem `users`, a exportacao diria quem fez o que sem dizer quem sao as
    // pessoas - e `users` nao tem `company_id`, entao precisa do vinculo.
    expect(registros.some((r) => r.tabela === "users" && r.linha.email === user.email)).toBe(true);
  });

  it("NUNCA exporta hash de senha nem nonce de sessao", async () => {
    const { auth } = await entrar();

    const res = await request(h.app.getHttpServer())
      .get(`${api}/export`)
      .set("Authorization", auth)
      .expect(200);

    // Hash de senha num arquivo exportado e um alvo de quebra offline entregue
    // de bandeja: quem receber o arquivo passa a poder tentar as senhas de
    // todos os usuarios, para sempre, sem limite e sem ninguem perceber.
    expect(res.text).not.toContain("password_hash");
    expect(res.text).not.toContain("session_nonce");
    expect(res.text).not.toContain("$argon2");

    const { registros } = analisar(res.text);
    const usuario = registros.find((r) => r.tabela === "users");
    expect(usuario).toBeDefined();
    expect(Object.keys(usuario!.linha)).not.toContain("password_hash");
  });

  it("nao exporta token de sessao nem pedido de recuperacao", async () => {
    const { auth } = await entrar();
    const res = await request(h.app.getHttpServer())
      .get(`${api}/export`)
      .set("Authorization", auth)
      .expect(200);

    const { registros } = analisar(res.text);
    const tabelas = new Set(registros.map((r) => r.tabela));
    // Sao credenciais em transito, e nao dado de negocio: exporta-las seria
    // exportar a capacidade de entrar como qualquer pessoa.
    expect(tabelas.has("refresh_tokens")).toBe(false);
    expect(tabelas.has("password_reset_tokens")).toBe(false);
  });

  it("traz apenas a empresa do contexto", async () => {
    const a = await entrar();
    const b = await seedUser(h.db); // outra empresa

    const res = await request(h.app.getHttpServer())
      .get(`${api}/export`)
      .set("Authorization", a.auth)
      .expect(200);

    // Exportacao e leitura em massa: se o escopo escapar aqui, escapa com
    // tudo de uma vez.
    expect(res.text).not.toContain(b.companyId);
    expect(res.text).not.toContain(b.email);
  });

  it("funciona com a licenca VENCIDA - e a regra que a rota existe para cumprir", async () => {
    const { auth } = await entrar("owner");

    const vencida = signLicense(
      {
        license_id: "LIC-VENCIDA",
        installation_id: h.license.code,
        customer: { name: "Cliente", document: "1" },
        edition: "business",
        billing_model: "subscription",
        modules: [],
        limits: { users: 10, companies: 1, branches: 5 },
        features: {},
        engine: "*",
        issued_at: "2020-01-01T00:00:00Z",
        valid_until: "2020-06-01T00:00:00Z",
        grace_days: 30,
        key_id: KEY_ID,
      },
      par.privateKey,
      KEY_ID,
    );
    await request(h.app.getHttpServer())
      .post(`${api}/license/apply`)
      .set("Authorization", auth)
      .send({ license: vencida })
      .expect(200);

    // Somente leitura por licenca vencida e exatamente a instalacao em que
    // alguem precisa levar os dados embora. Impedir aqui seria manter os dados
    // do cliente como refem.
    const res = await request(h.app.getHttpServer())
      .get(`${api}/export`)
      .set("Authorization", auth)
      .expect(200);
    expect(res.text).toContain("nexora-export-ndjson-1");
  });

  it("exige a permissao de exportar", async () => {
    const { auth } = await entrar("manager");
    // E a base inteira num arquivo, inclusive o que este papel nao alcanca
    // pela tela.
    await request(h.app.getHttpServer())
      .get(`${api}/export`)
      .set("Authorization", auth)
      .expect(403);
  });
});
