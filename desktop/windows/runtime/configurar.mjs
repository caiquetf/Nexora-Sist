/**
 * Configura o NEXORA nesta maquina. Chamado pelo instalador, como administrador.
 *
 *   node configurar.mjs instalar --instalacao <dir> --dados <dir>
 *   node configurar.mjs remover  --instalacao <dir> --dados <dir>
 *
 * `instalar` serve para instalacao nova E para atualizacao, e pode ser repetido:
 * cada passo confere o que ja existe antes de agir. A regra que manda em tudo:
 * NADA aqui apaga ou regera o que ja existe em `dados`. Senha regerada e banco
 * que ninguem abre, e backups que viram arquivos ilegiveis (INSTALL.md 4).
 *
 * `remover` tira os servicos e deixa os dados. Desinstalar o programa nao pode
 * levar o banco da loja junto - CLAUDE.md, regra 1: os dados sao do cliente.
 *
 * Fora do Windows (so para teste), `--pg-bin` aponta os binarios do PostgreSQL
 * e o banco sobe por `pg_ctl start`; os servicos Node nao sao registrados.
 */
import { spawnSync } from "node:child_process";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import {
  NOME_DO_BANCO,
  PORTAS,
  SERVICOS,
  backupsAntesParaApagar,
  caminhos,
  completarConfig,
  conferirConfig,
  confDoBanco,
  escreverConfig,
  gerarSegredos,
  lerConfig,
  sqlDosPapeis,
  xmlDoServico,
} from "./comum.mjs";

const WINDOWS = process.platform === "win32";

/** A versao principal do PostgreSQL embarcado. Ver `conferirVersaoDoBanco`. */
export const VERSAO_PRINCIPAL_DO_BANCO = "17";

// SIDs, e nao nomes: num Windows em portugues "NT AUTHORITY\SYSTEM" se chama
// "AUTORIDADE NT\SISTEMA", e o icacls com o nome em ingles falha.
const SID = {
  sistema: "*S-1-5-18",
  servicoLocal: "*S-1-5-19",
  servicoDeRede: "*S-1-5-20",
  administradores: "*S-1-5-32-544",
};

function passo(texto) {
  process.stdout.write(`[nexora] ${texto}\n`);
}

function exe(nome, c) {
  return join(c.pgBin, WINDOWS ? `${nome}.exe` : nome);
}

/** Roda e falha alto. `entrada` vai pelo stdin: senha nunca na linha de comando. */
function rodar(comando, argumentos, { entrada, ambiente, aceitar = [0], silencioso = false } = {}) {
  const r = spawnSync(comando, argumentos, {
    input: entrada,
    env: ambiente ?? process.env,
    encoding: "utf8",
    windowsHide: true,
  });
  if (r.error) throw new Error(`${comando}: ${r.error.message}`);
  if (!aceitar.includes(r.status)) {
    const saida = `${r.stdout ?? ""}${r.stderr ?? ""}`.trim();
    throw new Error(`${comando} ${argumentos.join(" ")} terminou com ${r.status}\n${saida}`);
  }
  if (!silencioso && r.stdout?.trim()) process.stdout.write(r.stdout);
  return r;
}

function permissoes(pasta, concessoes) {
  if (!WINDOWS) return;
  // `/inheritance:r` corta o que vem de cima: ProgramData deixa qualquer
  // usuario ler, e nesta pasta estao o banco e as senhas.
  //
  // So na PASTA, sem `/T`. Com `/T`, cada arquivo que ja existia perdia a
  // heranca e recebia concessoes `(OI)(CI)` - que so valem para pasta -, e
  // ficava sem acesso para ninguem: nem o administrador lia o log da
  // instalacao, e os arquivos que o initdb acabara de criar ficariam fora do
  // alcance do proprio PostgreSQL.
  rodar("icacls", [pasta, "/inheritance:r", "/grant:r", ...concessoes, "/C", "/Q"], {
    silencioso: true,
  });
  // O conteudo passa a HERDAR da pasta, que e o que o Windows faz com tudo o
  // que for criado nela daqui em diante.
  if (readdirSync(pasta).length > 0) {
    rodar("icacls", [join(pasta, "*"), "/reset", "/T", "/C", "/Q"], { silencioso: true });
  }
}

