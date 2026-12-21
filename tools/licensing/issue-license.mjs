#!/usr/bin/env node
/**
 * Emissor de licenca do NEXORA (LICENSING.md 8).
 *
 * FERRAMENTA INTERNA DO FABRICANTE. Nao faz parte do artefato entregue ao
 * cliente, e nao deve rodar num servidor: a chave privada de assinatura vive
 * numa maquina offline ou em HSM, e um processo que escuta porta e exatamente o
 * que nao deve ter acesso a ela. Comprometer quem assina e poder emitir licenca
 * perpetua Enterprise para qualquer instalacao - e a chave-mestra do modelo
 * comercial inteiro.
 *
 *   node tools/licensing/issue-license.mjs \
 *     --key ./secrets/license-private.pem --key-id nxr-2026-a \
 *     --installation NXR-7K2M-9PQ4-XR8T \
 *     --customer "Empresa XYZ Ltda" --document 12.345.678/0001-90 \
 *     --edition professional --billing subscription \
 *     --modules registry,inventory,sales \
 *     --valid-until 2027-12-31 \
 *     --out ./empresa-xyz.nexora-license
 *
 * Perpetua troca `--valid-until` por `--maintenance-until`, e exige
 * `--perpetual-since` na RENOVACAO, para preservar a data original.
 *
 * Gere o par com `node tools/licensing/gerar-chave.mjs` (so Node, sem
 * dependencias), guarde a metade privada fora
 * de qualquer repositorio, e embarque a publica em
 * apps/api/src/licensing/keys.ts.
 */
import { createPrivateKey, sign } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

const EDICOES = ["starter", "professional", "business", "enterprise"];
/** LICENSING.md 4.3: perpetua exige negociacao, e so faz sentido no topo. */
const EDICOES_PERPETUAS = ["business", "enterprise"];
const MODELOS = ["subscription", "perpetual"];
const CODIGO_INSTALACAO = /^NXR-[0-9A-HJ-NP-TV-Z]{4}-[0-9A-HJ-NP-TV-Z]{4}-[0-9A-HJ-NP-TV-Z]{4}$/;

/** Limites por edicao (LICENSING.md 7). `null` = ilimitado. */
const LIMITES = {
  starter: { users: 3, companies: 1, branches: 1 },
  professional: { users: 10, companies: 1, branches: 3 },
  business: { users: 30, companies: 3, branches: 10 },
  enterprise: { users: null, companies: null, branches: null },
};

function morrer(mensagem) {
  console.error(`erro: ${mensagem}`);
  process.exit(1);
}

/**
 * Argumentos no formato `--nome valor`.
 *
 * Uma opcao sem valor e ERRO, e nao `undefined` seguindo adiante: aqui o
 * resultado e um documento assinado que vale como contrato, e um campo vazio
 * dentro dele so apareceria quando o cliente reclamasse.
 */
function parseArgs(argv) {
  const opcoes = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith("--")) morrer(`argumento inesperado: "${arg}"`);
    const nome = arg.slice(2);
    const valor = argv[i + 1];
    if (valor === undefined || valor.startsWith("--")) morrer(`--${nome} precisa de um valor`);
    opcoes[nome] = valor;
    i++;
  }
  return opcoes;
}

function exigir(opcoes, nome) {
  const valor = opcoes[nome];
  if (!valor) morrer(`--${nome} e obrigatorio`);
  return valor;
}

/** Aceita `AAAA-MM-DD` ou ISO completo. Devolve o fim do dia para a data curta. */
function comoInstante(valor, nome) {
  const curta = /^\d{4}-\d{2}-\d{2}$/.test(valor);
  const iso = curta ? `${valor}T23:59:59Z` : valor;
  const data = new Date(iso);
  if (Number.isNaN(data.getTime())) morrer(`--${nome}: data invalida "${valor}"`);
  return data.toISOString();
}

