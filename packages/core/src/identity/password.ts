import { hash, verify } from "@node-rs/argon2";

/**
 * Hash de senha com Argon2id.
 *
 * Argon2id e nao bcrypt porque bcrypt trunca em 72 bytes (uma frase-senha longa
 * vira uma senha curta sem aviso) e resiste muito menos a ataque com GPU.
 * Argon2id e a recomendacao atual da OWASP e o custo de memoria e o que torna
 * o ataque em paralelo caro.
 *
 * Parametros: 64 MiB, 3 iteracoes, paralelismo 4 - o perfil da OWASP. Em um
 * servidor de PME isso custa poucas dezenas de milissegundos por login, e
 * multiplica por muito o custo de quem tentar quebrar o banco vazado.
 */
const ARGON2_OPTIONS = {
  memoryCost: 65536,
  timeCost: 3,
  parallelism: 4,
} as const;

export async function hashPassword(plain: string): Promise<string> {
  return hash(plain, ARGON2_OPTIONS);
}

/**
 * Confere a senha. Devolve `false` em qualquer falha, inclusive hash corrompido
 * ou de formato desconhecido - nunca lanca, para que o caminho de erro do login
 * seja indistinguivel do de senha errada.
 */
export async function verifyPassword(plain: string, hashed: string): Promise<boolean> {
  try {
    return await verify(hashed, plain, ARGON2_OPTIONS);
  } catch {
    return false;
  }
}

/**
 * Custo constante gasto quando o e-mail nao existe.
 *
 * Sem isso, "usuario inexistente" responde em 1 ms e "senha errada" em 50 ms, e
 * essa diferenca enumera a base de usuarios com um cronometro. O login chama
 * isto no caminho do e-mail desconhecido para que os dois custem o mesmo
 * (SECURITY.md 4).
 */
const DUMMY_HASH =
  "$argon2id$v=19$m=65536,t=3,p=4$c29tZXNhbHR2YWx1ZTEyMw$C6qFn0Ml3mE1nEFXnDvBLKzGYPfsMEPRHCPvA1lC5Zc";

export async function equalizeTiming(): Promise<void> {
  await verifyPassword("nao-importa", DUMMY_HASH);
}