const total = (sid) => `${sid}:(OI)(CI)F`;
const modificar = (sid) => `${sid}:(OI)(CI)M`;
const ler = (sid) => `${sid}:(OI)(CI)RX`;

// ---------------------------------------------------------------------------
// Configuracao e segredos
// ---------------------------------------------------------------------------

function prepararPastas(c) {
  for (const pasta of [c.dados, c.config, c.backups, c.logs]) mkdirSync(pasta, { recursive: true });

  permissoes(c.config, [total(SID.sistema), total(SID.administradores), ler(SID.servicoLocal)]);
  permissoes(c.backups, [
    total(SID.sistema),
    total(SID.administradores),
    modificar(SID.servicoLocal),
  ]);
  permissoes(c.logs, [total(SID.sistema), total(SID.administradores), modificar(SID.servicoLocal)]);
}

export function carregarOuCriarConfig(c, { gerar = gerarSegredos } = {}) {
  if (existsSync(c.arquivoConfig)) {
    const lida = lerConfig(readFileSync(c.arquivoConfig, "utf8"));
    const { config, acrescentadas } = completarConfig(lida);
    conferirConfig(config);
    if (acrescentadas.length > 0) {
      // Sobrescrever o arquivo mantem a permissao dele (so SYSTEM e
      // administradores): writeFileSync nao recria a ACL.
      writeFileSync(c.arquivoConfig, escreverConfig(config));
      passo(`configuracao existente mantida, com ${acrescentadas.join(", ")} acrescentada`);
    } else {
      passo("configuracao existente mantida (atualizacao)");
    }
    return { config, nova: false };
  }

  // Banco sem configuracao: as senhas que o abrem se perderam. Gerar novas aqui
  // nao abriria o banco antigo e ainda poderia levar alguem a apagar a pasta
  // para "resolver". Para, e diz o que fazer.
  if (existsSync(join(c.banco, "PG_VERSION"))) {
    throw new Error(
      `Existe um banco em ${c.banco}, mas nao a configuracao em ${c.arquivoConfig}. ` +
        "Sem ela as senhas do banco se perderam. Restaure o arquivo nexora.env de uma " +
        "copia; nao apague a pasta do banco.",
    );
  }

  const segredos = gerar();
  writeFileSync(c.jwtPrivada, segredos.jwtPrivada, { mode: 0o600 });
  writeFileSync(c.jwtPublica, segredos.jwtPublica, { mode: 0o644 });
  // A configuracao por ultimo: se algo falhar antes, a proxima tentativa ainda
  // enxerga uma instalacao nova, e nao uma configuracao sem as chaves.
  writeFileSync(c.arquivoConfig, escreverConfig(segredos.config), { mode: 0o600 });
  passo("senhas e chaves geradas nesta maquina");
  return { config: segredos.config, nova: true };
}

// ---------------------------------------------------------------------------
// Banco
// ---------------------------------------------------------------------------

export function conferirVersaoDoBanco(c) {
  const arquivo = join(c.banco, "PG_VERSION");
  if (!existsSync(arquivo)) return;
  const versao = readFileSync(arquivo, "utf8").trim();
  // Troca de versao PRINCIPAL exige pg_upgrade. Subir o servico com os
  // binarios novos sobre a pasta antiga falha em laco, e o caminho "natural"
  // para quem ve isso seria apagar a pasta.
  if (versao !== VERSAO_PRINCIPAL_DO_BANCO) {
    throw new Error(
      `O banco em ${c.banco} e do PostgreSQL ${versao}, e este instalador traz o ` +
        `${VERSAO_PRINCIPAL_DO_BANCO}. A migracao entre versoes principais precisa ser ` +
        "feita a parte; nada foi alterado.",
    );
  }
}

