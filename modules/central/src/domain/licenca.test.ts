import { describe, expect, it } from "vitest";
import {
  montarLicenca,
  situacaoDaCobranca,
  situacaoDaInstalacao,
  somarMeses,
  type PedidoDeLicenca,
} from "./licenca.js";

const d = (iso: string) => new Date(iso);

describe("somarMeses", () => {
  it("31 de janeiro + 1 mes e o fim de fevereiro, e nao 3 de marco", () => {
    expect(somarMeses(d("2026-01-31T12:00:00Z"), 1).toISOString()).toBe("2026-02-28T12:00:00.000Z");
    expect(somarMeses(d("2028-01-31T12:00:00Z"), 1).toISOString()).toBe("2028-02-29T12:00:00.000Z");
  });

  it("atravessa o ano", () => {
    expect(somarMeses(d("2026-11-15T00:00:00Z"), 3).toISOString()).toBe("2027-02-15T00:00:00.000Z");
  });

  it("recusa meses que nao sao inteiros, em vez de produzir Invalid Date", () => {
    expect(() => somarMeses(d("2026-01-01T00:00:00Z"), Number.NaN)).toThrow(/inteiro/);
    expect(() => somarMeses(d("2026-01-01T00:00:00Z"), 1.5)).toThrow(/inteiro/);
  });
});

const base: PedidoDeLicenca = {
  plano: {
    edition: "professional",
    billingModel: "subscription",
    modules: ["registry"],
    maxUsers: 3,
    maxBranches: 1,
    maxCompanies: 1,
    termMonths: 12,
    graceDays: 15,
  },
  codigoDaInstalacao: "NXR-2XCW-5X10-2FDC",
  cliente: { name: "Loja", document: "1" },
  anterior: null,
  licenseId: "LIC-1",
  keyId: "nxr-teste-a",
  agora: d("2026-03-10T15:00:00Z"),
};

describe("montarLicenca", () => {
  it("assinatura nova vale ate o fim do dia, um prazo depois de hoje", () => {
    const l = montarLicenca(base);
    expect(l.valid_until).toBe("2027-03-10T23:59:59.000Z");
    expect(l.grace_days).toBe(15);
    expect(l.engine).toBe("*");
  });

  it("renovacao vencida ha tempo conta de hoje, e nao nasce vencida", () => {
    const l = montarLicenca({
      ...base,
      anterior: {
        billingModel: "subscription",
        validUntil: d("2025-01-01T00:00:00Z"),
        perpetualSince: null,
        maintenanceUntil: null,
      },
    });
    expect(l.valid_until).toBe("2027-03-10T23:59:59.000Z");
  });

  it("perpetua so no topo, mesmo que o plano tenha escapado do cadastro", () => {
    expect(() =>
      montarLicenca({ ...base, plano: { ...base.plano, billingModel: "perpetual" } }),
    ).toThrow(/business ou enterprise/);
  });

  it("trocar de assinatura para perpetua comeca o direito hoje", () => {
    const l = montarLicenca({
      ...base,
      plano: { ...base.plano, billingModel: "perpetual", edition: "enterprise" },
      anterior: {
        billingModel: "subscription",
        validUntil: d("2027-01-01T00:00:00Z"),
        perpetualSince: null,
        maintenanceUntil: null,
      },
    });
    expect(l.perpetual_since).toBe("2026-03-10T15:00:00.000Z");
    expect(l.maintenance_until).toBe("2027-03-10T23:59:59.000Z");
    expect(l).not.toHaveProperty("valid_until");
  });
});

describe("situacoes", () => {
  const agora = d("2026-03-10T00:00:00Z");
  const sub = (validUntil: string, graceDays = 10) => ({
    billingModel: "subscription" as const,
    validUntil: d(validUntil),
    perpetualSince: null,
    maintenanceUntil: null,
    graceDays,
  });

  it("instalacao", () => {
    expect(situacaoDaInstalacao(null, agora)).toBe("unlicensed");
    expect(situacaoDaInstalacao(sub("2026-12-01T00:00:00Z"), agora)).toBe("active");
    expect(situacaoDaInstalacao(sub("2026-03-20T00:00:00Z"), agora)).toBe("expiring");
    expect(situacaoDaInstalacao(sub("2026-03-05T00:00:00Z"), agora)).toBe("grace");
    expect(situacaoDaInstalacao(sub("2026-02-01T00:00:00Z"), agora)).toBe("expired");
    expect(
      situacaoDaInstalacao(
        {
          billingModel: "perpetual",
          validUntil: null,
          perpetualSince: agora,
          maintenanceUntil: agora,
        },
        agora,
      ),
    ).toBe("perpetual");
  });

  it("cobranca", () => {
    const c = { paidOn: null, canceledAt: null, dueDate: "2026-03-09" };
    expect(situacaoDaCobranca(c, "2026-03-10")).toBe("overdue");
    expect(situacaoDaCobranca({ ...c, dueDate: "2026-03-10" }, "2026-03-10")).toBe("open");
    expect(situacaoDaCobranca({ ...c, paidOn: "2026-03-01" }, "2026-03-10")).toBe("paid");
    expect(situacaoDaCobranca({ ...c, canceledAt: agora }, "2026-03-10")).toBe("canceled");
  });
});
