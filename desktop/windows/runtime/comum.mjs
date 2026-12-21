/**
 * Pecas comuns da instalacao Windows: caminhos, portas, segredos e o ambiente
 * de cada servico.
 *
 * Sem dependencia nenhuma alem do proprio Node, de proposito: este arquivo roda
 * DENTRO do instalador, com o `node.exe` embarcado, antes de existir banco,
 * `node_modules` ou qualquer outra coisa. Tudo o que e decisao (e nao chamada
 * ao Windows) mora aqui, para poder ser testado em qualquer maquina.
 */
import { generateKeyPairSync, randomBytes } from "node:crypto";
import { join } from "node:path";

/**
 * Portas, todas em 127.0.0.1.
 *
 * Fora das portas de costume (3000, 3001, 5432) porque o notebook da loja pode
 * ja ter outro programa nelas - um PostgreSQL de outro sistema, por exemplo -,
 * e porta ocupada aparece como servico reiniciando em laco, nao como erro claro.
 */
export const PORTAS = Object.freeze({ telas: 43100, api: 43101, banco: 43102 });

/** Nomes dos servicos do Windows. Aparecem em services.msc. */
export const SERVICOS = Object.freeze({
  banco: "NexoraBanco",
  api: "NexoraApi",
  telas: "NexoraTelas",
  backup: "NexoraBackup",
});

export const NOME_DO_BANCO = "nexora";

/**
 * Onde cada coisa fica.
 *
 * `instalacao` e o que o instalador substitui a cada versao (Arquivos de
 * Programas). `dados` e o que NUNCA e substituido nem apagado, nem pela
 * desinstalacao (ProgramData): banco, configuracao, backups. Misturar os dois
 * faria uma atualizacao ou uma desinstalacao levar o banco da loja junto.
 */
export function caminhos(instalacao, dados) {
  const app = join(instalacao, "app");
  return {
    instalacao,
    dados,
    node: join(instalacao, "node", "node.exe"),
    pgBin: join(instalacao, "pgsql", "bin"),
    winsw: join(instalacao, "servicos", "WinSW.exe"),
    // Os executaveis e XML dos servicos ficam em Arquivos de Programas, e nao
    // em ProgramData: ali qualquer usuario do Windows pode criar arquivo por
    // padrao, e um executavel de servico que um usuario comum consegue trocar
    // e uma porta para rodar codigo como servico.
    servicos: join(instalacao, "servicos"),
    runtime: join(instalacao, "runtime"),
    api: join(app, "api"),
    apiMain: join(app, "api", "dist", "main.js"),
    apiMigrate: join(app, "api", "dist", "migrate.js"),
    apiBackup: join(app, "api", "dist", "backup.js"),
    migrations: join(app, "api", "database", "migrations"),
    modulos: join(app, "api", "modules"),
    telas: join(app, "web"),
    telasServidor: join(app, "web", "apps", "web", "server.js"),
    telasCache: join(app, "web", "apps", "web", ".next"),
    config: join(dados, "config"),
    arquivoConfig: join(dados, "config", "nexora.env"),
    jwtPrivada: join(dados, "config", "jwt-private.pem"),
    jwtPublica: join(dados, "config", "jwt-public.pem"),
    licenca: join(dados, "config", "instancia.nexora-license"),
    banco: join(dados, "banco"),
    backups: join(dados, "backups"),
    // Numa pasta propria: o rodizio do backup diario conta os `.nxbk` de
    // `backups` e apagaria a copia de antes da atualizacao no 15o dia - ou,
    // pior, a contaria como um dos 14 e apagaria um diario no lugar.
    backupsAntesDeAtualizar: join(dados, "backups", "antes-de-atualizar"),
    logs: join(dados, "logs"),
  };
}

/**
 * Le o arquivo de configuracao: `CHAVE=valor`, uma por linha.
 *
 * Sem aspas, sem interpolacao, sem `export`. Os valores que este instalador
 * grava sao hexadecimais e numeros; um formato mais rico so abriria espaco para
 * um valor ser lido diferente do que foi escrito.
 */
export function lerConfig(texto) {
  const config = {};
  for (const bruta of texto.split(/\r?\n/)) {
    const linha = bruta.trim();
    if (!linha || linha.startsWith("#")) continue;
    const igual = linha.indexOf("=");
    if (igual <= 0) throw new Error(`linha invalida na configuracao: "${linha}"`);
    config[linha.slice(0, igual).trim()] = linha.slice(igual + 1).trim();
  }
  return config;
}

