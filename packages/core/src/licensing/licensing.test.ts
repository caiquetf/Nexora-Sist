import { generateKeyPairSync } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  canInstallRelease,
  generateInstallationCode,
  isInstallationCode,
  normalizeInstallationCode,
  publicKeyRing,
  renovacaoAmplia,
  resolveCapabilities,
  signLicense,
  verifyLicense,
  type License,
} from "./index.js";

const par = generateKeyPairSync("ed25519");
const outroPar = generateKeyPairSync("ed25519");
const KEY_ID = "nxr-2026-a";
const ring = publicKeyRing({
  [KEY_ID]: par.publicKey.export({ type: "spki", format: "pem" }).toString(),
});

const INSTALACAO = "NXR-7K2M-9PQ4-XR8T";
const ENGINE = "1.4.2";

function assinatura(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    license_id: "LIC-2026-000173",
    installation_id: INSTALACAO,
    customer: { name: "Empresa XYZ Ltda", document: "12.345.678/0001-90" },
    billing_model: "subscription",
    edition: "professional",
    modules: ["registry", "inventory", "sales"],
    limits: { users: 10, companies: 1, branches: 3 },
    features: { api_access: true, advanced_reports: false },
    engine: ">=1.0.0 <2.0.0",
    issued_at: "2026-01-01T00:00:00Z",
    valid_until: "2026-12-31T23:59:59Z",
    grace_days: 30,
    ...over,
  };
}

function perpetua(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    license_id: "LIC-2026-000174",
    installation_id: INSTALACAO,
    customer: { name: "Industria ABC S/A", document: "98.765.432/0001-10" },
    billing_model: "perpetual",
    edition: "business",
    modules: ["registry", "inventory", "sales", "finance"],
    limits: { users: 30, companies: 3, branches: 10 },
    features: { api_access: true, advanced_reports: true },
    engine: ">=1.0.0 <2.0.0",
    issued_at: "2026-01-01T00:00:00Z",
    perpetual_since: "2026-01-01T00:00:00Z",
    maintenance_until: "2026-12-31T23:59:59Z",
    ...over,
  };
}

function licencaDe(payload: Record<string, unknown>): License {
  const resultado = verifyLicense(signLicense(payload, par.privateKey, KEY_ID), ring);
  if (!resultado.ok) throw new Error(`payload de teste invalido: ${resultado.reason}`);
  return resultado.license;
}

const em = (iso: string): Date => new Date(iso);
const capacidades = (license: License | null, now: Date) =>
  resolveCapabilities({ license, installationCode: INSTALACAO, engineVersion: ENGINE, now });

describe("identidade da instalacao", () => {
  it("gera codigo no formato NXR-XXXX-XXXX-XXXX", () => {
    for (let i = 0; i < 50; i++) {
      expect(isInstallationCode(generateInstallationCode())).toBe(true);
    }
  });

  it("nao usa I, L, O nem U", () => {
    // O codigo e ditado por telefone e digitado a mao no suporte: I/1 e O/0 se
    // confundem escritos.
    const amostra = Array.from({ length: 200 }, generateInstallationCode).join("");
    expect(amostra).not.toMatch(/[ILOU]/);
  });

  it("gera codigos distintos", () => {
    const codigos = new Set(Array.from({ length: 500 }, generateInstallationCode));
    expect(codigos.size).toBe(500);
  });

  it("normaliza o que a pessoa digitou", () => {
    expect(normalizeInstallationCode("  nxr-7k2m-9pq4-xr8t ")).toBe(INSTALACAO);
  });
});

