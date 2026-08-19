import type { ModuleManifest } from "./manifest.js";

/**
 * Resolucao de dependencias entre modulos.
 *
 * O trabalho aqui e decidir a ORDEM em que os modulos entram e recusar
 * combinacoes impossiveis, antes de qualquer efeito colateral: migration
 * aplicada, rota registrada, permissao publicada. Um modulo que nao pode ativar
 * precisa nao ativar inteiro, e nao pela metade.
 */

export class ModuleResolutionError extends Error {
  constructor(
    message: string,
    readonly problems: readonly string[],
  ) {
    super(`${message}\n${problems.map((p) => `  - ${p}`).join("\n")}`);
    this.name = "ModuleResolutionError";
  }
}

export interface ResolutionInput {
  readonly manifests: readonly ModuleManifest[];
  /** Versao do kernel, para conferir a faixa `engine` de cada modulo. */
  readonly engineVersion: string;
}

export interface Resolution {
  /** Ordem topologica: uma dependencia sempre vem antes de quem depende dela. */
  readonly order: readonly ModuleManifest[];
  /** Dependencias opcionais ausentes. Nao impedem nada; informam. */
  readonly missingSoft: ReadonlyMap<string, readonly string[]>;
}

/**
 * Ordena os modulos e recusa o que nao pode ativar.
 *
 * Falha reunindo TODOS os problemas, e nao no primeiro: quem esta montando uma
 * instalacao quer a lista inteira do que falta, nao um erro por tentativa.
 */
export function resolveModules(input: ResolutionInput): Resolution {
  const byId = new Map(input.manifests.map((m) => [m.id, m]));
  const problems: string[] = [];

  const duplicados = input.manifests
    .map((m) => m.id)
    .filter((id, index, all) => all.indexOf(id) !== index);
  for (const id of new Set(duplicados)) {
    problems.push(`o modulo "${id}" foi declarado mais de uma vez`);
  }

  for (const manifest of input.manifests) {
    if (!satisfiesEngine(input.engineVersion, manifest.engine)) {
      problems.push(
        `"${manifest.id}" exige kernel ${manifest.engine}, mas este e ${input.engineVersion}`,
      );
    }
    for (const dependency of manifest.dependsOn) {
      if (!byId.has(dependency)) {
        problems.push(`"${manifest.id}" depende de "${dependency}", que nao esta presente`);
      }
    }
  }

  if (problems.length > 0) {
    throw new ModuleResolutionError("Nao foi possivel resolver os modulos:", problems);
  }

  const order = topologicalOrder(input.manifests, byId);

  const missingSoft = new Map<string, readonly string[]>();
  for (const manifest of input.manifests) {
    const ausentes = manifest.softDependsOn.filter((id) => !byId.has(id));
    if (ausentes.length > 0) missingSoft.set(manifest.id, ausentes);
  }

  return { order, missingSoft };
}

/**
 * Ordenacao topologica com deteccao de ciclo.
 *
 * Ciclo entre modulos nao e configuracao infeliz, e defeito de arquitetura: se
 * A precisa de B e B precisa de A, os dois sao um modulo so. Por isso o erro
 * nomeia o caminho do ciclo, em vez de dizer apenas que existe um.
 */
function topologicalOrder(
  manifests: readonly ModuleManifest[],
  byId: ReadonlyMap<string, ModuleManifest>,
): ModuleManifest[] {
  const ordered: ModuleManifest[] = [];
  const done = new Set<string>();
  const visiting: string[] = [];

  const visit = (manifest: ModuleManifest): void => {
    if (done.has(manifest.id)) return;

    const cycleAt = visiting.indexOf(manifest.id);
    if (cycleAt !== -1) {
      const path = [...visiting.slice(cycleAt), manifest.id].join(" -> ");
      throw new ModuleResolutionError("Dependencia circular entre modulos:", [path]);
    }

    visiting.push(manifest.id);
    // Ordem estavel: dois modulos sem relacao entre si entram sempre na mesma
    // sequencia, entao a ordem de migration nao muda entre instalacoes.
    for (const dependency of [...manifest.dependsOn].sort()) {
      const target = byId.get(dependency);
      if (target) visit(target);
    }
    visiting.pop();

    done.add(manifest.id);
    ordered.push(manifest);
  };

  for (const manifest of [...manifests].sort((a, b) => a.id.localeCompare(b.id))) visit(manifest);
  return ordered;
}

/**
 * Compatibilidade de versao no subconjunto de SemVer que usamos: `^x.y.z`,
 * `>=x.y.z`, `x.y.z` exato e `*`.
 *
 * Deliberadamente sem dependencia externa. A faixa que um modulo declara e
 * simples por natureza - ele funciona a partir de uma versao do kernel e ate a
 * proxima maior - e trazer um resolvedor completo de SemVer para isso seria
 * mais superficie do que valor.
 */
export function satisfiesEngine(version: string, range: string): boolean {
  const spec = range.trim();
  if (spec === "*") return true;

  const parse = (v: string): [number, number, number] | null => {
    const m = /^(\d+)\.(\d+)\.(\d+)/.exec(v.trim());
    return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
  };

  const actual = parse(version);
  if (!actual) return false;

  const compare = (a: [number, number, number], b: [number, number, number]): number =>
    a[0] - b[0] || a[1] - b[1] || a[2] - b[2];

  if (spec.startsWith("^")) {
    const base = parse(spec.slice(1));
    if (!base) return false;
    // ^0.x se comporta como faixa fechada em 0.x: antes do 1.0 cada minor pode
    // quebrar, e essa e a convencao do SemVer para software ainda instavel.
    const upperOk =
      base[0] === 0 ? actual[0] === 0 && actual[1] === base[1] : actual[0] === base[0];
    return upperOk && compare(actual, base) >= 0;
  }

  if (spec.startsWith(">=")) {
    const base = parse(spec.slice(2));
    return base !== null && compare(actual, base) >= 0;
  }

  const exact = parse(spec);
  return exact !== null && compare(actual, exact) === 0;
}
