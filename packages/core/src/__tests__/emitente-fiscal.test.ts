import { sql } from "drizzle-orm";
import { uuidv7 } from "uuidv7";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Database } from "../persistence/db.js";
import { branches, companies } from "../tenancy/schema.js";
import { adminDatabase, closeTestDatabases, truncateAll } from "./support.js";

/**
 * O EMITENTE, e o que o banco recusa por definicao.
 *
 * A nota fiscal e recusada pela SEFAZ, e a recusa chega como codigo numerico,
 * depois da venda concluida, com o cliente esperando o papel. Tudo o que puder
 * ser recusado ANTES - na hora do cadastro, com a frase certa - economiza esse
 * caminho inteiro.
 *
 * Nada aqui e obrigatorio: quem nao emite nota cadastra filial sem endereco. O
 * que o banco garante e que o valor PRESENTE tem a forma que o XML aceita.
 */
describe("os dados do emitente", () => {
  let admin: Database;
  let acme: string;

  beforeAll(async () => {
    admin = await adminDatabase();
  });
  afterAll(closeTestDatabases);

  beforeEach(async () => {
    await truncateAll(admin);
    const [empresa] = await admin
      .insert(companies)
      .values({ legalName: "Acme Ltda", document: "11111111000111" })
      .returning();
    acme = empresa!.id;
  });

  async function filial(extra: Record<string, unknown> = {}) {
    return admin
      .insert(branches)
      .values({ companyId: acme, code: "001", name: "Matriz", ...extra })
      .returning();
  }

  it("filial sem endereço nenhum é aceita: quem não emite nota também cadastra", async () => {
    // Um `NOT NULL` aqui quebraria o cadastro de toda instalacao que ainda nao
    // chegou na Fase 11 - e a Fase 1 e a que faz a empresa existir.
    const [criada] = await filial();
    expect(criada!.state).toBeNull();
    expect(criada!.cityCode).toBeNull();
  });

  it("aceita o emitente completo", async () => {
    const [criada] = await filial({
      stateRegistration: "110042490114",
      cnae: "4712100",
      zipCode: "01310100",
      street: "Avenida Paulista",
      number: "1000",
      district: "Bela Vista",
      cityCode: "3550308",
      city: "São Paulo",
      state: "SP",
    });
    expect(criada!.cityCode).toBe("3550308");
    expect(criada!.state).toBe("SP");
  });

  describe("o que o banco recusa", () => {
    it("UF que não existe, e UF em minúsculas", async () => {
      // "sp" entraria e o XML sairia com a UF que a SEFAZ recusa - e a recusa
      // chega como codigo numerico, longe da causa.
      await expect(filial({ state: "sp" })).rejects.toThrow();
      await expect(filial({ state: "XX" })).rejects.toThrow();
    });

    it("CEP que não são oito dígitos", async () => {
      await expect(filial({ zipCode: "01310-100" })).rejects.toThrow();
      await expect(filial({ zipCode: "1310100" })).rejects.toThrow();
    });

    it("código de município fora do formato do IBGE", async () => {
      // Sete digitos, sempre. Seis e o codigo antigo, e o XML recusa.
      await expect(filial({ cityCode: "355030" })).rejects.toThrow();
      await expect(filial({ cityCode: "São Paulo" })).rejects.toThrow();
    });

    it("CNAE que não são sete dígitos", async () => {
      await expect(filial({ cnae: "4712-1/00" })).rejects.toThrow();
    });

    it("regime tributário fora dos códigos da NF-e", async () => {
      // Os codigos sao os do campo `CRT`. Um enum proprio precisaria ser
      // traduzido na emissao, e a traducao e mais um lugar para errar.
      await expect(
        admin.execute(sql`UPDATE companies SET tax_regime = 'simples' WHERE id = ${acme}`),
      ).rejects.toThrow();
      await expect(
        admin.execute(sql`UPDATE companies SET tax_regime = '5' WHERE id = ${acme}`),
      ).rejects.toThrow();
    });
  });

  it("aceita os quatro regimes que a NF-e conhece", async () => {
    for (const crt of ["1", "2", "3", "4"]) {
      await admin.execute(sql`UPDATE companies SET tax_regime = ${crt} WHERE id = ${acme}`);
    }
    const { rows } = await admin.execute<{ tax_regime: string }>(
      sql`SELECT tax_regime FROM companies WHERE id = ${acme}`,
    );
    expect(rows[0]!.tax_regime).toBe("4");
  });

  it("`ISENTO` é inscrição estadual legítima", async () => {
    // Por isso a coluna e texto: guardar numero recusaria o caso mais comum do
    // pequeno varejo, e o cadastro nao teria como registrar a verdade.
    const [criada] = await filial({ stateRegistration: "ISENTO" });
    expect(criada!.stateRegistration).toBe("ISENTO");
  });

  it("o id da filial é único por empresa, e o uuid não se repete entre elas", async () => {
    const naoUsado = uuidv7();
    expect(naoUsado).toMatch(/^[0-9a-f-]{36}$/);
    const [uma] = await filial({ code: "001" });
    const [outra] = await filial({ code: "002" });
    expect(uma!.id).not.toBe(outra!.id);
  });
});
