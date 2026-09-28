import { createServer, type Server } from "node:http";
import { AddressInfo } from "node:net";
import { generateKeyPairSync } from "node:crypto";
import { signLicense } from "@nexora/core";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { HeartbeatService } from "../licensing/heartbeat.service";
import { createHarness, seedUser, type Harness } from "./app.harness";

const par = generateKeyPairSync("ed25519");
const KEY_ID = "teste-hb";
const PUBLIC_KEYS = JSON.stringify({
  [KEY_ID]: par.publicKey.export({ type: "spki", format: "pem" }).toString(),
});

/** Servidor de licenciamento de mentira, com comportamento programavel. */
interface Fake {
  /** Nao e `readonly`: so passa a valer depois de o servidor escolher a porta. */
  url: string;
  recebido: unknown[];
  /**
   * `hang` nunca responde (exercita o tempo limite); `destroy` derruba a conexao
   * (simula o servidor fora do ar SEM trocar a porta - a URL e lida uma vez, na
   * construcao da aplicacao, entao fechar o servidor de verdade quebraria todos
   * os casos seguintes em vez de apenas este).
   */
  responder: (corpo: unknown) => { status: number; body: unknown } | "hang" | "destroy";
  close(): Promise<void>;
}

async function servidorFalso(): Promise<Fake> {
  const fake: Fake = {
    url: "",
    recebido: [],
    responder: () => ({ status: 200, body: {} }),
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
      }),
  };

  const server: Server = createServer((req, res) => {
    const pedacos: Buffer[] = [];
    req.on("data", (c: Buffer) => pedacos.push(c));
    req.on("end", () => {
      const corpo: unknown = JSON.parse(Buffer.concat(pedacos).toString("utf8"));
      fake.recebido.push(corpo);
      const resposta = fake.responder(corpo);
      if (resposta === "hang") return;
      if (resposta === "destroy") {
        req.socket.destroy();
        return;
      }
      res.writeHead(resposta.status, { "content-type": "application/json" });
      res.end(JSON.stringify(resposta.body));
    });
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  fake.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return fake;
}

describe("heartbeat de licenciamento", () => {
  let h: Harness;
  let fake: Fake;
  let heartbeat: HeartbeatService;

  beforeAll(async () => {
    fake = await servidorFalso();
    process.env.LICENSING_SERVER_URL = fake.url;
    h = await createHarness({ publicKeys: PUBLIC_KEYS });
    heartbeat = h.app.get(HeartbeatService);
  });

  afterAll(async () => {
    delete process.env.LICENSING_SERVER_URL;
    await h.close();
    await fake.close();
  });

  beforeEach(async () => {
    await h.reset();
    fake.recebido = [];
    fake.responder = () => ({ status: 200, body: {} });
  });

  function payloadLicenca(over: Record<string, unknown> = {}): Record<string, unknown> {
    return {
      license_id: "LIC-HB-1",
      installation_id: h.license.code,
      customer: { name: "Cliente", document: "12.345.678/0001-90" },
      billing_model: "subscription",
      edition: "professional",
      modules: ["registry"],
      limits: { users: 10, companies: 1, branches: 3 },
      features: {},
      engine: "*",
      issued_at: "2026-01-01T00:00:00Z",
      valid_until: "2099-12-31T23:59:59Z",
      grace_days: 30,
      ...over,
    };
  }

  it("envia e o servidor recebe", async () => {
    expect(await heartbeat.beat()).toBe("sent");
    expect(fake.recebido).toHaveLength(1);
  });

  describe("o que sai do ambiente do cliente", () => {
    it("e minimo: identificacao, versao, contagem e modulos - nada mais", async () => {
      // O cliente tem direito de ver exatamente isto. Um campo novo aqui e uma
      // decisao de privacidade, nao um detalhe - por isso o conjunto de chaves e
      // afirmado por igualdade, e nao por "contem".
      await seedUser(h.db);
      const payload = await heartbeat.payload();

      expect(Object.keys(payload).sort()).toEqual([
        "active_users",
        "installation_id",
        "license_id",
        "modules",
        "state",
        "version",
      ]);
    });

    it("a contagem de usuarios e um NUMERO, nunca uma lista", async () => {
      await seedUser(h.db);
      await seedUser(h.db);
      const payload = await heartbeat.payload();
      expect(payload.active_users).toBe(2);
      expect(JSON.stringify(payload)).not.toContain("@");
    });

    it("nao vaza nome nem documento do cliente final", async () => {
      const user = await seedUser(h.db);
      const enviado = JSON.stringify(await heartbeat.payload());
      expect(enviado).not.toContain(user.email);
      expect(enviado).not.toContain(user.userId);
    });
  });

  describe("tolerancia a falha", () => {
    it("servidor fora do ar nao lanca nem degrada", async () => {
      fake.responder = () => "destroy";
      expect(await heartbeat.beat()).toBe("failed");

      // A operacao segue: o estado da licenca nao mudou por causa da rede. E o
      // compromisso do LICENSING.md 5 - erro de rede nunca degrada operacao.
      expect(h.license.capabilities().canWrite).toBe(true);
    });

    it("erro do servidor nao lanca", async () => {
      fake.responder = () => ({ status: 500, body: { erro: "interno" } });
      expect(await heartbeat.beat()).toBe("failed");
    });

    it("resposta ilegivel nao lanca", async () => {
      fake.responder = () => ({ status: 200, body: "nao e o esperado" });
      await expect(heartbeat.beat()).resolves.toBeTypeOf("string");
    });

    it("servidor que nao responde nao segura a aplicacao para sempre", async () => {
      // Tempo limite curto: ninguem espera pelo servidor do fabricante.
      fake.responder = () => "hang";
      const comecou = Date.now();
      expect(await heartbeat.beat()).toBe("failed");
      expect(Date.now() - comecou).toBeLessThan(15_000);
    }, 20_000);
  });

  describe("renovacao automatica", () => {
    it("aplica a licenca que o servidor devolve", async () => {
      fake.responder = () => ({
        status: 200,
        body: { license: signLicense(payloadLicenca(), par.privateKey, KEY_ID) },
      });

      expect(await heartbeat.beat()).toBe("renewed");
      expect(h.license.active?.license_id).toBe("LIC-HB-1");
    });

    it("RECUSA licenca do servidor assinada por chave desconhecida", async () => {
      // O canal remoto e o mais atacavel dos tres: quem controla a rede entre o
      // cliente e o fabricante poderia injetar uma licenca. A resposta de um
      // servidor nao vale mais que um arquivo - passa pela mesma assinatura.
      const outro = generateKeyPairSync("ed25519");
      fake.responder = () => ({
        status: 200,
        body: { license: signLicense(payloadLicenca(), outro.privateKey, KEY_ID) },
      });

      expect(await heartbeat.beat()).toBe("sent");
      expect(h.license.active).toBeNull();
    });

    it("RECUSA licenca emitida para outra instalacao", async () => {
      fake.responder = () => ({
        status: 200,
        body: {
          license: signLicense(
            payloadLicenca({ installation_id: "NXR-0000-0000-0000" }),
            par.privateKey,
            KEY_ID,
          ),
        },
      });

      expect(await heartbeat.beat()).toBe("sent");
      expect(h.license.active).toBeNull();
    });

    /** Uma licenca assinada pela chave CERTA, devolvida pelo servidor. */
    function servidorDevolve(payload: Record<string, unknown>): void {
      fake.responder = () => ({
        status: 200,
        body: { license: signLicense(payload, par.privateKey, KEY_ID) },
      });
    }

    const PERPETUA = {
      license_id: "LIC-HB-PERP",
      billing_model: "perpetual",
      edition: "business",
      valid_until: undefined,
      grace_days: undefined,
      perpetual_since: "2026-01-01T00:00:00Z",
      maintenance_until: "2099-12-31T23:59:59Z",
    };

    it("NUNCA troca a perpétua por uma assinatura vencida", async () => {
      // A trava remota que o produto promete nao existir: assinatura valida,
      // instalacao certa, emitida depois - e a escrita do cliente pararia.
      servidorDevolve(payloadLicenca(PERPETUA));
      expect(await heartbeat.beat()).toBe("renewed");
      expect(h.license.capabilities().canWrite).toBe(true);

      servidorDevolve(
        payloadLicenca({
          license_id: "LIC-HB-VENCIDA",
          issued_at: "2026-06-01T00:00:00Z",
          valid_until: "2020-01-01T00:00:00Z",
          grace_days: 0,
        }),
      );
      expect(await heartbeat.beat()).toBe("sent");
      expect(h.license.active?.license_id).toBe("LIC-HB-PERP");
      expect(h.license.capabilities().canWrite).toBe(true);
    });

    it("a resposta antiga repetida não volta a valer", async () => {
      servidorDevolve(
        payloadLicenca({ license_id: "LIC-HB-NOVA", issued_at: "2026-06-01T00:00:00Z" }),
      );
      expect(await heartbeat.beat()).toBe("renewed");

      // A de janeiro, guardada por alguem e reenviada.
      servidorDevolve(payloadLicenca({ license_id: "LIC-HB-VELHA" }));
      expect(await heartbeat.beat()).toBe("sent");
      expect(h.license.active?.license_id).toBe("LIC-HB-NOVA");
    });

    it("a renovação que amplia continua sendo aplicada sozinha", async () => {
      servidorDevolve(payloadLicenca());
      expect(await heartbeat.beat()).toBe("renewed");
      servidorDevolve(
        payloadLicenca({
          license_id: "LIC-HB-2",
          issued_at: "2026-06-01T00:00:00Z",
          modules: ["registry", "inventory"],
        }),
      );
      expect(await heartbeat.beat()).toBe("renewed");
      expect(h.license.active?.license_id).toBe("LIC-HB-2");
    });
  });
});

describe("heartbeat desligado", () => {
  let h: Harness;

  beforeAll(async () => {
    delete process.env.LICENSING_SERVER_URL;
    h = await createHarness({ publicKeys: PUBLIC_KEYS });
  });
  afterAll(() => h.close());

  it("sem servidor configurado, nao existe - e isso e um cenario vendido", async () => {
    // Operar 100% offline e contratado, especialmente com licenca perpetua.
    const heartbeat = h.app.get(HeartbeatService);
    expect(heartbeat.enabled).toBe(false);
    expect(await heartbeat.beat()).toBe("disabled");
    heartbeat.start(); // nao agenda nada, e nao lanca
  });
});
