import { strict as assert } from "node:assert";
import { createPublicKey, generateKeyPairSync, verify } from "node:crypto";
import { describe, it } from "node:test";
import { manifesto, mensagemAssinada, publicaEmBase64 } from "../../assinar-atualizacao.mjs";

/**
 * O assinador do CI. Que o Rust da janela aceita o que ele assina esta em
 * `atualizador/tests/manifesto.rs`, sobre um manifesto gerado por ESTE codigo.
 */
describe("assinatura da atualizacao", () => {
  const { privateKey } = generateKeyPairSync("ed25519");
  const base = {
    chavePrivada: privateKey,
    versao: "1.4.0",
    conteudo: Buffer.from("x"),
    nome: "Nexora-Instalador-1.4.0.exe",
    repositorio: "caiquetf/nexora-atualizacoes",
  };

  it("assina versao, nome e sha256, e aponta o download para o lancamento da versao", () => {
    const m = manifesto(base);
    assert.equal(
      m.url,
      "https://github.com/caiquetf/nexora-atualizacoes/releases/download/v1.4.0/Nexora-Instalador-1.4.0.exe",
    );
    const ok = verify(
      null,
      Buffer.from(mensagemAssinada(m.versao, m.instalador, m.sha256)),
      createPublicKey(privateKey),
      Buffer.from(m.assinatura, "base64"),
    );
    assert.ok(ok);
  });

  it("build de teste nao vira atualizacao: so X.Y.Z", () => {
    for (const versao of ["1.4.0-teste.abc1234", "1.4", "v1.4.0", ""]) {
      assert.throws(() => manifesto({ ...base, versao }), /X\.Y\.Z/);
    }
  });

  it("a chave publica sai com os 32 bytes que a janela embute", () => {
    assert.equal(Buffer.from(publicaEmBase64(privateKey), "base64").length, 32);
  });
});
