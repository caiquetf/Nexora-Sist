#!/usr/bin/env node
/**
 * Gerador de modulo do NEXORA.
 *
 *   pnpm nexora:module:new <id> [--name "Nome"]
 *
 * Cria a estrutura que MODULE_SYSTEM.md 2 descreve, com um manifesto valido,
 * uma migration e um teste. O ponto nao e economizar digitacao: e que a
 * estrutura CERTA seja o caminho mais curto, para que ninguem invente uma
 * variacao propria na pressa.
 */
import { mkdir, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";

const [, , rawId, ...rest] = process.argv;

if (!rawId || rawId.startsWith("-")) {
  console.error('Uso: pnpm nexora:module:new <id> [--name "Nome exibido"]');
  process.exit(1);
}

if (!/^[a-z][a-z0-9-]*$/.test(rawId)) {
  console.error(`Id invalido: "${rawId}". Use minusculas, digitos e hifen.`);
  process.exit(1);
}

/**
 * `--name` precisa de VALOR, e o valor precisa ser seguro para gerar codigo.
 *
 * Duas coisas quebravam aqui. `--name` no fim da linha lia `undefined` e o
 * gerador seguia em frente escrevendo a palavra "undefined" no manifesto, no
 * menu, no README e no titulo do teste do modulo novo - a pessoa descobria
 * lendo o codigo depois. E o valor entrava sem tratamento em literais de string
 * TypeScript: uma aspa fecharia o literal e o arquivo gerado nem compilaria,
 * uma crase ou `${` mudaria o significado dos templates.
 *
 * Erro na hora, com a mensagem certa, em vez de arquivo torto para consertar a
 * mao.
 */
const NOME_VALIDO = /^[\p{L}\p{N} ()./&+-]{1,60}$/u;

function displayNameFrom(args) {
  const flag = args.indexOf("--name");
  if (flag === -1) {
    const desconhecido = args.find((a) => a.startsWith("-"));
    if (desconhecido) {
      console.error(`Opcao desconhecida: "${desconhecido}". A unica opcao e --name.`);
      process.exit(1);
    }
    return rawId[0].toUpperCase() + rawId.slice(1);
  }

  const valor = args[flag + 1];
  if (valor === undefined || valor.startsWith("-")) {
    console.error('--name precisa de um valor: --name "Nome exibido"');
    process.exit(1);
  }
  const limpo = valor.trim();
  if (!NOME_VALIDO.test(limpo)) {
    console.error(
      `Nome invalido: "${valor}". Use letras, digitos, espaco e ( ) . / & + - ` +
        "(sem aspas, crase ou barra invertida: o nome entra em codigo gerado).",
    );
    process.exit(1);
  }
  return limpo;
}

const displayName = displayNameFrom(rest);

/** O namespace de permissao usa sublinhado, porque o ponto ja separa os niveis. */
const ns = rawId.replace(/-/g, "_");
const root = resolve(process.cwd(), "modules", rawId);

if (existsSync(root)) {
  console.error(`Ja existe um modulo em modules/${rawId}.`);
  process.exit(1);
}

const files = {
  "package.json": `{
  "name": "@nexora/module-${rawId}",
  "version": "0.1.0",
  "private": true,
  "type": "module",
  "main": "./dist/index.js",
  "types": "./dist/index.d.ts",
  "exports": { ".": { "types": "./dist/index.d.ts", "default": "./dist/index.js" } },
  "scripts": {
    "build": "tsc -p tsconfig.json",
    "typecheck": "tsc -p tsconfig.json --noEmit",
    "lint": "eslint src",
    "test": "vitest run --passWithNoTests",
    "test:coverage": "vitest run --passWithNoTests"
  },
  "dependencies": { "@nexora/core": "workspace:*" },
  "devDependencies": { "typescript": "^5.9.3", "vitest": "^3.2.4" }
}
`,

  "tsconfig.json": `{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": { "outDir": "dist", "rootDir": "src", "types": ["node"] },
  "include": ["src/**/*"],
  "exclude": ["src/**/*.test.ts"]
}
`,

  "src/module.manifest.ts": `import { defineModule } from "@nexora/core";

/**
 * Manifesto do modulo ${displayName}.
 *
 * E a unica coisa que o kernel sabe sobre este modulo. Tudo o que ele quer do
 * sistema passa por aqui, de forma declarativa.
 */
export default defineModule({
  id: "${rawId}",
  name: "${displayName}",
  version: "0.1.0",

  // Faixa de versoes do kernel com que este modulo funciona.
  engine: "^0.1.0",

  // Sem estes, o modulo nao ativa.
  dependsOn: [],
  // Se presentes, integra; se nao, funciona sem.
  softDependsOn: [],

  permissions: [
    {
      key: "${ns}.example.view",
      label: "Visualizar ${displayName}",
      default: ["viewer", "operator", "manager", "admin", "owner"],
    },
    {
      key: "${ns}.example.manage",
      label: "Gerenciar ${displayName}",
      default: ["manager", "admin", "owner"],
    },
  ],

  slots: {
    nav: [
      {
        group: "${displayName}",
        key: "${rawId}",
        href: "/${rawId}",
        label: "${displayName}",
        order: 50,
        permission: "${ns}.example.view",
      },
    ],
  },

  // Contrato publico: o que este modulo publica e o que escuta.
  publishes: [],
  subscribes: [],
});
`,

  "src/index.ts": `export { default as manifest } from "./module.manifest.js";
export * from "./domain/example.js";
`,

  "src/domain/example.ts": `/**
 * Camada de dominio: regra de negocio pura.
 *
 * Sem NestJS, sem ORM, sem HTTP - verificado por lint e por teste de
 * arquitetura (MODULE_SYSTEM.md 6). Regra presa a framework nao se testa sem
 * subir o mundo, e nao sobrevive a troca dele.
 */
export interface Example {
  readonly id: string;
  readonly label: string;
}

export function describeExample(example: Example): string {
  return \`\${example.label} (\${example.id})\`;
}
`,

  "src/migrations/0001_initial.sql": `-- Primeira migration do modulo ${rawId}.
--
-- Toda tabela de modulo nasce com company_id e com Row Level Security: o
-- isolamento multiempresa nao e responsabilidade de quem escreve a consulta.
--
-- CREATE TABLE "${ns}_examples" (
--   "id"          uuid PRIMARY KEY NOT NULL,
--   "company_id"  uuid NOT NULL REFERENCES "companies"("id"),
--   "label"       text NOT NULL,
--   "created_at"  timestamptz NOT NULL DEFAULT now(),
--   "updated_at"  timestamptz NOT NULL DEFAULT now()
-- );
-- --> statement-breakpoint
-- ALTER TABLE "${ns}_examples" ENABLE ROW LEVEL SECURITY;
-- --> statement-breakpoint
-- ALTER TABLE "${ns}_examples" FORCE ROW LEVEL SECURITY;
-- --> statement-breakpoint
-- CREATE POLICY tenant_isolation ON "${ns}_examples"
--   USING (company_id = nexora_current_company())
--   WITH CHECK (company_id = nexora_current_company());
-- --> statement-breakpoint
-- CREATE TRIGGER touch_updated BEFORE UPDATE ON "${ns}_examples"
--   FOR EACH ROW EXECUTE FUNCTION nexora_touch_updated();

SELECT 1;
`,

  "src/module.manifest.test.ts": `import { describe, expect, it } from "vitest";
import manifest from "./module.manifest.js";
import { describeExample } from "./domain/example.js";

describe("modulo ${rawId}", () => {
  it("tem um manifesto valido", () => {
    // defineModule valida na importacao: se o manifesto estivesse incoerente,
    // este arquivo nem carregaria.
    expect(manifest.id).toBe("${rawId}");
    expect(manifest.permissions.length).toBeGreaterThan(0);
  });

  it("declara permissoes dentro do proprio namespace", () => {
    for (const permission of manifest.permissions) {
      expect(permission.key.startsWith("${ns}.")).toBe(true);
    }
  });

  it("descreve um exemplo", () => {
    expect(describeExample({ id: "1", label: "Teste" })).toBe("Teste (1)");
  });
});
`,

  "README.md": `# @nexora/module-${rawId}

${displayName}.

Gerado por \`pnpm nexora:module:new ${rawId}\`. Ver \`docs/HOW_TO_CREATE_MODULE.md\`.

## Estrutura

    src/module.manifest.ts   identidade, dependencias, permissoes, slots
    src/domain/              regra de negocio pura, sem framework
    src/migrations/          tabelas deste modulo
    src/index.ts             o que o modulo exporta

## Regras que valem aqui

- Este modulo **nunca** importa outro modulo. Use evento de dominio ou porta
  declarada por quem consome.
- Toda tabela nasce com \`company_id\` e RLS.
- Dinheiro em \`NUMERIC\`, nunca \`float\`. Use os helpers de \`@nexora/core\`.
`,
};

for (const [relative, content] of Object.entries(files)) {
  const target = join(root, relative);
  await mkdir(join(target, ".."), { recursive: true });
  await writeFile(target, content);
}

console.log(`Modulo criado em modules/${rawId}

Proximos passos:
  1. pnpm install                       registra o pacote no workspace
  2. declare as tabelas em src/migrations/0001_initial.sql
  3. registre o manifesto em apps/api/src/modules/installed.ts
  4. pnpm test                          os testes de arquitetura tambem rodam

Ver docs/HOW_TO_CREATE_MODULE.md para o guia completo.`);