function criarBanco(c, config) {
  if (existsSync(join(c.banco, "PG_VERSION"))) {
    passo("banco existente mantido");
    return;
  }
  mkdirSync(c.banco, { recursive: true });

  // A senha do superusuario vai por arquivo, que vive so durante o initdb - na
  // linha de comando ela apareceria para qualquer processo.
  //
  // Na pasta temporaria do PROPRIO usuario, e nao na pasta protegida da
  // configuracao: no Windows o initdb abre mao do grupo Administradores antes
  // de rodar (recusa criar banco como administrador), e a pasta protegida so
  // admite administradores e servicos. O primeiro teste numa maquina Windows
  // parou aqui com "Permission denied". `mkdtemp` cria uma pasta nova, com nome
  // sorteado, que so esse usuario le.
  const pastaSenha = mkdtempSync(join(tmpdir(), "nexora-initdb-"));
  const arquivoSenha = join(pastaSenha, "senha");
  writeFileSync(arquivoSenha, config.POSTGRES_SUPERUSER_PASSWORD, { mode: 0o600, flag: "wx" });
  try {
    passo("criando o banco de dados");
    rodar(
      exe("initdb", c),
      [
        "-D",
        c.banco,
        "-U",
        "postgres",
        `--pwfile=${arquivoSenha}`,
        "--auth=scram-sha-256",
        "--encoding=UTF8",
        // Ordenacao em portugues pelo ICU, que e igual em qualquer Windows: o
        // nome de locale do Windows muda com o idioma do sistema, e "Ágata"
        // depois de "Zélia" numa lista de clientes nao e o que a loja espera.
        "--locale-provider=icu",
        "--icu-locale=pt-BR",
        "--locale=C",
      ],
      { silencioso: true },
    );
  } finally {
    rmSync(pastaSenha, { recursive: true, force: true });
  }
  appendFileSync(join(c.banco, "postgresql.conf"), confDoBanco());
}

function servicoExiste(nome) {
  return rodar("sc.exe", ["query", nome], { aceitar: [0, 1060], silencioso: true }).status === 0;
}

function subirBanco(c) {
  if (WINDOWS) {
    permissoes(c.banco, [total(SID.sistema), total(SID.administradores), total(SID.servicoDeRede)]);
    if (!servicoExiste(SERVICOS.banco)) {
      passo("registrando o servico do banco");
      rodar(exe("pg_ctl", c), [
        "register",
        "-N",
        SERVICOS.banco,
        "-U",
        "NT AUTHORITY\\NetworkService",
        "-D",
        c.banco,
        "-S",
        "auto",
        "-w",
      ]);
    }
    rodar("sc.exe", ["start", SERVICOS.banco], { aceitar: [0, 1056], silencioso: true });
  } else {
    rodar(exe("pg_ctl", c), ["-D", c.banco, "-l", join(c.logs, "banco.log"), "-w", "start"], {
      aceitar: [0, 1],
    });
  }

  passo("esperando o banco responder");
  for (let i = 0; i < 60; i++) {
    const r = spawnSync(exe("pg_isready", c), ["-h", "127.0.0.1", "-p", String(PORTAS.banco)], {
      windowsHide: true,
    });
    if (r.status === 0) return;
    sleep(1000);
  }
  throw new Error("o banco nao respondeu em 60 segundos; veja os logs em " + join(c.banco, "log"));
}

function psql(c, config, banco, sql) {
  return rodar(
    exe("psql", c),
    [
      "-h",
      "127.0.0.1",
      "-p",
      String(PORTAS.banco),
      "-U",
      "postgres",
      "-d",
      banco,
      "-v",
      "ON_ERROR_STOP=1",
      "-X",
      "-q",
      "-t",
      "-A",
    ],
    {
      entrada: sql,
      ambiente: { ...process.env, PGPASSWORD: config.POSTGRES_SUPERUSER_PASSWORD },
      silencioso: true,
    },
  ).stdout.trim();
}