export function montarPayload(opcoes, agora = new Date()) {
  const edition = exigir(opcoes, "edition");
  if (!EDICOES.includes(edition)) morrer(`--edition: use ${EDICOES.join(", ")}`);

  const billing = opcoes.billing ?? "subscription";
  if (!MODELOS.includes(billing)) morrer(`--billing: use ${MODELOS.join(", ")}`);

  // A regra de edicao e do EMISSOR, e e aqui que ela vale. O verificador do
  // cliente nao a aplica de proposito: recusar uma licenca ja assinada puniria o
  // cliente por um erro do fabricante.
  if (billing === "perpetual" && !EDICOES_PERPETUAS.includes(edition)) {
    morrer(
      `perpetua so e permitida em ${EDICOES_PERPETUAS.join(" e ")} (LICENSING.md 4.3); ` +
        `pedido: ${edition}`,
    );
  }

  const installation = exigir(opcoes, "installation").trim().toUpperCase();
  if (!CODIGO_INSTALACAO.test(installation)) {
    morrer(`--installation fora do formato NXR-XXXX-XXXX-XXXX: "${installation}"`);
  }

  const modules = exigir(opcoes, "modules")
    .split(",")
    .map((m) => m.trim())
    .filter(Boolean);
  if (modules.length === 0) morrer("--modules nao pode ficar vazio");

  const limites =
    opcoes.users || opcoes.companies || opcoes.branches
      ? {
          users: opcoes.users ? Number(opcoes.users) : LIMITES[edition].users,
          companies: opcoes.companies ? Number(opcoes.companies) : LIMITES[edition].companies,
          branches: opcoes.branches ? Number(opcoes.branches) : LIMITES[edition].branches,
        }
      : LIMITES[edition];

  const comum = {
    license_id: opcoes["license-id"] ?? `LIC-${agora.getUTCFullYear()}-${Date.now()}`,
    installation_id: installation,
    customer: { name: exigir(opcoes, "customer"), document: exigir(opcoes, "document") },
    edition,
    modules,
    limits: limites,
    features: opcoes.features ? JSON.parse(opcoes.features) : {},
    engine: opcoes.engine ?? ">=0.1.0 <1.0.0",
    issued_at: agora.toISOString(),
  };

  if (billing === "subscription") {
    return {
      ...comum,
      billing_model: "subscription",
      valid_until: comoInstante(exigir(opcoes, "valid-until"), "valid-until"),
      grace_days: opcoes["grace-days"] ? Number(opcoes["grace-days"]) : 30,
    };
  }

  // `perpetual_since` PRESERVADO em toda renovacao: e a prova de quando o
  // direito permanente foi adquirido, e reescreve-lo apagaria o que o cliente
  // comprou. Numa renovacao, passe o valor da licenca anterior.
  return {
    ...comum,
    billing_model: "perpetual",
    perpetual_since: opcoes["perpetual-since"]
      ? comoInstante(opcoes["perpetual-since"], "perpetual-since")
      : agora.toISOString(),
    maintenance_until: comoInstante(exigir(opcoes, "maintenance-until"), "maintenance-until"),
  };
}

async function main() {
  const opcoes = parseArgs(process.argv.slice(2));
  const keyPath = exigir(opcoes, "key");
  const keyId = exigir(opcoes, "key-id");

  // As regras do PEDIDO primeiro, a chave depois. Um erro de edicao, de data ou
  // de codigo de instalacao e do operador e precisa aparecer imediatamente;
  // esconde-lo atras de "nao consegui ler a chave" faz procurar no lugar errado.
  const payload = { ...montarPayload(opcoes), key_id: keyId };

  let privateKey;
  try {
    privateKey = createPrivateKey(await readFile(keyPath, "utf8"));
  } catch (error) {
    morrer(`nao foi possivel ler a chave privada em ${keyPath}: ${error.message}`);
  }
  if (privateKey.asymmetricKeyType !== "ed25519") {
    morrer(`a chave em ${keyPath} e ${privateKey.asymmetricKeyType}, e o formato exige ed25519`);
  }

  const segmento = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const assinatura = sign(null, Buffer.from(segmento, "utf8"), privateKey);
  const envelope = `${segmento}.${assinatura.toString("base64url")}`;

  const destino = opcoes.out;
  if (destino) {
    await writeFile(destino, `${envelope}\n`);
    console.log(`Licenca ${payload.license_id} gravada em ${destino}`);
  } else {
    console.log(envelope);
  }

  // Ao terminal, e nao ao arquivo: e o que o operador confere antes de enviar.
  console.error(
    [
      "",
      `  licenca      ${payload.license_id}`,
      `  instalacao   ${payload.installation_id}`,
      `  cliente      ${payload.customer.name} (${payload.customer.document})`,
      `  edicao       ${payload.edition} / ${payload.billing_model}`,
      `  modulos      ${payload.modules.join(", ")}`,
      payload.billing_model === "subscription"
        ? `  uso ate      ${payload.valid_until} (+${payload.grace_days} dias de carencia)`
        : `  perpetua desde ${payload.perpetual_since}\n  manutencao ate ${payload.maintenance_until}`,
      `  chave        ${keyId}`,
      "",
      "  Registre esta emissao (cliente, licenca, instalacao, data, operador).",
      "",
    ].join("\n"),
  );
}

// Só executa quando chamado direto: o teste importa `montarPayload`.
// Comparar URLs, e nao o fim do caminho: no Windows o argv[1] vem com barra
// invertida, `split("/")` nao achava nada, e o emissor saia com codigo 0 sem
// emitir nem avisar - na primeira licenca de verdade.
if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  await main();
}
