/**
 * A NF-e do fornecedor (o arquivo XML que vem por e-mail), lida no navegador.
 *
 * `DOMParser`, e nao uma biblioteca: o navegador ja le XML, e a NF-e e um
 * formato fixo do governo. Uma dependencia para isso passaria pela conferencia
 * de licenca e pelo instalador da loja sem trazer nada que estas linhas nao
 * facam. A leitura acontece na maquina de quem lanca, e o que vai para a API e
 * so o que a tela mostrou - a mesma nota digitada a mao.
 */

export interface ItemDaNfe {
  /** O codigo do produto NA NOTA do fornecedor (cProd). */
  readonly codigo: string;
  /** Codigo de barras da nota; `null` quando vem "SEM GTIN". */
  readonly ean: string | null;
  readonly descricao: string;
  readonly unidade: string;
  readonly ncm: string | null;
  readonly quantidade: string;
  readonly precoUnitario: string;
  readonly desconto: string;
}

export interface Nfe {
  readonly chave: string | null;
  readonly numero: string;
  readonly serie: string | null;
  /** AAAA-MM-DD, a data de emissao. */
  readonly emissao: string | null;
  readonly emitente: { readonly documento: string; readonly nome: string };
  readonly frete: string;
  readonly seguro: string;
  /**
   * Outras despesas, IPI e substituicao tributaria juntos. A loja no Simples
   * nao aproveita credito de IPI nem de ST: os dois sao custo da mercadoria, e
   * entram no rateio do custo como as outras despesas da nota.
   */
  readonly outras: string;
  readonly desconto: string;
  readonly total: string;
  readonly itens: readonly ItemDaNfe[];
}

export class NfeInvalida extends Error {}

/**
 * Arredonda um decimal em texto para `casas` casas, sem passar por `number`.
 *
 * O preco unitario da NF-e pode ter dez casas, e a API guarda seis. Por
 * `Number` um preco como 0.1234565 viraria 0.123456 ou 0.123457 conforme o
 * binario do ponto flutuante; em texto, a regra e a da escola: metade sobe.
 */
export function arredondarDecimal(valor: string, casas = 6): string {
  const limpo = valor.trim();
  const m = /^(\d+)(?:\.(\d+))?$/.exec(limpo);
  if (!m) throw new NfeInvalida(`valor inválido na nota: "${valor}"`);
  const inteiro = m[1]!;
  const fracao = m[2] ?? "";
  // Sem zeros a esquerda nem a direita: "5.00" e "5", como a tela mostra e a
  // API compara.
  const normal = (i: string, f: string) => {
    const semZeros = f.replace(/0+$/, "");
    const int = i.replace(/^0+(?=\d)/, "");
    return semZeros ? `${int}.${semZeros}` : int;
  };
  if (fracao.length <= casas) return normal(inteiro, fracao);
  const corte = BigInt(inteiro + fracao.slice(0, casas)) + (Number(fracao[casas]) >= 5 ? 1n : 0n);
  const texto = corte.toString().padStart(casas + 1, "0");
  return normal(texto.slice(0, texto.length - casas), texto.slice(texto.length - casas));
}

function somar(valores: readonly string[]): string {
  // Seis casas em inteiro: soma exata, como no banco.
  let total = 0n;
  for (const v of valores) {
    const [i, f = ""] = arredondarDecimal(v || "0").split(".");
    total += BigInt(i! + f.padEnd(6, "0"));
  }
  const texto = total.toString().padStart(7, "0");
  const f = texto.slice(-6).replace(/0+$/, "");
  return f ? `${texto.slice(0, -6)}.${f}` : texto.slice(0, -6);
}

/** O primeiro elemento com esse nome local, de qualquer namespace. */
function filho(pai: Element | Document, nome: string): Element | null {
  return pai.getElementsByTagNameNS("*", nome)[0] ?? pai.getElementsByTagName(nome)[0] ?? null;
}

function texto(pai: Element | Document | null, nome: string): string {
  if (!pai) return "";
  return filho(pai, nome)?.textContent?.trim() ?? "";
}

function valor(pai: Element | null, nome: string): string {
  const v = texto(pai, nome);
  return v ? arredondarDecimal(v) : "0";
}

export function lerNfe(xml: string): Nfe {
  const doc = new DOMParser().parseFromString(xml, "application/xml");
  if (doc.getElementsByTagName("parsererror").length > 0) {
    throw new NfeInvalida("O arquivo não é um XML válido.");
  }
  const inf = filho(doc, "infNFe");
  if (!inf) {
    throw new NfeInvalida(
      "O arquivo não é uma NF-e: falta o grupo infNFe. Confira se é o XML da nota.",
    );
  }

  const ide = filho(inf, "ide");
  const emit = filho(inf, "emit");
  const tot = filho(inf, "ICMSTot");

  // A chave vem no protocolo de autorizacao e, sempre, no Id do infNFe.
  const doId = (inf.getAttribute("Id") ?? "").replace(/^NFe/, "");
  const doProtocolo = texto(doc, "chNFe");
  const chave = [doProtocolo, doId].find((c) => /^\d{44}$/.test(c)) ?? null;

  const numero = texto(ide, "nNF");
  if (!numero) throw new NfeInvalida("A nota não tem número (nNF).");
  const emissao = (texto(ide, "dhEmi") || texto(ide, "dEmi")).slice(0, 10);

  const itens: ItemDaNfe[] = [];
  const dets = inf.getElementsByTagNameNS("*", "det");
  const lista = dets.length > 0 ? dets : inf.getElementsByTagName("det");
  for (const det of Array.from(lista)) {
    const prod = filho(det, "prod");
    const ean = [texto(prod, "cEAN"), texto(prod, "cEANTrib")].find((e) => /^\d{8,14}$/.test(e));
    itens.push({
      codigo: texto(prod, "cProd"),
      ean: ean ?? null,
      descricao: texto(prod, "xProd"),
      unidade: texto(prod, "uCom"),
      ncm: texto(prod, "NCM") || null,
      quantidade: valor(prod, "qCom"),
      precoUnitario: valor(prod, "vUnCom"),
      desconto: valor(prod, "vDesc"),
    });
  }
  if (itens.length === 0) throw new NfeInvalida("A nota não tem itens.");

  return {
    chave,
    numero,
    serie: texto(ide, "serie") || null,
    emissao: /^\d{4}-\d{2}-\d{2}$/.test(emissao) ? emissao : null,
    emitente: {
      documento: texto(emit, "CNPJ") || texto(emit, "CPF"),
      nome: texto(emit, "xFant") || texto(emit, "xNome"),
    },
    frete: valor(tot, "vFrete"),
    seguro: valor(tot, "vSeg"),
    outras: somar([valor(tot, "vOutro"), valor(tot, "vIPI"), valor(tot, "vST"), valor(tot, "vII")]),
    // O desconto da nota e o de cada item somado (vDesc do total): a API
    // recebe os itens pelo bruto e o desconto no rodape, como a nota imprime.
    desconto: valor(tot, "vDesc"),
    total: valor(tot, "vNF"),
    itens,
  };
}