describe("envelope assinado", () => {
  it("assina e verifica de volta", () => {
    const resultado = verifyLicense(signLicense(assinatura(), par.privateKey, KEY_ID), ring);
    expect(resultado.ok).toBe(true);
    if (resultado.ok) {
      expect(resultado.license.license_id).toBe("LIC-2026-000173");
      // Datas chegam como Date, nao string: quem decide estado nunca faz parse.
      expect(resultado.license.issued_at).toBeInstanceOf(Date);
    }
  });

  it("recusa payload adulterado", () => {
    // O ponto do sistema todo: sem a chave privada, nao ha como mudar um campo.
    const envelope = signLicense(assinatura({ edition: "starter" }), par.privateKey, KEY_ID);
    const [segmento, assinaturaB64] = envelope.split(".") as [string, string];
    const alterado = JSON.parse(Buffer.from(segmento, "base64url").toString("utf8")) as Record<
      string,
      unknown
    >;
    alterado.edition = "enterprise";
    alterado.limits = { users: null, companies: null, branches: null };
    const forjado = `${Buffer.from(JSON.stringify(alterado), "utf8").toString(
      "base64url",
    )}.${assinaturaB64}`;

    const resultado = verifyLicense(forjado, ring);
    expect(resultado.ok).toBe(false);
    if (!resultado.ok) expect(resultado.reason).toBe("bad_signature");
  });

  it("recusa assinatura de outra chave", () => {
    const resultado = verifyLicense(signLicense(assinatura(), outroPar.privateKey, KEY_ID), ring);
    expect(resultado.ok).toBe(false);
    if (!resultado.ok) expect(resultado.reason).toBe("bad_signature");
  });

  it("recusa key_id desconhecido em vez de tentar todas as chaves", () => {
    // Tentar todas seria conveniente e transformaria a rotacao de chave num
    // mecanismo de adivinhacao.
    const resultado = verifyLicense(signLicense(assinatura(), par.privateKey, "nao-existe"), ring);
    expect(resultado.ok).toBe(false);
    if (!resultado.ok) expect(resultado.reason).toBe("unknown_key");
  });

  it("aceita licenca assinada por uma chave ROTACIONADA", () => {
    // Trocar a chave de assinatura nao pode invalidar licenca ja emitida nem
    // exigir atualizacao simultanea de todos os clientes.
    const duas = publicKeyRing({
      [KEY_ID]: par.publicKey.export({ type: "spki", format: "pem" }).toString(),
      "nxr-2027-b": outroPar.publicKey.export({ type: "spki", format: "pem" }).toString(),
    });
    const antiga = verifyLicense(signLicense(assinatura(), par.privateKey, KEY_ID), duas);
    const nova = verifyLicense(signLicense(assinatura(), outroPar.privateKey, "nxr-2027-b"), duas);
    expect(antiga.ok).toBe(true);
    expect(nova.ok).toBe(true);
  });

  it("recusa envelope malformado, sem lancar", () => {
    for (const entrada of ["", ".", "abc", "a.b.c", "naoBase64.###"]) {
      expect(verifyLicense(entrada, ring).ok).toBe(false);
    }
  });

  it("recusa payload que assina mas nao respeita o formato", () => {
    const resultado = verifyLicense(
      signLicense(assinatura({ installation_id: "instalacao-qualquer" }), par.privateKey, KEY_ID),
      ring,
    );
    expect(resultado.ok).toBe(false);
    if (!resultado.ok) expect(resultado.reason).toBe("payload_invalid");
  });
});

describe("estado: sem licenca e incompativel", () => {
  it("sem licenca suspende escrita e PRESERVA leitura", () => {
    const c = capacidades(null, em("2026-06-01T00:00:00Z"));
    expect(c.state).toBe("no_license");
    expect(c.canWrite).toBe(false);
    expect(c.licensedModules.size).toBe(0);
    expect(c.warning?.kind).toBe("no_license");
  });

  it("licenca de OUTRA instalacao nao vale nesta", () => {
    const c = capacidades(
      licencaDe(assinatura({ installation_id: "NXR-0000-0000-0000" })),
      em("2026-06-01T00:00:00Z"),
    );
    expect(c.state).toBe("no_license");
    expect(c.warning?.message).toContain("NXR-0000-0000-0000");
  });

  it("licenca que nao da direito a esta versao do kernel e INCOMPATIVEL", () => {
    const c = resolveCapabilities({
      license: licencaDe(assinatura()),
      installationCode: INSTALACAO,
      engineVersion: "2.0.0",
      now: em("2026-06-01T00:00:00Z"),
    });
    expect(c.state).toBe("incompatible");
    expect(c.canWrite).toBe(false);
  });
});

