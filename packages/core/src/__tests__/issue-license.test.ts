import { execFile } from "node:child_process";
import { generateKeyPairSync } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { publicKeyRing, verifyLicense } from "../licensing/index.js";

const exec = promisify(execFile);
const ROOT = resolve(__dirname, "../../../..");
const EMISSOR = join(ROOT, "tools/licensing/issue-license.mjs");

const par = generateKeyPairSync("ed25519");
const KEY_ID = "nxr-teste";
const ring = publicKeyRing({
  [KEY_ID]: par.publicKey.export({ type: "spki", format: "pem" }).toString(),
});

const INSTALACAO = "NXR-7K2M-9PQ4-XR8T";

/**
 * Emissor de licenca.
 *
 * O que sai daqui e um documento assinado que vale como contrato. Um campo
 * errado nao aparece na emissao: aparece meses depois, no cliente, como
 * comportamento inexplicavel - ou como uma licenca perpetua vendida numa edicao
 * que nao a permite.
 *
 * Estes casos rodam o emissor de verdade, como processo, e conferem o resultado
 * com o MESMO verificador que o cliente usa - que e a unica forma de provar que
 * as duas metades se entendem.
 */
describe("emissor de licenca", () => {
  let dir: string;
  let chave: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "nexora-lic-"));
    chave = join(dir, "private.pem");
    await writeFile(chave, par.privateKey.export({ type: "pkcs8", format: "pem" }).toString());
  });
  afterEach(() => rm(dir, { recursive: true, force: true }));

  async function emitir(
    ...args: string[]
  ): Promise<{ code: number; stdout: string; stderr: string }> {
    try {
      const { stdout, stderr } = await exec(process.execPath, [EMISSOR, ...args], { cwd: dir });
      return { code: 0, stdout, stderr };
    } catch (error) {
      const e = error as { code?: number; stdout?: string; stderr?: string };
      return { code: e.code ?? 1, stdout: e.stdout ?? "", stderr: e.stderr ?? "" };
    }
  }

  const base = (over: string[] = []): string[] => [
    "--key",
    chave,
    "--key-id",
    KEY_ID,
    "--installation",
    INSTALACAO,
    "--customer",
    "Empresa XYZ Ltda",
    "--document",
    "12.345.678/0001-90",
    "--modules",
    "registry,sales",
    ...over,
  ];

  it("emite assinatura verificavel pelo codigo do CLIENTE", async () => {
    const saida = join(dir, "x.nexora-license");
    const { code } = await emitir(
      ...base(["--edition", "professional", "--valid-until", "2027-12-31", "--out", saida]),
    );
    expect(code).toBe(0);

    const resultado = verifyLicense((await readFile(saida, "utf8")).trim(), ring);
    expect(resultado.ok).toBe(true);
    if (!resultado.ok) return;
    expect(resultado.license.installation_id).toBe(INSTALACAO);
    expect(resultado.license.edition).toBe("professional");
    expect(resultado.license.billing_model).toBe("subscription");
    // Limites vem da edicao quando nao sao informados (LICENSING.md 7).
    expect(resultado.license.limits.users).toBe(10);
  });

  it("emite perpetua com os campos temporais do modelo certo", async () => {
    const saida = join(dir, "p.nexora-license");
    await emitir(
      ...base([
        "--edition",
        "business",
        "--billing",
        "perpetual",
        "--maintenance-until",
        "2027-12-31",
        "--out",
        saida,
      ]),
    );

    const resultado = verifyLicense((await readFile(saida, "utf8")).trim(), ring);
    expect(resultado.ok).toBe(true);
    if (!resultado.ok || resultado.license.billing_model !== "perpetual") {
      throw new Error("esperado perpetual");
    }
    expect(resultado.license.maintenance_until.getUTCFullYear()).toBe(2027);
    // Sem `valid_until`: o direito de uso nao expira, e o formato nao carrega o
    // campo que faria alguem tentar verifica-lo.
    expect("valid_until" in resultado.license).toBe(false);
  });

  it("RECUSA perpetua em Starter e Professional", async () => {
    // A regra de edicao e do emissor (LICENSING.md 4.3). O verificador do
    // cliente nao a aplica de proposito: recusar licenca ja assinada puniria o
    // cliente por um erro do fabricante.
    for (const edicao of ["starter", "professional"]) {
      const { code, stderr } = await emitir(
        ...base([
          "--edition",
          edicao,
          "--billing",
          "perpetual",
          "--maintenance-until",
          "2027-12-31",
        ]),
      );
      expect(code).not.toBe(0);
      expect(stderr).toMatch(/perpetua so e permitida/);
    }
  });

  it("permite perpetua em Business e Enterprise", async () => {
    for (const edicao of ["business", "enterprise"]) {
      const { code } = await emitir(
        ...base([
          "--edition",
          edicao,
          "--billing",
          "perpetual",
          "--maintenance-until",
          "2027-12-31",
        ]),
      );
      expect(code).toBe(0);
    }
  });

  it("PRESERVA perpetual_since na renovacao", async () => {
    // E a prova de quando o direito permanente foi adquirido. Reescreve-lo numa
    // renovacao apagaria exatamente o que o cliente comprou.
    const saida = join(dir, "r.nexora-license");
    await emitir(
      ...base([
        "--edition",
        "business",
        "--billing",
        "perpetual",
        "--perpetual-since",
        "2020-03-15",
        "--maintenance-until",
        "2028-12-31",
        "--out",
        saida,
      ]),
    );

    const resultado = verifyLicense((await readFile(saida, "utf8")).trim(), ring);
    if (!resultado.ok || resultado.license.billing_model !== "perpetual") {
      throw new Error("esperado perpetual");
    }
    expect(resultado.license.perpetual_since.getUTCFullYear()).toBe(2020);
    expect(resultado.license.maintenance_until.getUTCFullYear()).toBe(2028);
  });

  it("recusa opcao sem valor em vez de emitir com campo vazio", async () => {
    const { code, stderr } = await emitir(...base(["--edition"]));
    expect(code).not.toBe(0);
    expect(stderr).toMatch(/--edition precisa de um valor/);
  });

  it("recusa codigo de instalacao fora do formato", async () => {
    const { code, stderr } = await emitir(
      "--key",
      chave,
      "--key-id",
      KEY_ID,
      "--installation",
      "instalacao-qualquer",
      "--customer",
      "X",
      "--document",
      "1",
      "--modules",
      "registry",
      "--edition",
      "professional",
      "--valid-until",
      "2027-12-31",
    );
    expect(code).not.toBe(0);
    expect(stderr).toMatch(/fora do formato/);
  });

  it("recusa data invalida", async () => {
    const { code, stderr } = await emitir(
      ...base(["--edition", "professional", "--valid-until", "31/12/2027"]),
    );
    expect(code).not.toBe(0);
    expect(stderr).toMatch(/data invalida/);
  });

  it("recusa chave que nao e Ed25519", async () => {
    const rsa = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const caminho = join(dir, "rsa.pem");
    await writeFile(caminho, rsa.privateKey.export({ type: "pkcs8", format: "pem" }).toString());

    const { code, stderr } = await emitir(
      "--key",
      caminho,
      "--key-id",
      KEY_ID,
      "--installation",
      INSTALACAO,
      "--customer",
      "X",
      "--document",
      "1",
      "--modules",
      "registry",
      "--edition",
      "professional",
      "--valid-until",
      "2027-12-31",
    );
    expect(code).not.toBe(0);
    expect(stderr).toMatch(/ed25519/);
  });

  it("reclama do PEDIDO antes de tocar na chave", async () => {
    // Um erro do operador precisa aparecer imediatamente; escondido atras de
    // "nao consegui ler a chave", faz procurar no lugar errado.
    const { stderr } = await emitir(
      "--key",
      join(dir, "nao-existe.pem"),
      "--key-id",
      KEY_ID,
      "--installation",
      "errado",
      "--customer",
      "X",
      "--document",
      "1",
      "--modules",
      "registry",
      "--edition",
      "professional",
      "--valid-until",
      "2027-12-31",
    );
    expect(stderr).toMatch(/fora do formato/);
    expect(stderr).not.toMatch(/chave privada/);
  });

  it("a licenca emitida NAO verifica com outra chave", async () => {
    const outro = generateKeyPairSync("ed25519");
    const outroRing = publicKeyRing({
      [KEY_ID]: outro.publicKey.export({ type: "spki", format: "pem" }).toString(),
    });
    const saida = join(dir, "o.nexora-license");
    await emitir(
      ...base(["--edition", "professional", "--valid-until", "2027-12-31", "--out", saida]),
    );

    const resultado = verifyLicense((await readFile(saida, "utf8")).trim(), outroRing);
    expect(resultado.ok).toBe(false);
  });
});