/** Devolve se o banco do NEXORA ja existia: e o que separa atualizar de instalar. */
function prepararPapeis(c, config) {
  const existe = psql(
    c,
    config,
    "postgres",
    `SELECT 1 FROM pg_database WHERE datname = '${NOME_DO_BANCO}';`,
  );
  if (existe !== "1") {
    psql(
      c,
      config,
      "postgres",
      `CREATE DATABASE "${NOME_DO_BANCO}" TEMPLATE template0 ENCODING 'UTF8';`,
    );
  }
  psql(c, config, NOME_DO_BANCO, sqlDosPapeis(config));
  passo("papeis nexora_owner e nexora_app conferidos");
  return existe === "1";
}

/**
 * Backup ANTES das migrations de uma atualizacao. Se ele falhar, a
 * atualizacao para aqui: os arquivos novos ja foram copiados, mas o banco
 * continua exatamente como estava, e migrar sem copia seria trocar uma tela
 * nova pelo risco de perder a loja.
 */
function backupAntesDeAtualizar(c) {
  passo("backup do banco antes de atualizar");
  mkdirSync(c.backupsAntesDeAtualizar, { recursive: true });
  rodar(process.execPath, [
    join(c.runtime, "servico.mjs"),
    "backup-agora",
    "--instalacao",
    c.instalacao,
    "--dados",
    c.dados,
  ]);
  for (const nome of backupsAntesParaApagar(readdirSync(c.backupsAntesDeAtualizar))) {
    rmSync(join(c.backupsAntesDeAtualizar, nome));
  }
}

function aplicarMigrations(c) {
  passo("aplicando as migrations");
  rodar(process.execPath, [
    join(c.runtime, "servico.mjs"),
    "migrate",
    "--instalacao",
    c.instalacao,
    "--dados",
    c.dados,
  ]);
}

// ---------------------------------------------------------------------------
// Servicos Node
// ---------------------------------------------------------------------------

const SERVICOS_NODE = [
  {
    servico: "api",
    id: SERVICOS.api,
    nome: "NEXORA - API",
    descricao: "Regras de negocio do NEXORA. Escuta apenas nesta maquina.",
    depende: [SERVICOS.banco],
  },
  {
    servico: "telas",
    id: SERVICOS.telas,
    nome: "NEXORA - Telas",
    descricao: "Interface do NEXORA, aberta pelo icone da area de trabalho.",
    depende: [SERVICOS.api],
  },
  {
    servico: "backup",
    id: SERVICOS.backup,
    nome: "NEXORA - Backup",
    descricao: "Backup cifrado e diario do banco do NEXORA.",
    depende: [SERVICOS.banco],
  },
];

function registrarServicosNode(c) {
  permissoes(c.telasCache, [
    total(SID.sistema),
    total(SID.administradores),
    modificar(SID.servicoLocal),
    ler("*S-1-5-32-545"),
  ]);

  for (const s of SERVICOS_NODE) {
    const exeServico = join(c.servicos, `${s.id}.exe`);
    writeFileSync(exeServico, readFileSync(c.winsw));
    writeFileSync(join(c.servicos, `${s.id}.xml`), xmlDoServico({ ...s, c }));

    if (servicoExiste(s.id)) {
      // O XML pode ter mudado de uma versao para outra; o WinSW so le o
      // registro do Windows na instalacao do servico.
      rodar(exeServico, ["stop"], { aceitar: [0, 1], silencioso: true });
      rodar(exeServico, ["uninstall"], { silencioso: true });
    }
    rodar(exeServico, ["install"], { silencioso: true });
    // Conta de servico sem privilegio: um defeito na API nao vira controle da
    // maquina. O nome em ingles e aceito pelo Windows em qualquer idioma.
    rodar("sc.exe", ["config", s.id, "obj=", "NT AUTHORITY\\LocalService", "password=", ""], {
      silencioso: true,
    });
    passo(`servico ${s.id} registrado`);
  }

  for (const s of SERVICOS_NODE) {
    rodar("sc.exe", ["start", s.id], { aceitar: [0, 1056], silencioso: true });
  }
}

