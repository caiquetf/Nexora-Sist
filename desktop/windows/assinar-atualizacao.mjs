/**
 * Assina um instalador para a atualizacao automatica.
 *
 *   NEXORA_ATUALIZACAO_CHAVE="<PEM pkcs8>" node assinar-atualizacao.mjs \
 *     --instalador saida/Nexora-Instalador-1.2.0.exe --versao 1.2.0 \
 *     --repositorio caiquetf/nexora-atualizacoes --saida saida/atualizacao.json
 *
 *   node assinar-atualizacao.mjs --gerar-chave <arquivo.pem>
 *
 * A chave de ATUALIZACAO nao e a de LICENCA, e a separacao e o ponto: a de
 * licenca nunca entra no CI (LICENSING.md), e esta precisa entrar, porque e o
 * CI que publica a versao. Se as duas fossem a mesma, vazar o segredo do CI
 * daria tambem o poder de emitir licenca.
 *
 * O texto assinado e o mesmo de `atualizador/src/lib.rs` (mensagem_assinada).
 */
import {
  createHash,
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  sign,
} from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { basename } from "node:path";
import { pathToFileURL } from "node:url";

export function mensagemAssinada(versao, instalador, sha256) {
  return `nexora-atualizacao\n${versao}\n${instalador}\n${sha256}`;
}

/** A chave publica no formato que a janela embute: os 32 bytes, em base64. */
export function publicaEmBase64(chave) {
  const der = createPublicKey(chave).export({ type: "spki", format: "der" });
  // SPKI de Ed25519: 12 bytes de cabecalho e os 32 da chave.
  return der.subarray(der.length - 32).toString("base64");
}

export function manifesto({ chavePrivada, versao, conteudo, nome, repositorio }) {
  if (!/^\d{1,9}\.\d{1,9}\.\d{1,9}$/.test(versao)) {
    throw new Error(`versao de lancamento e X.Y.Z, e veio ${JSON.stringify(versao)}`);
  }
  const sha256 = createHash("sha256").update(conteudo).digest("hex");
  const assinatura = sign(
    null,
    Buffer.from(mensagemAssinada(versao, nome, sha256)),
    typeof chavePrivada === "string" ? createPrivateKey(chavePrivada) : chavePrivada,
  ).toString("base64");
  return {
    versao,
    instalador: nome,
    url: `https://github.com/${repositorio}/releases/download/v${versao}/${nome}`,
    sha256,
    assinatura,
  };
}

function argumentos(argv) {
  const opcoes = {};
  for (let i = 0; i < argv.length; i += 2) {
    if (!argv[i]?.startsWith("--") || argv[i + 1] === undefined) {
      throw new Error(`argumento invalido: ${argv[i] ?? "(vazio)"}`);
    }
    opcoes[argv[i].slice(2)] = argv[i + 1];
  }
  return opcoes;
}

function main() {
  const o = argumentos(process.argv.slice(2));
  if (o["gerar-chave"]) {
    const { privateKey } = generateKeyPairSync("ed25519");
    // `wx`: recusa sobrescrever. Regerar a chave faria toda loja recusar a
    // proxima versao, ate receber um instalador novo a mao.
    try {
      writeFileSync(o["gerar-chave"], privateKey.export({ type: "pkcs8", format: "pem" }), {
        flag: "wx",
        mode: 0o600,
      });
    } catch (erro) {
      if (erro?.code === "EEXIST") {
        throw new Error(`ja existe uma chave em ${o["gerar-chave"]}. Nada foi alterado.`);
      }
      throw erro;
    }
    console.log(`chave privada em ${o["gerar-chave"]}; NUNCA a coloque no repositorio.`);
    console.log(`chave publica (para a janela): ${publicaEmBase64(privateKey)}`);
    return;
  }
  const chavePrivada = process.env.NEXORA_ATUALIZACAO_CHAVE;
  if (!chavePrivada)
    throw new Error("NEXORA_ATUALIZACAO_CHAVE vazia: sem ela nao ha o que assinar");
  for (const k of ["instalador", "versao", "repositorio", "saida"]) {
    if (!o[k]) throw new Error(`--${k} e obrigatorio`);
  }
  const m = manifesto({
    chavePrivada,
    versao: o.versao,
    conteudo: readFileSync(o.instalador),
    nome: basename(o.instalador),
    repositorio: o.repositorio,
  });
  // A chave publica embutida na janela precisa ser a par desta: senao todo
  // notebook recusaria a versao, calado, e ninguem saberia por que nao chega.
  if (o["chave-publica"] && o["chave-publica"] !== publicaEmBase64(chavePrivada)) {
    throw new Error("a chave privada do CI nao e a par da chave publica embutida na janela");
  }
  writeFileSync(o.saida, JSON.stringify(m, null, 2) + "\n");
  console.log(`atualizacao ${m.versao} assinada: ${m.instalador} (${m.sha256})`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  try {
    main();
  } catch (erro) {
    console.error(`[nexora] ${erro instanceof Error ? erro.message : erro}`);
    process.exit(1);
  }
}