export function escreverConfig(config) {
  const linhas = [
    "# Configuracao do NEXORA nesta maquina. Gerada pelo instalador.",
    "#",
    "# NAO APAGUE NEM REGERE. Estas senhas abrem o banco e os backups: perdidas,",
    "# o banco fica inacessivel e os backups viram arquivos que ninguem abre.",
    "# Guarde uma copia de BACKUP_PASSPHRASE fora deste computador.",
    "",
  ];
  for (const [chave, valor] of Object.entries(config)) {
    if (/[\r\n]/.test(String(valor))) throw new Error(`valor com quebra de linha em ${chave}`);
    linhas.push(`${chave}=${valor}`);
  }
  return `${linhas.join("\r\n")}\r\n`;
}

/**
 * Senhas e chaves de uma instalacao nova.
 *
 * Hexadecimal, e nao base64: `/` e `+` quebram a URL de conexao do PostgreSQL,
 * e o sintoma - "autenticacao falhou" com a senha certa - custa horas
 * (INSTALL.md 5).
 */
export function gerarSegredos(aleatorio = randomBytes) {
  const senha = () => aleatorio(24).toString("hex");
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  return {
    config: {
      POSTGRES_SUPERUSER_PASSWORD: senha(),
      NEXORA_OWNER_PASSWORD: senha(),
      NEXORA_APP_PASSWORD: senha(),
      NEXORA_BACKUP_PASSWORD: senha(),
      BACKUP_PASSPHRASE: aleatorio(32).toString("hex"),
      // Meio-dia, e nao a madrugada do compose: o servidor aqui e um notebook,
      // e notebook desligado a noite significaria nunca haver backup.
      BACKUP_HOUR: "12",
      BACKUP_KEEP: "14",
    },
    jwtPrivada: privateKey.export({ type: "pkcs8", format: "pem" }),
    jwtPublica: publicKey.export({ type: "spki", format: "pem" }),
  };
}

const CHAVES_OBRIGATORIAS = [
  "POSTGRES_SUPERUSER_PASSWORD",
  "NEXORA_OWNER_PASSWORD",
  "NEXORA_APP_PASSWORD",
  "NEXORA_BACKUP_PASSWORD",
  "BACKUP_PASSPHRASE",
];

/**
 * Senhas que versoes novas passaram a exigir, acrescentadas a uma configuracao
 * existente. So ACRESCENTA: nenhuma chave que ja existe e tocada, porque
 * regerar uma senha deixa o banco ou os backups sem abrir (INSTALL.md 4).
 * A do papel de backup e uma senha de papel do banco, que o configurador
 * reafirma no mesmo passo; nao abre nada que ja exista.
 */
export function completarConfig(config, aleatorio = randomBytes) {
  const acrescentadas = [];
  const completa = { ...config };
  if (!completa.NEXORA_BACKUP_PASSWORD) {
    completa.NEXORA_BACKUP_PASSWORD = aleatorio(24).toString("hex");
    acrescentadas.push("NEXORA_BACKUP_PASSWORD");
  }
  return { config: completa, acrescentadas };
}

export function conferirConfig(config) {
  const faltando = CHAVES_OBRIGATORIAS.filter((c) => !config[c]);
  if (faltando.length > 0) {
    throw new Error(`configuracao incompleta, faltando: ${faltando.join(", ")}`);
  }
  for (const chave of CHAVES_OBRIGATORIAS) {
    if (!/^[0-9a-f]{32,}$/.test(config[chave])) {
      throw new Error(`${chave} nao tem o formato que o instalador grava`);
    }
  }
}

export function urlDoBanco(usuario, senha, porta = PORTAS.banco) {
  return `postgresql://${usuario}:${senha}@127.0.0.1:${porta}/${NOME_DO_BANCO}`;
}

/**
 * O ambiente de cada servico.
 *
 * Montado do zero, e nao herdado do processo: o servico roda como conta de
 * servico do Windows, e uma variavel que por acaso existisse ali - um
 * `NODE_ENV=development` deixado por outro programa - ligaria as permissoes de
 * desenvolvimento do licenciamento numa loja de verdade.
 */