describe("estado: assinatura degrada em tres estagios", () => {
  const lic = () => licencaDe(assinatura());

  it("ATIVA antes do vencimento", () => {
    const c = capacidades(lic(), em("2026-06-01T00:00:00Z"));
    expect(c.state).toBe("active");
    expect([c.canWrite, c.canConfigure, c.advancedReports]).toEqual([true, true, true]);
    expect(c.warning).toBeNull();
  });

  it("avisa 30, 15, 7 e 1 dia antes, sem afetar a operacao", () => {
    for (const dias of [30, 15, 7, 1]) {
      const quando = new Date(em("2026-12-31T23:59:59Z").getTime() - dias * 86_400_000 + 1000);
      const c = capacidades(lic(), quando);
      expect(c.state).toBe("active");
      expect(c.warning?.kind).toBe("expiring");
      expect(c.warning?.operationAffected).toBe(false);
      expect(c.canWrite).toBe(true);
    }
  });

  it("CARENCIA: tudo funciona, com aviso", () => {
    const c = capacidades(lic(), em("2027-01-15T00:00:00Z"));
    expect(c.state).toBe("grace");
    expect([c.canWrite, c.canConfigure, c.advancedReports]).toEqual([true, true, true]);
    expect(c.warning?.kind).toBe("grace");
  });

  it("RESTRITO: operacao diaria segue, configuracao e relatorio avancado nao", () => {
    const c = capacidades(lic(), em("2027-02-15T00:00:00Z"));
    expect(c.state).toBe("restricted");
    expect(c.canWrite).toBe(true);
    expect(c.canConfigure).toBe(false);
    expect(c.advancedReports).toBe(false);
  });

  it("SOMENTE LEITURA: sem escrita, e nenhum dado deixa de ser legivel", () => {
    const c = capacidades(lic(), em("2027-06-01T00:00:00Z"));
    expect(c.state).toBe("read_only");
    expect(c.canWrite).toBe(false);
    // Os modulos contratados continuam conhecidos: o que o cliente ja gravou
    // segue legivel e exportavel, e reativar restaura tudo.
    expect(c.licensedModules.has("sales")).toBe(true);
  });

  it("respeita a carencia CONTRATADA, e nao 30 dias fixos", () => {
    const longa = licencaDe(assinatura({ grace_days: 60 }));
    // No 45o dia, uma carencia de 60 ainda esta em carencia.
    expect(capacidades(longa, em("2027-02-14T00:00:00Z")).state).toBe("grace");
  });
});

describe("estado: perpetua NUNCA degrada", () => {
  // A regra mais facil de quebrar por descuido numa refatoracao futura, e a que
  // custa mais caro: bloquear uma licenca perpetua e quebra de contrato.
  const lic = () => licencaDe(perpetua());

  it("ATIVA com manutencao em dia", () => {
    const c = capacidades(lic(), em("2026-06-01T00:00:00Z"));
    expect(c.state).toBe("active");
    expect(c.canUpdate).toBe(true);
    expect(c.warning).toBeNull();
  });

  it("manutencao VENCIDA nao altera NADA na operacao", () => {
    const c = capacidades(lic(), em("2027-06-01T00:00:00Z"));
    expect(c.state).toBe("active");
    expect(c.canWrite).toBe(true);
    expect(c.canConfigure).toBe(true);
    expect(c.advancedReports).toBe(true);
    // O unico direito que se perde:
    expect(c.canUpdate).toBe(false);
    expect(c.warning?.kind).toBe("maintenance_expired");
    expect(c.warning?.operationAffected).toBe(false);
  });

  it("segue plenamente funcional DEZ ANOS depois do fim da manutencao", () => {
    const c = capacidades(lic(), em("2037-06-01T00:00:00Z"));
    expect(c.state).toBe("active");
    expect([c.canWrite, c.canConfigure, c.advancedReports]).toEqual([true, true, true]);
  });

  it("nunca entra em carencia, restrito nem somente leitura", () => {
    // Varre dez anos: nenhum instante produz um estado degradado.
    for (let ano = 2026; ano <= 2036; ano++) {
      for (const mes of ["01", "04", "07", "10"]) {
        const c = capacidades(lic(), em(`${ano}-${mes}-15T00:00:00Z`));
        expect(c.state).toBe("active");
        expect(c.canWrite).toBe(true);
      }
    }
  });

  it("o aviso de manutencao a vencer diz que a operacao NAO sera afetada", () => {
    // Para nao induzir renovacao por medo (LICENSING.md 6.3 regra 5).
    const c = capacidades(lic(), em("2026-12-25T00:00:00Z"));
    expect(c.warning?.kind).toBe("maintenance_expiring");
    expect(c.warning?.operationAffected).toBe(false);
    expect(c.warning?.message).toContain("NÃO será afetada");
  });
});

