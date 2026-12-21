import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import {
  PORTAS,
  alvoDoServico,
  ambienteDoServico,
  backupsAntesParaApagar,
  caminhos,
  conferirConfig,
  escreverConfig,
  gerarSegredos,
  lerConfig,
  sqlDosPapeis,
  xmlDoServico,
} from "../comum.mjs";

const c = caminhos("C:\\Program Files\\Nexora", "C:\\ProgramData\\Nexora");

describe("configuracao", () => {
  it("o que se escreve e o que se le, inclusive com CRLF", () => {
    const { config } = gerarSegredos();
    assert.deepEqual(lerConfig(escreverConfig(config)), config);
  });

  it("recusa valor com quebra de linha, que viraria uma segunda chave", () => {
    assert.throws(() => escreverConfig({ A: "x\nNODE_ENV=development" }), /quebra de linha/);
  });

  it("recusa linha sem igual em vez de ignora-la", () => {
    assert.throws(() => lerConfig("ISTO NAO E CONFIG"), /linha invalida/);
  });

  it("as senhas geradas sao hexadecimais e diferentes entre si", () => {
    const { config, jwtPrivada, jwtPublica } = gerarSegredos();
    conferirConfig(config);
    const senhas = [
      config.POSTGRES_SUPERUSER_PASSWORD,
      config.NEXORA_OWNER_PASSWORD,
      config.NEXORA_APP_PASSWORD,
      config.BACKUP_PASSPHRASE,
    ];
    assert.equal(new Set(senhas).size, 4);
    assert.match(jwtPrivada, /BEGIN PRIVATE KEY/);
    assert.match(jwtPublica, /BEGIN PUBLIC KEY/);
  });

  it("o backup nao fica para a madrugada, quando o notebook esta desligado", () => {
    const hora = Number(gerarSegredos().config.BACKUP_HOUR);
    assert.ok(hora >= 8 && hora <= 18, `hora ${hora}`);
  });

  it("configuracao sem uma senha, ou editada a mao para outro formato, e recusada", () => {
    const { config } = gerarSegredos();
    assert.throws(() => conferirConfig({ ...config, NEXORA_APP_PASSWORD: "" }), /faltando/);
    assert.throws(
      () => conferirConfig({ ...config, NEXORA_APP_PASSWORD: "senha/com+barra" }),
      /formato/,
    );
  });
});

describe("ambiente dos servicos", () => {
  const { config } = gerarSegredos();
  const herdado = {
    NODE_ENV: "development",
    PATH: "C:\\Windows",
    SystemRoot: "C:\\Windows",
    LICENSE_PUBLIC_KEYS: "{}",
  };

  it("e sempre producao, mesmo que a maquina tenha NODE_ENV=development", () => {
    for (const s of ["api", "telas", "backup", "migrate"]) {
      const amb = ambienteDoServico(s, config, c, herdado);
      assert.equal(amb.NODE_ENV, "production", s);
      // Herdar esta variavel faria a API recusar a partida em producao, ou,
      // fora dela, aceitar uma chave de licenca que o fabricante nao controla.
      assert.equal(amb.LICENSE_PUBLIC_KEYS, undefined, s);
    }
  });

  it("a API escuta so nesta maquina e conecta pelo papel sujeito a RLS", () => {
    const amb = ambienteDoServico("api", config, c, herdado);
    assert.equal(amb.API_HOST, "127.0.0.1");
    assert.match(amb.DATABASE_URL, /^postgresql:\/\/nexora_app:/);
    assert.match(amb.DATABASE_URL, new RegExp(`@127\\.0\\.0\\.1:${PORTAS.banco}/`));
  });

  it("as telas escutam so nesta maquina e falam com a API local", () => {
    const amb = ambienteDoServico("telas", config, c, herdado);
    assert.equal(amb.HOSTNAME, "127.0.0.1");
    assert.equal(amb.API_INTERNAL_URL, `http://127.0.0.1:${PORTAS.api}`);
    assert.equal(amb.DATABASE_URL, undefined);
  });

  it("o backup usa o papel de backup, e nao o dono, e acha o pg_dump embarcado antes de qualquer outro", () => {
    const amb = ambienteDoServico("backup", config, c, herdado);
    // O dono esta sob FORCE RLS: o pg_dump dele falha em toda tabela com policy.
    assert.match(amb.BACKUP_DATABASE_URL, /^postgresql:\/\/nexora_backup:/);
    assert.ok(amb.PATH.startsWith(c.pgBin + ";"));
  });

  it("o backup de antes de atualizar usa o mesmo ambiente, e grava fora do rodizio diario", () => {
    assert.deepEqual(
      ambienteDoServico("backup-agora", config, c, herdado),
      ambienteDoServico("backup", config, c, herdado),
    );
    const alvo = alvoDoServico("backup-agora", c);
    assert.equal(alvo.argumentos[0], "criar");
    assert.ok(alvo.argumentos[2].startsWith(c.backupsAntesDeAtualizar));
    assert.match(alvo.argumentos[2], /antes-\d{4}-\d\d-\d\dT[\d-]+Z\.nxbk$/);
  });
});