export function ambienteDoServico(servico, config, c, base = {}) {
  const comum = {
    SystemRoot: base.SystemRoot,
    TEMP: base.TEMP,
    TMP: base.TMP,
    NODE_ENV: "production",
    NEXT_TELEMETRY_DISABLED: "1",
  };

  switch (servico) {
    case "api":
      return limpar({
        ...comum,
        API_HOST: "127.0.0.1",
        API_PORT: String(PORTAS.api),
        DATABASE_URL: urlDoBanco("nexora_app", config.NEXORA_APP_PASSWORD),
        JWT_PRIVATE_KEY_PATH: c.jwtPrivada,
        JWT_PUBLIC_KEY_PATH: c.jwtPublica,
        LICENSE_FILE_PATH: c.licenca,
        MIGRATIONS_DIR: c.migrations,
        MODULES_DIR: c.modulos,
        // A API so e chamada pelo servidor das telas, na mesma maquina. Nao ha
        // proxy na frente, entao nenhum cabecalho X-Forwarded-For e confiavel.
        TRUST_PROXY_HOPS: "0",
      });
    case "telas":
      return limpar({
        ...comum,
        HOSTNAME: "127.0.0.1",
        PORT: String(PORTAS.telas),
        API_INTERNAL_URL: `http://127.0.0.1:${PORTAS.api}`,
      });
    case "backup":
    case "backup-agora":
      return limpar({
        ...comum,
        // `pg_dump` e chamado pelo nome: o binario embarcado precisa vir antes
        // de qualquer outro PostgreSQL que exista na maquina, porque versao mais
        // antiga recusa com "server version mismatch" (BACKUP.md 7).
        PATH: [c.pgBin, base.PATH].filter(Boolean).join(";"),
        // O papel de backup, e nao o dono: com FORCE RLS, o pg_dump do dono
        // falha em toda tabela com policy (bootstrap-roles.sh, BACKUP.md 7).
        BACKUP_DATABASE_URL: urlDoBanco("nexora_backup", config.NEXORA_BACKUP_PASSWORD),
        BACKUP_PASSPHRASE: config.BACKUP_PASSPHRASE,
        BACKUP_HOUR: config.BACKUP_HOUR ?? "12",
        BACKUP_KEEP: config.BACKUP_KEEP ?? "14",
        MIGRATIONS_DIR: c.migrations,
        MODULES_DIR: c.modulos,
      });
    case "migrate":
      return limpar({
        ...comum,
        MIGRATION_DATABASE_URL: urlDoBanco("nexora_owner", config.NEXORA_OWNER_PASSWORD),
        MIGRATIONS_DIR: c.migrations,
        MODULES_DIR: c.modulos,
      });
    default:
      throw new Error(`servico desconhecido: ${servico}`);
  }
}

/** `antes-2026-12-21T13-05-09-123Z.nxbk`: ordena por nome na ordem do tempo. */
export function nomeDoBackupAntes(data) {
  return `antes-${data.toISOString().replace(/[:.]/g, "-")}.nxbk`;
}

/** Quantas copias de antes de atualizar ficam: as tres ultimas versoes. */
export const BACKUPS_ANTES_GUARDADOS = 3;

/**
 * Os arquivos a apagar para sobrarem so os `guardar` mais novos. So `.nxbk`
 * com o prefixo deste rodizio: nada que alguem tenha posto na pasta a mao.
 */
export function backupsAntesParaApagar(nomes, guardar = BACKUPS_ANTES_GUARDADOS) {
  if (!Number.isInteger(guardar) || guardar < 1) throw new Error(`guardar invalido: ${guardar}`);
  const nossos = nomes.filter((n) => /^antes-.*\.nxbk$/.test(n)).sort();
  return nossos.slice(0, Math.max(0, nossos.length - guardar));
}

/** O que cada servico executa, e de onde. */
export function alvoDoServico(servico, c) {
  switch (servico) {
    case "api":
      return { arquivo: c.apiMain, pasta: c.api, argumentos: [] };
    case "telas":
      return { arquivo: c.telasServidor, pasta: c.telas, argumentos: [] };
    case "backup":
      return { arquivo: c.apiBackup, pasta: c.api, argumentos: ["agendar", "--pasta", c.backups] };
    case "backup-agora":
      return {
        arquivo: c.apiBackup,
        pasta: c.api,
        argumentos: [
          "criar",
          "--destino",
          join(c.backupsAntesDeAtualizar, nomeDoBackupAntes(new Date())),
        ],
      };
    case "migrate":
      return { arquivo: c.apiMigrate, pasta: c.api, argumentos: [] };
    default:
      throw new Error(`servico desconhecido: ${servico}`);
  }
}

function limpar(objeto) {
  return Object.fromEntries(Object.entries(objeto).filter(([, v]) => v !== undefined));
}

