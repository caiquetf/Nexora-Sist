/**
 * A chave privada de licenca, DENTRO do navegador de quem emite.
 *
 * O arquivo e lido do disco pelo seletor de arquivo, convertido numa CryptoKey
 * NAO EXPORTAVEL e o texto lido e descartado. A partir dai, nem este codigo
 * consegue tirar os bytes da chave de volta: so pedir assinaturas. Ela nunca
 * vai para o servidor - nem num campo, nem num log, nem numa Server Action
 * (LICENSING.md 8.1).
 *
 * Fica so na memoria desta aba: recarregar a pagina ou fechar a janela
 * esquece a chave, e e o comportamento certo para um segredo deste tamanho.
 */

let chave: CryptoKey | null = null;
let nomeDoArquivo: string | null = null;

export function chaveCarregada(): string | null {
  return chave ? nomeDoArquivo : null;
}

export function esquecerChave(): void {
  chave = null;
  nomeDoArquivo = null;
}

function semCabecalho(pem: string): Uint8Array<ArrayBuffer> {
  const corpo = pem
    .replace(/-----BEGIN PRIVATE KEY-----/, "")
    .replace(/-----END PRIVATE KEY-----/, "")
    .replace(/\s+/g, "");
  const binario = atob(corpo);
  const bytes = new Uint8Array(binario.length);
  for (let i = 0; i < binario.length; i++) bytes[i] = binario.charCodeAt(i);
  return bytes;
}

/**
 * Le o arquivo .pem escolhido. Recusa com frase clara o que nao for a chave
 * certa: a chave PUBLICA, um arquivo qualquer, ou um navegador antigo que nao
 * assina Ed25519.
 */
export async function carregarChave(arquivo: File): Promise<void> {
  if (arquivo.size > 10_000) throw new Error("Este arquivo é grande demais para ser a chave.");
  const pem = await arquivo.text();
  if (pem.includes("PUBLIC KEY")) {
    throw new Error(
      "Este arquivo é a chave PÚBLICA. Escolha a privada: chave-privada-NAO-COMPARTILHE.pem.",
    );
  }
  if (!pem.includes("-----BEGIN PRIVATE KEY-----")) {
    throw new Error("Este arquivo não é uma chave. Escolha chave-privada-NAO-COMPARTILHE.pem.");
  }
  if (!globalThis.crypto?.subtle) {
    throw new Error(
      "Este navegador não permite assinar aqui. Abra a Central pela janela do NEXORA no " +
        "notebook (não pelo celular).",
    );
  }
  try {
    chave = await crypto.subtle.importKey("pkcs8", semCabecalho(pem), { name: "Ed25519" }, false, [
      "sign",
    ]);
    nomeDoArquivo = arquivo.name;
  } catch {
    chave = null;
    throw new Error(
      "Não foi possível usar este arquivo. Confira se é a chave de licença, e se o Windows e o " +
        "navegador estão atualizados.",
    );
  }
}

function base64url(bytes: ArrayBuffer): string {
  let binario = "";
  for (const b of new Uint8Array(bytes)) binario += String.fromCharCode(b);
  return btoa(binario).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/**
 * Assina o segmento que o SERVIDOR montou, byte a byte - o mesmo formato do
 * emissor de linha de comando: `segmento.assinatura`, as duas em base64url.
 */
export async function assinar(segmento: string): Promise<string> {
  if (!chave) throw new Error("Carregue a chave antes de emitir.");
  const assinatura = await crypto.subtle.sign(
    { name: "Ed25519" },
    chave,
    new TextEncoder().encode(segmento),
  );
  return `${segmento}.${base64url(assinatura)}`;
}