describe("congelamento de versao", () => {
  const perp = () => licencaDe(perpetua());

  it("perpetua instala release publicada ATE o fim da manutencao", () => {
    const license = perp();
    const capabilities = capacidades(license, em("2030-01-01T00:00:00Z"));
    expect(
      canInstallRelease({
        capabilities,
        license,
        releasedAt: em("2026-11-01T00:00:00Z"),
        securityCritical: false,
      }),
    ).toBe(true);
  });

  it("perpetua recusa release publicada DEPOIS do fim da manutencao", () => {
    const license = perp();
    const capabilities = capacidades(license, em("2030-01-01T00:00:00Z"));
    expect(
      canInstallRelease({
        capabilities,
        license,
        releasedAt: em("2027-06-01T00:00:00Z"),
        securityCritical: false,
      }),
    ).toBe(false);
  });

  it("correcao de SEGURANCA instala em qualquer estado", () => {
    // Deixar um cliente exposto a vulnerabilidade conhecida por questao de
    // cobranca e indefensavel.
    for (const license of [perp(), licencaDe(assinatura()), null]) {
      const capabilities = capacidades(license, em("2037-01-01T00:00:00Z"));
      expect(
        canInstallRelease({
          capabilities,
          license,
          releasedAt: em("2037-01-01T00:00:00Z"),
          securityCritical: true,
        }),
      ).toBe(true);
    }
  });
});

describe("renovação automática: mantém ou amplia, nunca reduz", () => {
  // O heartbeat aplicava QUALQUER licenca assinada para a instalacao. A metade
  // adversaria abaixo tenta cada caminho de reducao; a primeira, que a
  // renovacao legitima continua passando.
  const depois = { issued_at: "2026-06-01T00:00:00Z" };
  const amplia = (atual: Record<string, unknown>, nova: Record<string, unknown>) =>
    renovacaoAmplia(licencaDe(atual), licencaDe(nova), ENGINE);

  it("a renovação legítima passa: assinatura estendida, perpétua com mais manutenção", () => {
    expect(
      amplia(assinatura(), assinatura({ ...depois, valid_until: "2027-12-31T23:59:59Z" })),
    ).toEqual({ ok: true });
    expect(
      amplia(perpetua(), perpetua({ ...depois, maintenance_until: "2027-12-31T23:59:59Z" })),
    ).toEqual({ ok: true });
    // Assinatura virando perpetua: o uso deixa de vencer, e isso amplia.
    expect(
      amplia(assinatura(), perpetua({ ...depois, modules: ["registry", "inventory", "sales"] })),
    ).toEqual({ ok: true });
    // Mais modulos, mais usuarios, ilimitado.
    expect(
      amplia(
        assinatura(),
        assinatura({
          ...depois,
          modules: ["registry", "inventory", "sales", "finance"],
          limits: { users: null, companies: 1, branches: 3 },
        }),
      ),
    ).toEqual({ ok: true });
  });

  it("a perpétua nunca vira assinatura pelo heartbeat", () => {
    const r = amplia(perpetua(), assinatura({ ...depois, edition: "business" }));
    expect(r.ok).toBe(false);
  });

  it("a resposta antiga repetida não volta a valer", () => {
    expect(amplia(assinatura(depois), assinatura()).ok).toBe(false);
    // Nem a MESMA, reenviada.
    expect(amplia(assinatura(), assinatura()).ok).toBe(false);
  });

  it("recusa cada forma de reduzir", () => {
    const reducoes: Record<string, unknown>[] = [
      { valid_until: "2026-06-30T00:00:00Z" },
      { grace_days: 5 },
      { edition: "starter" },
      { modules: ["registry", "inventory"] },
      { limits: { users: 5, companies: 1, branches: 3 } },
      { limits: { users: 10, companies: 1, branches: 2 } },
      { features: { api_access: false, advanced_reports: false } },
      { engine: ">=2.0.0 <3.0.0" },
    ];
    for (const reducao of reducoes) {
      expect(
        amplia(assinatura(), assinatura({ ...depois, ...reducao })).ok,
        JSON.stringify(reducao),
      ).toBe(false);
    }
    // Ilimitado so e mantido por ilimitado.
    const ilimitada = assinatura({ limits: { users: null, companies: 1, branches: 3 } });
    expect(
      amplia(
        ilimitada,
        assinatura({ ...depois, limits: { users: 999, companies: 1, branches: 3 } }),
      ).ok,
    ).toBe(false);
  });

  it("perpétua: não encurta a manutenção nem reescreve a data do direito", () => {
    expect(
      amplia(perpetua(), perpetua({ ...depois, maintenance_until: "2026-06-30T00:00:00Z" })).ok,
    ).toBe(false);
    expect(
      amplia(perpetua(), perpetua({ ...depois, perpetual_since: "2026-05-01T00:00:00Z" })).ok,
    ).toBe(false);
  });
});