async function esperarSaude() {
  const alvos = [
    { nome: "API", url: `http://127.0.0.1:${PORTAS.api}/api/v1/health` },
    { nome: "telas", url: `http://127.0.0.1:${PORTAS.telas}/entrar` },
  ];
  for (const alvo of alvos) {
    passo(`esperando ${alvo.nome} responder`);
    let ultimo = "sem resposta";
    for (let i = 0; i < 180; i++) {
      try {
        const r = await fetch(alvo.url, { redirect: "manual" });
        if (r.status < 500) {
          ultimo = null;
          break;
        }
        ultimo = `HTTP ${r.status}`;
      } catch (erro) {
        ultimo = erro instanceof Error ? erro.message : String(erro);
      }
      sleep(1000);
    }
    if (ultimo) throw new Error(`${alvo.nome} nao respondeu em 3 minutos (${ultimo})`);
  }
}

// ---------------------------------------------------------------------------
// Comandos
// ---------------------------------------------------------------------------

async function instalar(c) {
  prepararPastas(c);
  conferirVersaoDoBanco(c);
  const { config } = carregarOuCriarConfig(c);
  criarBanco(c, config);
  subirBanco(c);
  if (prepararPapeis(c, config)) backupAntesDeAtualizar(c);
  aplicarMigrations(c);

  if (!WINDOWS) {
    passo("fora do Windows: servicos Node nao registrados (modo de teste)");
    return;
  }
  registrarServicosNode(c);
  await esperarSaude();
  passo("pronto");
}

function remover(c) {
  if (!WINDOWS) throw new Error("remover so existe no Windows");
  for (const s of [...SERVICOS_NODE].reverse()) {
    const exeServico = join(c.servicos, `${s.id}.exe`);
    if (!servicoExiste(s.id)) continue;
    rodar("sc.exe", ["stop", s.id], { aceitar: [0, 1062], silencioso: true });
    // `sc stop` so pede. Remover um servico ainda parando deixa-o "marcado para
    // exclusao" ate o proximo reinicio, e uma reinstalacao nesse meio tempo
    // falha ao registrar o mesmo nome.
    esperarParada(s.id);
    if (existsSync(exeServico))
      rodar(exeServico, ["uninstall"], { aceitar: [0, 1], silencioso: true });
    else rodar("sc.exe", ["delete", s.id], { silencioso: true });
  }
  if (servicoExiste(SERVICOS.banco)) {
    rodar("sc.exe", ["stop", SERVICOS.banco], { aceitar: [0, 1062], silencioso: true });
    esperarParada(SERVICOS.banco);
    rodar("sc.exe", ["delete", SERVICOS.banco], { silencioso: true });
  }
  passo(`servicos removidos. Os dados continuam em ${c.dados}`);
}

function esperarParada(nome) {
  for (let i = 0; i < 30; i++) {
    const r = rodar("sc.exe", ["query", nome], { aceitar: [0, 1060], silencioso: true });
    if (r.status === 1060 || /STOPPED/.test(r.stdout)) return;
    sleep(1000);
  }
}

function sleep(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

export function lerOpcoes(argv) {
  const [comando, ...resto] = argv;
  const opcoes = {};
  for (let i = 0; i < resto.length; i += 2) {
    if (!resto[i]?.startsWith("--") || resto[i + 1] === undefined) {
      throw new Error(`argumento invalido: ${resto[i] ?? "(vazio)"}`);
    }
    opcoes[resto[i].slice(2)] = resto[i + 1];
  }
  if (!["instalar", "remover"].includes(comando)) throw new Error("use: instalar | remover");
  if (!opcoes.instalacao || !opcoes.dados)
    throw new Error("--instalacao e --dados sao obrigatorios");
  return { comando, ...opcoes };
}

async function main() {
  const opcoes = lerOpcoes(process.argv.slice(2));
  const c = caminhos(opcoes.instalacao, opcoes.dados);
  if (opcoes["pg-bin"]) c.pgBin = opcoes["pg-bin"];
  if (opcoes.comando === "instalar") await instalar(c);
  else remover(c);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main().catch((erro) => {
    console.error(`[nexora] ERRO: ${erro instanceof Error ? erro.message : erro}`);
    process.exit(1);
  });
}
