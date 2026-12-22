import { generateKeyPairSync, sign, type KeyObject } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { uuidv7 } from "uuidv7";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  companies,
  motivoDoBanco,
  publicKeyRing,
  verifyLicense,
  withTenantTransaction,
  type Database,
} from "@nexora/core";
import { CadastrosService, type Ator } from "../application/cadastros.service.js";
import { CobrancasService } from "../application/cobrancas.service.js";
import { LicencasService } from "../application/licencas.service.js";
import { charges, clients, installations, licenses } from "../schema/central.js";
import { bancoAdmin, bancoApp, fecharBancos, limparTudo } from "./support.js";

/**
 * A Central de Licencas de ponta a ponta, contra o banco real e o papel
 * restrito da aplicacao.
 *
 * A assinatura e feita aqui como o navegador faria: o servico entrega o
 * segmento, este teste assina com a chave privada que SO ele tem, e devolve o
 * texto. E a garantia de que o servidor funciona sem nunca ver a chave.
 */

const MODULOS = [
  { id: "registry", name: "Cadastros" },
  { id: "sales", name: "Vendas" },
  { id: "pos", name: "PDV" },
];

function parDeChaves(): { privada: KeyObject; publica: string } {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  return {
    privada: privateKey,
    publica: publicKey.export({ type: "spki", format: "pem" }).toString(),
  };
}

const oficial = parDeChaves();
const intrusa = parDeChaves();
const ANEL = publicKeyRing({ "nxr-teste-a": oficial.publica });

/** O que o navegador faz com a chave escolhida no disco. */
function assinar(segmento: string, chave: KeyObject = oficial.privada): string {
  const assinatura = sign(null, Buffer.from(segmento, "utf8"), chave).toString("base64url");
  return `${segmento}.${assinatura}`;
}

/** O motivo do banco, atravessando o embrulho do Drizzle ("Failed query: ..."). */
async function motivo(promessa: Promise<unknown>): Promise<string> {
  try {
    await promessa;
  } catch (erro) {
    return motivoDoBanco(erro);
  }
  throw new Error("era para o banco recusar, e ele aceitou");
}

const CODIGO = "NXR-2XCW-5X10-2FDC";
const OUTRO_CODIGO = "NXR-7K2M-9PQ4-XR8T";

