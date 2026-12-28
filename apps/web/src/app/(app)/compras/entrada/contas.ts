import { paraMicros } from "../../produtos/precos";

/**
 * As somas da nota na tela, em milionesimos (BigInt), como o banco faz em
 * numeric(18,6). Sao a conferencia de quem lanca contra o papel; o total que
 * vale e o que a API grava.
 */

const ESCALA = 1_000_000n;

function micros(v: string): bigint {
  return paraMicros(v.trim() === "" ? "0" : v.trim()) ?? 0n;
}

function texto(m: bigint, casas = 2): string {
  const passo = 10n ** BigInt(6 - casas);
  const negativo = m < 0n;
  const abs = negativo ? -m : m;
  const arredondado = (abs * 2n + passo) / (passo * 2n);
  const inteiro = arredondado / 10n ** BigInt(casas);
  const fracao = (arredondado % 10n ** BigInt(casas)).toString().padStart(casas, "0");
  return `${negativo ? "-" : ""}${inteiro}${casas ? `.${fracao}` : ""}`;
}

/** Quantidade x preco - desconto do item. Vazio se algum numero for invalido. */
export function totalDaLinha(quantidade: string, preco: string, desconto = ""): string {
  const q = paraMicros(quantidade.trim());
  const p = paraMicros(preco.trim());
  if (q === null || p === null) return "";
  return texto((q * p) / ESCALA - micros(desconto));
}

/** O preco liquido do desconto, por unidade: e ele que vira o preco de compra. */
export function precoLiquido(quantidade: string, preco: string, desconto = ""): string {
  const q = paraMicros(quantidade.trim());
  const p = paraMicros(preco.trim());
  if (q === null || p === null || q === 0n) return "";
  const d = micros(desconto);
  if (d === 0n) return preco.trim();
  const bruto = (q * p) / ESCALA - d;
  return texto(((bruto < 0n ? 0n : bruto) * ESCALA) / q, 6).replace(/\.?0+$/, "");
}

export function somar(valores: readonly string[]): string {
  return texto(valores.reduce((s, v) => s + micros(v), 0n));
}

/** Total da nota = produtos - desconto + frete + seguro + outras. */
export function totalDaNota(
  produtos: string,
  d: { frete: string; seguro: string; outras: string; desconto: string },
): string {
  return texto(
    micros(produtos) - micros(d.desconto) + micros(d.frete) + micros(d.seguro) + micros(d.outras),
  );
}

/** "1234.5" -> "1.234,50", para ler; a tela digita com ponto. */
export function reais(v: string): string {
  if (v === "") return "—";
  const n = Number(v);
  if (!Number.isFinite(n)) return "—";
  return n.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