describe("rodizio do backup de antes de atualizar", () => {
  it("guarda os tres mais novos e nao toca no que nao e dele", () => {
    const nomes = [
      "antes-2026-01-01T10-00-00-000Z.nxbk",
      "antes-2026-03-01T10-00-00-000Z.nxbk",
      "antes-2026-02-01T10-00-00-000Z.nxbk",
      "antes-2026-04-01T10-00-00-000Z.nxbk",
      "copia-manual.nxbk",
      "antes-anotacao.txt",
    ];
    assert.deepEqual(backupsAntesParaApagar(nomes), ["antes-2026-01-01T10-00-00-000Z.nxbk"]);
    assert.deepEqual(backupsAntesParaApagar(nomes.slice(0, 2)), []);
  });

  it("quantidade invalida e erro, e nao 'apagar tudo'", () => {
    for (const ruim of [0, -1, NaN, 1.5]) {
      assert.throws(() => backupsAntesParaApagar(["antes-a.nxbk"], ruim));
    }
  });
});

describe("XML do servico", () => {
  const { config } = gerarSegredos();
  const texto = xmlDoServico({
    id: "NexoraApi",
    nome: "A & B",
    descricao: "<x>",
    c,
    servico: "api",
    depende: ["NexoraBanco"],
  });

  it("nao carrega senha nenhuma", () => {
    for (const valor of Object.values(config)) {
      if (valor.length > 8) assert.ok(!texto.includes(valor));
    }
    assert.ok(!/postgresql:\/\//.test(texto));
  });

  it("escapa o que vira marcacao", () => {
    assert.match(texto, /<name>A &amp; B<\/name>/);
    assert.match(texto, /<description>&lt;x&gt;<\/description>/);
  });

  it("caminho com espaco vai entre aspas, e o servico depende do banco", () => {
    assert.match(texto, /&quot;C:\\Program Files\\Nexora[\\/]runtime[\\/]servico\.mjs&quot; api/);
    assert.match(texto, /--dados &quot;C:\\ProgramData\\Nexora&quot;/);
    assert.match(texto, /<depend>NexoraBanco<\/depend>/);
  });
});

describe("SQL dos papeis", () => {
  it("so o papel de backup contorna RLS, e ele so le", () => {
    const sql = sqlDosPapeis(gerarSegredos().config);
    assert.match(sql, /ALTER ROLE nexora_backup NOSUPERUSER BYPASSRLS/);
    assert.match(sql, /GRANT pg_read_all_data TO nexora_backup;/);
    assert.doesNotMatch(sql, /pg_write_all_data/);
  });

  it("nenhum dos dois papeis contorna RLS", () => {
    const sql = sqlDosPapeis(gerarSegredos().config);
    assert.match(sql, /ALTER ROLE nexora_owner NOSUPERUSER NOBYPASSRLS/);
    assert.match(sql, /ALTER ROLE nexora_app\s+NOSUPERUSER NOBYPASSRLS/);
  });

  it("recusa senha fora do formato, que entraria no SQL como literal", () => {
    const { config } = gerarSegredos();
    assert.throws(
      () => sqlDosPapeis({ ...config, NEXORA_APP_PASSWORD: "x'; DROP ROLE nexora_owner; --" }),
      /invalida/,
    );
  });
});
