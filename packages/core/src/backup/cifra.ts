import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
  scrypt,
  timingSafeEqual,
} from "node:crypto";
import { promisify } from "node:util";
import type { CabecalhoDeBackup } from "./format.js";
import { TAMANHO_IV, TAMANHO_SAL, TAMANHO_TAG, dadosAutenticados } from "./format.js";

const derivar = promisify(scrypt) as (
  senha: string,
  sal: Buffer,
  tamanho: number,
  opcoes: { N: number; r: number; p: number; maxmem: number },
) => Promise<Buffer>;

/**
 * Criptografia do backup.
 *
 * AES-256-GCM, como manda a SECURITY.md 6. GCM e nao CBC porque backup precisa
 * de INTEGRIDADE alem de sigilo: um arquivo corrompido no meio - disco ruim,
 * copia interrompida, alguem editando "so um byte" - precisa falhar na
 * verificacao, e nao restaurar 80% dos dados e parar.
 *
 * A chave vem de uma senha, por scrypt. Os parametros viajam no cabecalho para
 * que um backup de dois anos atras continue abrindo depois de o custo padrao
 * ser aumentado.
 *
 * **A senha nao e recuperavel.** Nao ha chave mestra, nao ha copia no
 * fabricante, nao ha caminho de suporte que abra o arquivo. Isso e escolha, e
 * a mesma que a SECURITY.md 7 assume: qualquer mecanismo capaz de abrir o
 * backup do cliente sem a senha dele seria um backdoor - inclusive quando quem
 * o usasse fosse o suporte, com boa intencao.
 */

/** Custo do scrypt. ~64 MiB e 0,1-0,3 s numa maquina de servidor tipica. */
export const CUSTO_PADRAO = { N: 2 ** 16, r: 8, p: 1 } as const;

export interface ParametrosDeDerivacao {
  readonly N: number;
  readonly r: number;
  readonly p: number;
  readonly sal: Buffer;
}

/**
 * Deriva a chave de 32 bytes.
 *
 * `maxmem` calculado a partir dos proprios parametros: o padrao do Node e
 * 32 MiB e recusaria N=65536, e um limite fixo maior teria de ser revisto toda
 * vez que o custo subisse.
 */
export async function derivarChave(
  senha: string,
  parametros: ParametrosDeDerivacao,
): Promise<Buffer> {
  const { N, r, p, sal } = parametros;
  const memoria = 256 * N * r + 1024 * 1024;
  return derivar(senha, sal, 32, { N, r, p, maxmem: memoria });
}

/** Sal e IV novos a cada backup: reusar IV com a mesma chave quebra o GCM. */
export function novosParametros(): { sal: Buffer; iv: Buffer } {
  return { sal: randomBytes(TAMANHO_SAL), iv: randomBytes(TAMANHO_IV) };
}

export function cifrador(chave: Buffer, iv: Buffer, cabecalho: CabecalhoDeBackup) {
  const cifra = createCipheriv("aes-256-gcm", chave, iv, { authTagLength: TAMANHO_TAG });
  cifra.setAAD(dadosAutenticados(cabecalho));
  return cifra;
}

export function decifrador(chave: Buffer, iv: Buffer, cabecalho: CabecalhoDeBackup) {
  const decifra = createDecipheriv("aes-256-gcm", chave, iv, { authTagLength: TAMANHO_TAG });
  decifra.setAAD(dadosAutenticados(cabecalho));
  return decifra;
}

/** Os parametros de derivacao como eles saem do cabecalho ja validado. */
export function parametrosDoCabecalho(cabecalho: CabecalhoDeBackup): ParametrosDeDerivacao {
  return {
    N: cabecalho.kdf.N,
    r: cabecalho.kdf.r,
    p: cabecalho.kdf.p,
    sal: Buffer.from(cabecalho.kdf.sal, "base64"),
  };
}

export function ivDoCabecalho(cabecalho: CabecalhoDeBackup): Buffer {
  return Buffer.from(cabecalho.cifra.iv, "base64");
}

/**
 * Comparacao de tags em tempo constante.
 *
 * O Node ja compara a tag internamente no `final()`; esta funcao existe para
 * quem precisa conferir uma tag fora do fluxo de decifragem - e existe em tempo
 * constante porque comparacao de segredo com `===` vaza informacao pelo tempo,
 * e nao custa nada faze-la direito.
 */
export function tagsIguais(a: Buffer, b: Buffer): boolean {
  return a.length === b.length && timingSafeEqual(a, b);
}
