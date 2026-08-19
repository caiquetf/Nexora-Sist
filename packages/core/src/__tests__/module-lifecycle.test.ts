import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { auditLog } from "../audit/schema.js";
import { withTenantTransaction, type Database } from "../persistence/db.js";
import { defineModule, type ModuleManifest } from "../modules/manifest.js";
import {
  ModuleActivationError,
  activateModule,
  activeModuleIds,
  deactivateModule,
  moduleStatuses,
} from "../modules/lifecycle.js";
import { companyModules } from "../modules/schema.js";
import { companies } from "../tenancy/schema.js";
import { adminDatabase, appDatabase, closeTestDatabases, truncateAll } from "./support.js";

const estoque = defineModule({ id: "estoque", name: "Estoque", version: "1.0.0", engine: "*" });
const vendas = defineModule({
  id: "vendas",
  name: "Vendas",
  version: "2.1.0",
  engine: "*",
  dependsOn: ["estoque"],
});
const instalados: readonly ModuleManifest[] = [estoque, vendas];

describe("ciclo de vida de modulo", () => {
  let admin: Database;
  let db: Database;
  let empresa: string;
  let outraEmpresa: string;
  const usuario = "01a01000-0000-7000-8000-000000000001";

  beforeAll(async () => {
    admin = await adminDatabase();
    db = await appDatabase();
  });
  afterAll(closeTestDatabases);

  beforeEach(async () => {
    await truncateAll(admin);
    const inseridas = await admin
      .insert(companies)
      .values([
        { legalName: "Acme", document: `1${Date.now()}` },
        { legalName: "Globex", document: `2${Date.now()}` },
      ])
      .returning();
    empresa = inseridas[0]!.id;
    outraEmpresa = inseridas[1]!.id;
  });

  const naEmpresa = <T>(companyId: string, fn: Parameters<typeof withTenantTransaction<T>>[2]) =>
    withTenantTransaction(db, companyId, fn, usuario);

  describe("estado inicial", () => {
    it("modulo sem linha aparece como DISPONIVEL, nao inativo", async () => {
      // "Disponivel" e "o cliente desligou" sao coisas diferentes, e a tela
      // precisa distinguir as duas.
      const status = await naEmpresa(empresa, (tx) => moduleStatuses(tx, empresa, instalados));
      expect(status.map((s) => s.state)).toEqual(["available", "available"]);
      expect(await naEmpresa(empresa, (tx) => activeModuleIds(tx, empresa))).toEqual(new Set());
    });
  });

  describe("ativacao", () => {
    it("ativa e registra a versao ativada", async () => {
      await naEmpresa(empresa, (tx) =>
        activateModule(tx, {
          companyId: empresa,
          userId: usuario,
          manifest: estoque,
          installed: instalados,
        }),
      );

      const [linha] = await admin
        .select()
        .from(companyModules)
        .where(eq(companyModules.companyId, empresa));
      expect(linha!.isActive).toBe(true);
      expect(linha!.activatedVersion).toBe("1.0.0");
      expect(linha!.activatedAt).not.toBeNull();
    });

    it("recusa quando a dependencia esta apenas INSTALADA, distinguindo do ausente", async () => {
      await expect(
        naEmpresa(empresa, (tx) =>
          activateModule(tx, {
            companyId: empresa,
            userId: usuario,
            manifest: vendas,
            installed: instalados,
          }),
        ),
      ).rejects.toThrow(/estoque \(instalado, mas inativo\)/);
    });

    it("recusa quando a dependencia nem esta instalada", async () => {
      await expect(
        naEmpresa(empresa, (tx) =>
          activateModule(tx, {
            companyId: empresa,
            userId: usuario,
            manifest: vendas,
            installed: [vendas],
          }),
        ),
      ).rejects.toThrow(/estoque \(ausente\)/);
    });

    it("e idempotente: ativar duas vezes nao duplica linha", async () => {
      for (let i = 0; i < 2; i++) {
        await naEmpresa(empresa, (tx) =>
          activateModule(tx, {
            companyId: empresa,
            userId: usuario,
            manifest: estoque,
            installed: instalados,
          }),
        );
      }
      const linhas = await admin
        .select()
        .from(companyModules)
        .where(eq(companyModules.companyId, empresa));
      expect(linhas).toHaveLength(1);
    });

    it("registra a ativacao na auditoria", async () => {
      await naEmpresa(empresa, (tx) =>
        activateModule(tx, {
          companyId: empresa,
          userId: usuario,
          manifest: estoque,
          installed: instalados,
        }),
      );
      const [evento] = await admin
        .select()
        .from(auditLog)
        .where(eq(auditLog.action, "core.module.activate"));
      expect(evento!.entityId).toBe("estoque");
    });

    it("ativar de novo, na mesma versao, NAO gera novo registro de auditoria", async () => {
      // A trilha registra o que aconteceu. Ativar o que ja estava ativo, na
      // mesma versao, nao muda nada - e um clique repetido na tela geraria uma
      // fila de "ativou" identicos, na qual a ativacao verdadeira deixa de ser
      // distinguivel do ruido.
      for (let i = 0; i < 3; i++) {
        await naEmpresa(empresa, (tx) =>
          activateModule(tx, {
            companyId: empresa,
            userId: usuario,
            manifest: estoque,
            installed: instalados,
          }),
        );
      }
      const eventos = await admin
        .select()
        .from(auditLog)
        .where(eq(auditLog.action, "core.module.activate"));
      expect(eventos).toHaveLength(1);
    });

    it("ativar noutra VERSAO gera registro, com a versao anterior no `before`", async () => {
      // Aqui algo mudou de fato: a atualizacao do modulo e o evento que um
      // auditor precisa encontrar.
      const novaVersao = defineModule({ ...estoque, version: "1.1.0" });
      for (const manifest of [estoque, novaVersao]) {
        await naEmpresa(empresa, (tx) =>
          activateModule(tx, {
            companyId: empresa,
            userId: usuario,
            manifest,
            installed: [novaVersao, vendas],
          }),
        );
      }
      const eventos = await admin
        .select()
        .from(auditLog)
        .where(eq(auditLog.action, "core.module.activate"));
      expect(eventos).toHaveLength(2);
      expect((eventos[1]!.before as { version: string }).version).toBe("1.0.0");
      expect((eventos[1]!.after as { version: string }).version).toBe("1.1.0");
    });
  });

  describe("desativacao", () => {
    beforeEach(async () => {
      await naEmpresa(empresa, (tx) =>
        activateModule(tx, {
          companyId: empresa,
          userId: usuario,
          manifest: estoque,
          installed: instalados,
        }),
      );
    });

    it("desativa preservando a linha e o historico de ativacao", async () => {
      // Um cliente que desliga um modulo por um trimestre reencontra tudo ao
      // religar. Remocao de dados e acao separada e explicita.
      await naEmpresa(empresa, (tx) =>
        deactivateModule(tx, {
          companyId: empresa,
          userId: usuario,
          moduleId: "estoque",
          installed: instalados,
          reason: "sazonal",
        }),
      );

      const [linha] = await admin
        .select()
        .from(companyModules)
        .where(eq(companyModules.companyId, empresa));
      expect(linha!.isActive).toBe(false);
      expect(linha!.deactivationReason).toBe("sazonal");
      expect(linha!.activatedAt).not.toBeNull();
      expect(linha!.deactivatedAt).not.toBeNull();
    });

    it("recusa desativar quando outro modulo ATIVO depende dele", async () => {
      await naEmpresa(empresa, (tx) =>
        activateModule(tx, {
          companyId: empresa,
          userId: usuario,
          manifest: vendas,
          installed: instalados,
        }),
      );

      await expect(
        naEmpresa(empresa, (tx) =>
          deactivateModule(tx, {
            companyId: empresa,
            userId: usuario,
            moduleId: "estoque",
            installed: instalados,
          }),
        ),
      ).rejects.toThrow(ModuleActivationError);
    });

    it("permite desativar quando o dependente ja esta inativo", async () => {
      await naEmpresa(empresa, (tx) =>
        activateModule(tx, {
          companyId: empresa,
          userId: usuario,
          manifest: vendas,
          installed: instalados,
        }),
      );
      await naEmpresa(empresa, (tx) =>
        deactivateModule(tx, {
          companyId: empresa,
          userId: usuario,
          moduleId: "vendas",
          installed: instalados,
        }),
      );
      await expect(
        naEmpresa(empresa, (tx) =>
          deactivateModule(tx, {
            companyId: empresa,
            userId: usuario,
            moduleId: "estoque",
            installed: instalados,
          }),
        ),
      ).resolves.toBeUndefined();
    });

    it("registra que os DADOS foram preservados", async () => {
      await naEmpresa(empresa, (tx) =>
        deactivateModule(tx, {
          companyId: empresa,
          userId: usuario,
          moduleId: "estoque",
          installed: instalados,
        }),
      );
      const [evento] = await admin
        .select()
        .from(auditLog)
        .where(eq(auditLog.action, "core.module.deactivate"));
      expect((evento!.after as { dataPreserved: boolean }).dataPreserved).toBe(true);
    });

    it("desativar duas vezes registra UMA desativacao", async () => {
      // O `UPDATE` da segunda chamada nao encontra linha ativa e nao altera
      // nada; sem a condicao `is_active = true` e o `returning`, a auditoria
      // gravava um "desativou" a cada chamada. Registro falso e pior que
      // registro ausente: a trilha e consultada em disputa, e uma linha
      // inventada ali contamina as verdadeiras.
      for (let i = 0; i < 2; i++) {
        await naEmpresa(empresa, (tx) =>
          deactivateModule(tx, {
            companyId: empresa,
            userId: usuario,
            moduleId: "estoque",
            installed: instalados,
          }),
        );
      }
      const eventos = await admin
        .select()
        .from(auditLog)
        .where(eq(auditLog.action, "core.module.deactivate"));
      expect(eventos).toHaveLength(1);
    });

    it("desativar um modulo que NUNCA foi ativado nao registra nada", async () => {
      // `vendas` nao tem linha nenhuma nesta empresa. A operacao e idempotente
      // e silenciosa - mas a trilha nao pode afirmar um desligamento que nao
      // houve.
      await naEmpresa(empresa, (tx) =>
        deactivateModule(tx, {
          companyId: empresa,
          userId: usuario,
          moduleId: "vendas",
          installed: instalados,
        }),
      );
      const eventos = await admin
        .select()
        .from(auditLog)
        .where(eq(auditLog.action, "core.module.deactivate"));
      expect(eventos).toEqual([]);
    });

    it("religar restaura o estado ativo", async () => {
      await naEmpresa(empresa, (tx) =>
        deactivateModule(tx, {
          companyId: empresa,
          userId: usuario,
          moduleId: "estoque",
          installed: instalados,
        }),
      );
      await naEmpresa(empresa, (tx) =>
        activateModule(tx, {
          companyId: empresa,
          userId: usuario,
          manifest: estoque,
          installed: instalados,
        }),
      );
      const status = await naEmpresa(empresa, (tx) => moduleStatuses(tx, empresa, instalados));
      expect(status.find((s) => s.moduleId === "estoque")!.state).toBe("active");
    });
  });

  describe("isolamento entre empresas", () => {
    it("ativar numa empresa nao ativa na outra", async () => {
      await naEmpresa(empresa, (tx) =>
        activateModule(tx, {
          companyId: empresa,
          userId: usuario,
          manifest: estoque,
          installed: instalados,
        }),
      );

      const daOutra = await naEmpresa(outraEmpresa, (tx) => activeModuleIds(tx, outraEmpresa));
      expect(daOutra).toEqual(new Set());
    });

    it("a RLS esconde a ativacao alheia mesmo em consulta sem filtro", async () => {
      await naEmpresa(empresa, (tx) =>
        activateModule(tx, {
          companyId: empresa,
          userId: usuario,
          manifest: estoque,
          installed: instalados,
        }),
      );

      const visiveis = await withTenantTransaction(db, outraEmpresa, (tx) =>
        tx.select().from(companyModules),
      );
      expect(visiveis).toHaveLength(0);
    });
  });
});
