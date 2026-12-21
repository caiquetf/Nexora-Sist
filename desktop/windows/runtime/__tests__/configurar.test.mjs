import { strict as assert } from "node:assert";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { caminhos, escreverConfig, gerarSegredos } from "../comum.mjs";
import { carregarOuCriarConfig, conferirVersaoDoBanco, lerOpcoes } from "../configurar.mjs";
import { lerArgumentos } from "../servico.mjs";

function maquina() {
  const raiz = mkdtempSync(join(tmpdir(), "nexora-"));
  const c = caminhos(join(raiz, "instalacao"), join(raiz, "dados"));
  mkdirSync(c.config, { recursive: true });
  return c;
}

describe("configuracao na instalacao", () => {
  it("instalacao nova gera configuracao e chaves", () => {
    const c = maquina();
    const { nova, config } = carregarOuCriarConfig(c);
    assert.equal(nova, true);
    assert.ok(readFileSync(c.arquivoConfig, "utf8").includes(config.BACKUP_PASSPHRASE));
    assert.match(readFileSync(c.jwtPrivada, "utf8"), /PRIVATE KEY/);
  });

  it("atualizacao NUNCA regera senha: os backups antigos precisam continuar abrindo", () => {
    const c = maquina();
    const primeira = carregarOuCriarConfig(c).config;
    let chamado = false;
    const segunda = carregarOuCriarConfig(c, {
      gerar: () => {
        chamado = true;
        return gerarSegredos();
      },
    });
    assert.equal(segunda.nova, false);
    assert.equal(chamado, false);
    assert.deepEqual(segunda.config, primeira);
  });

  it("a configuracao da versao anterior ganha a senha do papel de backup, e nada mais muda", () => {
    const c = maquina();
    const primeira = carregarOuCriarConfig(c).config;
    // Como a versao anterior gravava: sem NEXORA_BACKUP_PASSWORD.
    const { NEXORA_BACKUP_PASSWORD: _, ...antiga } = primeira;
    writeFileSync(c.arquivoConfig, escreverConfig(antiga));

    const atualizada = carregarOuCriarConfig(c).config;
    assert.match(atualizada.NEXORA_BACKUP_PASSWORD, /^[0-9a-f]{48}$/);
    for (const [chave, valor] of Object.entries(antiga))
      assert.equal(atualizada[chave], valor, chave);
    // E ficou gravada: a proxima atualizacao nao gera outra.
    assert.deepEqual(carregarOuCriarConfig(c).config, atualizada);
  });

  it("banco existente sem configuracao para, em vez de gerar senhas que nao o abrem", () => {
    const c = maquina();
    mkdirSync(c.banco, { recursive: true });
    writeFileSync(join(c.banco, "PG_VERSION"), "17\n");
    assert.throws(() => carregarOuCriarConfig(c), /nao apague a pasta do banco/);
  });

  it("banco de outra versao principal para sem tocar em nada", () => {
    const c = maquina();
    mkdirSync(c.banco, { recursive: true });
    writeFileSync(join(c.banco, "PG_VERSION"), "16\n");
    assert.throws(() => conferirVersaoDoBanco(c), /PostgreSQL 16/);
    writeFileSync(join(c.banco, "PG_VERSION"), "17\n");
    conferirVersaoDoBanco(c);
  });
});

describe("argumentos", () => {
  it("configurar so aceita os dois comandos e exige as duas pastas", () => {
    assert.throws(
      () => lerOpcoes(["apagar", "--instalacao", "a", "--dados", "b"]),
      /instalar \| remover/,
    );
    assert.throws(() => lerOpcoes(["instalar", "--instalacao", "a"]), /obrigatorios/);
    assert.deepEqual(lerOpcoes(["remover", "--instalacao", "a", "--dados", "b"]), {
      comando: "remover",
      instalacao: "a",
      dados: "b",
    });
  });

  it("servico exige as duas pastas", () => {
    assert.throws(() => lerArgumentos(["api", "--dados", "b"]), /obrigatorios/);
    assert.equal(lerArgumentos(["api", "--instalacao", "a", "--dados", "b"]).servico, "api");
  });
});