function xml(texto) {
  return String(texto)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * Configuracao do WinSW para um servico Node.
 *
 * Os SEGREDOS nao entram aqui: o XML so diz "rode servico.mjs api", e e o
 * servico.mjs que le o arquivo de configuracao protegido. Um XML com senha
 * seria mais um arquivo para proteger, e o primeiro que alguem copiaria para
 * "mandar para o suporte".
 */
export function xmlDoServico({ id, nome, descricao, c, servico, depende = [] }) {
  const argumentos = [
    `"${join(c.runtime, "servico.mjs")}"`,
    servico,
    "--instalacao",
    `"${c.instalacao}"`,
    "--dados",
    `"${c.dados}"`,
  ].join(" ");

  return [
    "<service>",
    `  <id>${xml(id)}</id>`,
    `  <name>${xml(nome)}</name>`,
    `  <description>${xml(descricao)}</description>`,
    `  <executable>${xml(c.node)}</executable>`,
    `  <arguments>${xml(argumentos)}</arguments>`,
    `  <workingdirectory>${xml(c.runtime)}</workingdirectory>`,
    "  <startmode>Automatic</startmode>",
    ...depende.map((d) => `  <depend>${xml(d)}</depend>`),
    // Caiu, volta. Os tres atrasos crescem para que um defeito que derruba a
    // partida nao vire um laco consumindo o notebook inteiro.
    '  <onfailure action="restart" delay="5 sec"/>',
    '  <onfailure action="restart" delay="30 sec"/>',
    '  <onfailure action="restart" delay="2 min"/>',
    "  <resetfailure>1 hour</resetfailure>",
    "  <stoptimeout>20 sec</stoptimeout>",
    `  <logpath>${xml(c.logs)}</logpath>`,
    // Log que cresce sem limite enche o disco do notebook em silencio, e disco
    // cheio e o que para o backup (BACKUP.md 5).
    '  <log mode="roll-by-size">',
    "    <sizeThreshold>10240</sizeThreshold>",
    "    <keepFiles>5</keepFiles>",
    "  </log>",
    "</service>",
    "",
  ].join("\r\n");
}

/** O SQL que estabelece os dois papeis. Espelha database/scripts/bootstrap-roles.sh. */
export function sqlDosPapeis(config) {
  for (const chave of ["NEXORA_OWNER_PASSWORD", "NEXORA_APP_PASSWORD", "NEXORA_BACKUP_PASSWORD"]) {
    // As senhas entram no SQL como literal. O formato hexadecimal e o que torna
    // isso seguro, entao ele e conferido aqui, e nao presumido.
    if (!/^[0-9a-f]+$/.test(config[chave] ?? "")) throw new Error(`${chave} invalida`);
  }
  return `
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'nexora_owner') THEN
    CREATE ROLE nexora_owner LOGIN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'nexora_app') THEN
    CREATE ROLE nexora_app LOGIN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'nexora_backup') THEN
    CREATE ROLE nexora_backup LOGIN;
  END IF;
END
$$;

-- Reafirmado a cada instalacao e atualizacao: um ALTER manual nao sobrevive.
ALTER ROLE nexora_owner NOSUPERUSER NOBYPASSRLS NOCREATEROLE PASSWORD '${config.NEXORA_OWNER_PASSWORD}';
ALTER ROLE nexora_app   NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB PASSWORD '${config.NEXORA_APP_PASSWORD}';
-- O backup le tudo e nao escreve nada. BYPASSRLS porque o pg_dump desliga
-- row_security e ERRA quando uma policy se aplicaria a quem conecta.
ALTER ROLE nexora_backup NOSUPERUSER BYPASSRLS NOCREATEROLE NOCREATEDB PASSWORD '${config.NEXORA_BACKUP_PASSWORD}';
GRANT pg_read_all_data TO nexora_backup;
GRANT CONNECT ON DATABASE "${NOME_DO_BANCO}" TO nexora_backup;

GRANT CONNECT ON DATABASE "${NOME_DO_BANCO}" TO nexora_owner, nexora_app;
GRANT USAGE, CREATE ON SCHEMA public TO nexora_owner;
GRANT USAGE ON SCHEMA public TO nexora_app;

ALTER DEFAULT PRIVILEGES FOR ROLE nexora_owner IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO nexora_app;
ALTER DEFAULT PRIVILEGES FOR ROLE nexora_owner IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO nexora_app;
`;
}

/**
 * Ajustes do postgresql.conf.
 *
 * `listen_addresses = 'localhost'`: o banco nunca e alcancavel pela rede da
 * loja, a mesma regra do compose (ARCHITECTURE.md 3.1).
 */
export function confDoBanco() {
  return [
    "",
    "# --- NEXORA ---",
    "listen_addresses = 'localhost'",
    `port = ${PORTAS.banco}`,
    "password_encryption = scram-sha-256",
    // Um notebook de 8 GB divide a memoria com o Windows, o navegador e o
    // resto do sistema. Valores modestos e explicitos, em vez do padrao de
    // servidor dedicado.
    "shared_buffers = 256MB",
    "max_connections = 50",
    "logging_collector = on",
    "log_directory = 'log'",
    "log_rotation_size = 10MB",
    "log_truncate_on_rotation = on",
    "",
  ].join("\n");
}
