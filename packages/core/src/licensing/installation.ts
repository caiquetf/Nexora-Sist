import { randomInt } from "node:crypto";

/**
 * Identidade da instalacao (LICENSING.md 3).
 *
 * `NXR-7K2M-9PQ4-XR8T` - gerada na primeira execucao, persistida no banco e em
 * arquivo no volume, e e o que a licenca vincula.
 *
 * **Nao e derivada de hardware, de proposito.** Vinculacao a hardware quebra em
 * maquina virtual migrada, contentor recriado e troca de servidor - cenarios
 * normais em on-premise. Cada um desses viraria um cliente bloqueado sem culpa e
 * um chamado de suporte, e o ganho contra copia seria pequeno: quem quer copiar
 * copia o disco inteiro.
 */

/**
 * Alfabeto sem `I`, `L`, `O` e `U`.
 *
 * O codigo e ditado por telefone e digitado a mao no suporte. `I`/`1` e `O`/`0`
 * se confundem escritos; `U` sai do alfabeto para que nenhuma combinacao de
 * quatro caracteres forme palavra ofensiva por acidente.
 */
const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const GROUPS = 3;
const GROUP_SIZE = 4;

export const INSTALLATION_CODE_PATTERN =
  /^NXR-[0-9A-HJ-NP-TV-Z]{4}-[0-9A-HJ-NP-TV-Z]{4}-[0-9A-HJ-NP-TV-Z]{4}$/;

/**
 * Gera um codigo novo.
 *
 * `randomInt` do `crypto`, e nao `Math.random`: sao 60 bits de entropia que
 * identificam uma instalacao num registro comercial, e um gerador previsivel
 * permitiria adivinhar o codigo de outra instalacao - o alvo de uma licenca
 * forjada, se a chave privada algum dia vazar. Custa o mesmo.
 */
export function generateInstallationCode(): string {
  const grupos: string[] = [];
  for (let g = 0; g < GROUPS; g++) {
    let grupo = "";
    for (let c = 0; c < GROUP_SIZE; c++) {
      grupo += ALPHABET[randomInt(ALPHABET.length)];
    }
    grupos.push(grupo);
  }
  return `NXR-${grupos.join("-")}`;
}

export function isInstallationCode(value: string): boolean {
  return INSTALLATION_CODE_PATTERN.test(value);
}

/** Normaliza o que uma pessoa digitou: minusculas e espacos sobrando. */
export function normalizeInstallationCode(value: string): string {
  return value.trim().toUpperCase();
}