describe("Central de Licencas", () => {
  let admin: Database;
  let db: Database;
  let fabricante: string;
  let outra: string;
  let ator: Ator;
  let cadastros: CadastrosService;
  let licencas: LicencasService;
  let cobrancasSvc: CobrancasService;

  beforeAll(async () => {
    admin = await bancoAdmin();
    db = await bancoApp();
    cadastros = new CadastrosService(db, MODULOS);
    licencas = new LicencasService(db, ANEL, cadastros);
    cobrancasSvc = new CobrancasService(db, cadastros);
  });
  afterAll(fecharBancos);

  beforeEach(async () => {
    await limparTudo(admin);
    const criadas = await admin
      .insert(companies)
      .values([
        { legalName: "Fabricante Ltda", document: "11111111000111" },
        { legalName: "Outra S/A", document: "22222222000122" },
      ])
      .returning();
    fabricante = criadas[0]!.id;
    outra = criadas[1]!.id;
    ator = { companyId: fabricante, userId: uuidv7() };
  });

  async function cenario(opcoes: { modelo?: "subscription" | "perpetual"; meses?: number } = {}) {
    const plano = await cadastros.createPlan(ator, {
      name: opcoes.modelo === "perpetual" ? "Vitalício" : "Mensal",
      edition: opcoes.modelo === "perpetual" ? "enterprise" : "professional",
      billingModel: opcoes.modelo ?? "subscription",
      modules: ["registry", "sales"],
      maxUsers: 5,
      maxBranches: null,
      maxCompanies: null,
      price: "99.90",
      termMonths: opcoes.meses ?? 1,
      graceDays: 10,
      isActive: true,
    });
    const cliente = await cadastros.createClient(ator, {
      name: "Nova Luz no Horizonte",
      document: "28.877.451/0001-20",
      phone: null,
      email: null,
      notes: null,
      isActive: true,
    });
    const maquina = await cadastros.createInstallation(ator, {
      clientId: cliente.id,
      code: CODIGO,
      label: "Notebook da loja",
      planId: plano.id,
      notes: null,
      isActive: true,
    });
    return { plano, cliente, maquina };
  }

  async function emitir(installationId: string) {
    const rascunho = await licencas.rascunho(ator, installationId, { planId: null });
    return licencas.registrar(ator, installationId, {
      envelope: assinar(rascunho.segment),
      planId: rascunho.planId,
    });
  }

  describe("emissao", () => {
    it("emite uma licenca que o verificador do CLIENTE aceita", async () => {
      const { maquina } = await cenario();
      const emitida = await emitir(maquina.id);

      // O mesmo verificador que roda na loja do cliente.
      const lida = verifyLicense(emitida.envelope, ANEL);
      expect(lida.ok).toBe(true);
      if (!lida.ok) return;
      expect(lida.license.installation_id).toBe(CODIGO);
      expect(lida.license.customer).toEqual({
        name: "Nova Luz no Horizonte",
        document: "28.877.451/0001-20",
      });
      expect(lida.license.modules).toEqual(["registry", "sales"]);
      expect(lida.license.limits).toEqual({ users: 5, companies: null, branches: null });
      expect(lida.license.key_id).toBe("nxr-teste-a");

      expect(emitida.installation.situation).toBe("active");
      expect(emitida.installation.licenses).toHaveLength(1);
    });

    it("as colunas da licenca saem do payload, pelo gatilho", async () => {
      const { maquina } = await cenario();
      const emitida = await emitir(maquina.id);
      const [linha] = await admin.select().from(licenses);
      expect(linha!.licenseId).toBe(emitida.licenseId);
      expect(linha!.billingModel).toBe("subscription");
      expect(linha!.modules).toEqual(["registry", "sales"]);
      expect(linha!.validUntil).toBeInstanceOf(Date);
      expect(linha!.maintenanceUntil).toBeNull();
    });

    it("recusa texto assinado por OUTRA chave, sem gravar nada", async () => {
      const { maquina } = await cenario();
      const rascunho = await licencas.rascunho(ator, maquina.id, { planId: null });
      await expect(
        licencas.registrar(ator, maquina.id, {
          envelope: assinar(rascunho.segment, intrusa.privada),
          planId: null,
        }),
      ).rejects.toThrow(/assinatura não confere/);
      expect(await admin.select().from(licenses)).toHaveLength(0);
    });

    it("recusa licenca de outro computador na ficha deste", async () => {
      const { maquina, cliente } = await cenario();
      const outraMaquina = await cadastros.createInstallation(ator, {
        clientId: cliente.id,
        code: OUTRO_CODIGO,
        label: null,
        planId: maquina.planId,
        notes: null,
        isActive: true,
      });
      const rascunho = await licencas.rascunho(ator, outraMaquina.id, { planId: null });
      await expect(
        licencas.registrar(ator, maquina.id, { envelope: assinar(rascunho.segment), planId: null }),
      ).rejects.toThrow(/é do código NXR-7K2M-9PQ4-XR8T/);
    });

    it("o mesmo texto enviado duas vezes grava uma licenca so", async () => {
      const { maquina } = await cenario();
      const rascunho = await licencas.rascunho(ator, maquina.id, { planId: null });
      const envelope = assinar(rascunho.segment);
      await licencas.registrar(ator, maquina.id, { envelope, planId: null });
      const segunda = await licencas.registrar(ator, maquina.id, { envelope, planId: null });
      expect(segunda.installation.licenses).toHaveLength(1);
      expect(await licencas.texto(ator, maquina.id, segunda.installation.licenses[0]!.id)).toBe(
        envelope,
      );
    });

    it("instalacao sem plano nao emite, e diz por que", async () => {
      const { cliente } = await cenario();
      const semPlano = await cadastros.createInstallation(ator, {
        clientId: cliente.id,
        code: OUTRO_CODIGO,
        label: null,
        planId: null,
        notes: null,
        isActive: true,
      });
      await expect(licencas.rascunho(ator, semPlano.id, { planId: null })).rejects.toThrow(
        /Escolha o plano/,
      );
    });

    it("o mesmo codigo nao entra duas vezes", async () => {
      const { cliente } = await cenario();
      await expect(
        cadastros.createInstallation(ator, {
          clientId: cliente.id,
          code: " nxr-2xcw-5x10-2fdc ".trim().toUpperCase(),
          label: null,
          planId: null,
          notes: null,
          isActive: true,
        }),
      ).rejects.toThrow(/já está cadastrado/);
    });
  });

  describe("renovacao", () => {
    it("a assinatura renovada soma ao que ainda falta", async () => {
      const { maquina } = await cenario({ meses: 1 });
      const primeira = await emitir(maquina.id);
      const segunda = await emitir(maquina.id);
      const vence1 = new Date(primeira.installation.lastLicense!.validUntil!);
      const vence2 = new Date(segunda.installation.lastLicense!.validUntil!);
      // Um mes depois do PRIMEIRO vencimento, e nao um mes depois de hoje.
      const dias = (vence2.getTime() - vence1.getTime()) / 86_400_000;
      expect(dias).toBeGreaterThanOrEqual(28);
      expect(dias).toBeLessThanOrEqual(31);
    });

    it("a perpetua preserva a data em que o direito foi comprado", async () => {
      const { maquina } = await cenario({ modelo: "perpetual", meses: 12 });
      const primeira = await emitir(maquina.id);
      const segunda = await emitir(maquina.id);
      expect(segunda.installation.lastLicense!.perpetualSince).toBe(
        primeira.installation.lastLicense!.perpetualSince,
      );
      expect(segunda.installation.situation).toBe("perpetual");
    });
  });

  describe("cobrancas", () => {
    it("baixa, recusa pagar duas vezes, e desfaz", async () => {
      const { cliente, maquina } = await cenario();
      const cobranca = await cobrancasSvc.create(ator, {
        clientId: cliente.id,
        installationId: maquina.id,
        description: "Mensalidade janeiro",
        amount: "99.90",
        dueDate: "2020-01-10",
        notes: null,
      });
      expect(cobranca.status).toBe("overdue");

      const paga = await cobrancasSvc.pay(ator, cobranca.id, {
        paidOn: "2020-01-12",
        paidAmount: "99.90",
        paymentMethod: "pix",
      });
      expect(paga.status).toBe("paid");
      await expect(
        cobrancasSvc.pay(ator, cobranca.id, {
          paidOn: "2020-01-13",
          paidAmount: "99.90",
          paymentMethod: "cash",
        }),
      ).rejects.toThrow(/já está paga/);
      await expect(cobrancasSvc.cancel(ator, cobranca.id, { reason: "engano" })).rejects.toThrow(
        /já está paga/,
      );

      const desfeita = await cobrancasSvc.undoPayment(ator, cobranca.id);
      expect(desfeita.status).toBe("overdue");
      const cancelada = await cobrancasSvc.cancel(ator, cobranca.id, {
        reason: "cliente desistiu",
      });
      expect(cancelada.status).toBe("canceled");
    });

    it("o painel soma o que esta em aberto e o que venceu", async () => {
      const { cliente } = await cenario();
      await cobrancasSvc.create(ator, {
        clientId: cliente.id,
        installationId: null,
        description: "Vencida",
        amount: "100",
        dueDate: "2020-01-10",
        notes: null,
      });
      await cobrancasSvc.create(ator, {
        clientId: cliente.id,
        installationId: null,
        description: "A vencer",
        amount: "50.5",
        dueDate: "2999-01-10",
        notes: null,
      });
      const painel = await cobrancasSvc.painel(ator);
      expect(Number(painel.openAmount)).toBe(150.5);
      expect(Number(painel.overdueAmount)).toBe(100);
      expect(painel.overdueCount).toBe(1);
      // A maquina do cenario ainda nao tem licenca: precisa de atencao.
      expect(painel.installations.unlicensed).toBe(1);
      expect(painel.attention[0]!.clientName).toBe("Nova Luz no Horizonte");
    });

    it("recusa cobrar o cliente A pelo computador do cliente B", async () => {
      const { maquina } = await cenario();
      const outroCliente = await cadastros.createClient(ator, {
        name: "Outro cliente",
        document: "1",
        phone: null,
        email: null,
        notes: null,
        isActive: true,
      });
      await expect(
        cobrancasSvc.create(ator, {
          clientId: outroCliente.id,
          installationId: maquina.id,
          description: "Errada",
          amount: "10",
          dueDate: "2030-01-01",
          notes: null,
        }),
      ).rejects.toThrow(/não é deste cliente/);
    });
  });

  // -------------------------------------------------------------------------
  // A metade adversaria: o que o banco recusa mesmo que a aplicacao esqueca.
  // -------------------------------------------------------------------------

  describe("o banco recusa sozinho", () => {
    it("licenca emitida nao se altera nem se apaga", async () => {
      const { maquina } = await cenario();
      await emitir(maquina.id);
      expect(
        await motivo(
          withTenantTransaction(db, fabricante, (tx) =>
            tx.execute(sql`UPDATE central_licenses SET envelope = 'x'`),
          ),
        ),
      ).toMatch(/append-only/);
      expect(
        await motivo(
          withTenantTransaction(db, fabricante, (tx) =>
            tx.execute(sql`DELETE FROM central_licenses`),
          ),
        ),
      ).toMatch(/append-only/);
    });

    it("payload de outra maquina nao entra na ficha desta, nem por SQL cru", async () => {
      const { maquina } = await cenario();
      expect(
        await motivo(
          withTenantTransaction(db, fabricante, (tx) =>
            tx.insert(licenses).values({
              companyId: fabricante,
              installationId: maquina.id,
              envelope: "a.b",
              payload: { installation_id: OUTRO_CODIGO, license_id: "X" },
            }),
          ),
        ),
      ).toMatch(/e da instalacao NXR-7K2M-9PQ4-XR8T/);
    });

    it("cobranca paga nao pode ser cancelada, nem por SQL cru", async () => {
      const { cliente } = await cenario();
      const c = await cobrancasSvc.create(ator, {
        clientId: cliente.id,
        installationId: null,
        description: "X",
        amount: "10",
        dueDate: "2030-01-01",
        notes: null,
      });
      await cobrancasSvc.pay(ator, c.id, {
        paidOn: "2030-01-01",
        paidAmount: "10",
        paymentMethod: "pix",
      });
      expect(
        await motivo(
          withTenantTransaction(db, fabricante, (tx) =>
            tx
              .update(charges)
              .set({ canceledAt: new Date(), cancelReason: "x" })
              .where(eq(charges.id, c.id)),
          ),
        ),
      ).toMatch(/central_charges_cancelada_check/);
    });

    it("plano perpetuo em edicao pequena nao existe, nem por SQL cru", async () => {
      expect(
        await motivo(
          withTenantTransaction(db, fabricante, (tx) =>
            tx.execute(sql`
            INSERT INTO central_plans
              (id, company_id, name, edition, billing_model, modules, term_months)
            VALUES (${uuidv7()}, ${fabricante}, 'X', 'starter', 'perpetual', '{registry}', 12)
          `),
          ),
        ),
      ).toMatch(/central_plans_perpetua_check/);
    });

    it("uma empresa nao enxerga a carteira da outra", async () => {
      await cenario();
      const daOutra = await withTenantTransaction(db, outra, async (tx) => ({
        clientes: await tx.select().from(clients),
        maquinas: await tx.select().from(installations),
      }));
      expect(daOutra.clientes).toHaveLength(0);
      expect(daOutra.maquinas).toHaveLength(0);
    });
  });

  it("plano so vende modulo que existe nesta versao", async () => {
    await expect(
      cadastros.createPlan(ator, {
        name: "Errado",
        edition: "starter",
        billingModel: "subscription",
        modules: ["finace"],
        maxUsers: null,
        maxBranches: null,
        maxCompanies: null,
        price: "0",
        termMonths: 1,
        graceDays: 10,
        isActive: true,
      }),
    ).rejects.toThrow(/Módulo inexistente nesta versão: finace/);
  });
});
