import { z } from "zod";

/**
 * Configuracao validada na partida.
 *
 * O processo recusa subir com ambiente invalido, de proposito. Uma variavel
 * faltando que so aparece na primeira requisicao vira incidente no cliente; o
 * mesmo erro na partida e um log claro antes de qualquer trafego.
 */
const envSchema = z.object({
  /**
   * SEM PADRAO, de proposito - e este e o unico campo do arquivo assim.
   *
   * `NODE_ENV` nao configura so o modo de log: ele decide TRES defesas de uma
   * vez. `usesDevelopmentLicense` libera todos os modulos sem limite quando
   * nao e producao; `assertRlsEnforceable` so AVISA em vez de recusar a
   * partida; e `LICENSE_PUBLIC_KEYS` (chave publica arbitraria por variavel de
   * ambiente) passa a ser aceita.
   *
   * Com `default("development")`, um unico `env` esquecido derrubava as tres
   * em silencio. O LICENSING.md justifica a condicao dizendo que ela depende de
   * `NODE_ENV` "e nao da ausencia de uma variavel, justamente para que nao
   * exista configuracao capaz de liga-la no servidor de um cliente" - o padrao
   * fazia exatamente o contrario do que o texto prometia.
   *
   * Exigir nao quebra caminho nenhum que exista: as duas imagens gravam
   * `ENV NODE_ENV=production`, os dois composes declaram, o vitest define
   * `test`. Quem esquecer recebe uma recusa de partida com o motivo escrito.
   */
  NODE_ENV: z.enum(["development", "test", "production"], {
    error:
      "NODE_ENV e obrigatoria e precisa ser development, test ou production. " +
      "Em producao ela vale como chave de seguranca: sem ela o sistema nao sobe.",
  }),
  API_PORT: z.coerce.number().int().positive().default(3001),
  LOG_LEVEL: z.enum(["debug", "info", "warn", "error"]).default("info"),
  DATABASE_URL: z.string().min(1, "DATABASE_URL e obrigatoria"),
  /**
   * Conexoes do pool da aplicacao.
   *
   * Configuravel por dois motivos. O operacional: um servidor maior atende
   * mais requisicoes simultaneas com mais conexoes. E o que motivou: a suite
   * roda a API com UMA conexao para provar que nenhuma porta e chamada de
   * dentro de transacao - com uma so, a porta que pede a segunda trava, e o
   * defeito que em producao so aparece sob carga aparece no primeiro teste.
   */
  DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(200).default(10),

  // Par de chaves EdDSA. Obrigatorio em producao; ausente em desenvolvimento
  // gera um par efemero em memoria (ver KeysService).
  JWT_PRIVATE_KEY_PATH: z.string().optional(),
  JWT_PUBLIC_KEY_PATH: z.string().optional(),

  /** Vida do token de acesso. Curta de proposito: a revogacao real vem do nonce. */
  ACCESS_TOKEN_TTL_SECONDS: z.coerce.number().int().positive().default(900),
  /** Vida do refresh token. */
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().positive().default(30),
  /** Tentativas de login erradas antes do bloqueio temporario. */
  LOGIN_MAX_ATTEMPTS: z.coerce.number().int().positive().default(5),
  /** Duracao do bloqueio por forca bruta. */
  LOGIN_LOCK_MINUTES: z.coerce.number().int().positive().default(15),

  /**
   * Limite de requisicoes por IP.
   *
   * Configuravel porque o valor certo depende da rede do cliente: numa
   * instalacao acessada de fora, um escritorio inteiro sai por um unico IP
   * publico (NAT), e um teto pensado para um usuario derrubaria trinta. Na LAN
   * cada maquina tem o proprio IP e o padrao serve.
   *
   * `false` desliga o limitador. Existe para o ambiente de teste, onde todas as
   * requisicoes vem do mesmo IP; em producao mantenha ligado.
   */
  RATE_LIMIT_ENABLED: z
    .string()
    .default("true")
    .transform((v) => v !== "false"),
  RATE_LIMIT_DEFAULT_PER_MINUTE: z.coerce.number().int().positive().default(300),

  /**
   * Quantos proxies reversos ha na frente da API.
   *
   * O NEXORA e servido atras do proprio Nginx (infrastructure/docker), e sem
   * este ajuste `request.ip` e o endereco do Nginx para TODO mundo: o limite
   * por IP vira um balde global para a instalacao inteira e o IP gravado na
   * auditoria e sempre o do proxy.
   *
   * E um numero de saltos, nao um booleano, porque `X-Forwarded-For` e
   * cabecalho de cliente - qualquer um pode enviar. Confiar na cadeia toda
   * deixaria o atacante escolher o proprio IP e escapar do limitador. Com N
   * saltos o Express le da direita para a esquerda e ignora o que o cliente
   * escreveu.
   *
   * Padrao 0 (nao confia em nada) porque exposicao direta e a hipotese segura:
   * quem coloca proxy sabe quantos colocou. O compose de producao define 1.
   */
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(10).default(0),

  /**
   * Corpo maximo de uma requisicao.
   *
   * O padrao do Express e 100 kB, pequeno demais para a importacao de cadastros
   * - que manda o CSV no corpo. O valor precisa acompanhar o
   * `client_max_body_size` do Nginx: com o limite da aplicacao abaixo do limite
   * do proxy, o arquivo sobe inteiro pela rede para ser recusado no fim.
   */
  MAX_BODY_SIZE: z
    .string()
    .regex(/^\d+(kb|mb)$/i, "use um tamanho como 25mb")
    .default("25mb"),

  // ---- Licenciamento (LICENSING.md) ----

  /**
   * Arquivo `.nexora-license` entregue ao cliente.
   *
   * E um canal de ENTRADA, nao a fonte de verdade em execucao: na partida, se o
   * banco ainda nao tem licenca, a do arquivo e adotada e registrada. Depois
   * disso vale a do banco, que acompanha o backup do cliente e sobrevive a um
   * contentor recriado.
   */
  LICENSE_FILE_PATH: z.string().optional(),

  /**
   * Servidor de licenciamento do fabricante. VAZIO = 100% offline, que e um
   * cenario suportado e contratado, nao uma degradacao (LICENSING.md 5).
   */
  LICENSING_SERVER_URL: z.string().optional(),

  /** Intervalo do heartbeat, em minutos. Ignorado sem `LICENSING_SERVER_URL`. */
  LICENSE_HEARTBEAT_MINUTES: z.coerce.number().int().positive().default(720),

  /**
   * Chaves publicas de verificacao, em JSON `{ "key_id": "<PEM>" }`.
   *
   * SOMENTE fora de producao. Em producao as chaves sao as embarcadas no
   * artefato (licensing/keys.ts): permitir que o ambiente injete uma chave
   * confiavel transformaria uma variavel em autorizacao para assinar a propria
   * licenca. O boot recusa esta variavel quando NODE_ENV=production.
   */
  LICENSE_PUBLIC_KEYS: z.string().optional(),

  /**
   * Endereco INTERNO do sidecar fiscal (ARCHITECTURE.md 2.3).
   *
   * Vazio = emissao desligada, que e o estado de quem ainda nao contratou o
   * fiscal - e nao uma falha. O sidecar nunca publica porta no host: ele existe
   * so na rede interna do compose, porque e ele que guarda o certificado A1.
   */
  FISCAL_SIDECAR_URL: z.string().optional(),

  /**
   * Quanto esperar pelo sidecar, em milissegundos.
   *
   * Generoso de proposito: a SEFAZ e lenta em horario de pico, e um limite
   * curto transforma emissao que teria dado certo em "nao sei" - que custa uma
   * consulta e a atencao de quem esta com o cliente na frente.
   */
  FISCAL_SIDECAR_TIMEOUT_MS: z.coerce.number().int().positive().default(30_000),
});

export type Env = z.infer<typeof envSchema>;

/**
 * Ambiente do aplicador de migrations.
 *
 * Usa uma URL propria porque migration precisa do papel DONO (tem DDL),
 * enquanto a aplicacao roda pelo papel restrito. Sem `MIGRATION_DATABASE_URL`
 * cai em `DATABASE_URL`, que e o que um desenvolvedor tem em maos.
 */
const migrationEnvSchema = z.object({
  MIGRATION_DATABASE_URL: z.string().min(1),
});

export function loadMigrationEnv(source: NodeJS.ProcessEnv = process.env): {
  MIGRATION_DATABASE_URL: string;
} {
  return migrationEnvSchema.parse({
    MIGRATION_DATABASE_URL: source.MIGRATION_DATABASE_URL ?? source.DATABASE_URL,
  });
}

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const parsed = envSchema.safeParse(source);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((i) => `  - ${i.path.join(".") || "(raiz)"}: ${i.message}`)
      .join("\n");
    throw new Error(`Configuracao de ambiente invalida:\n${issues}`);
  }
  return parsed.data;
}
