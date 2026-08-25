/**
 * Leitura de extrato bancario: OFX e CSV.
 *
 * OFX e um formato SGML dos anos noventa que quase nenhum banco emite igual:
 * uns fecham as tags, outros nao; uns mandam `<MEMO>` , outros `<NAME>`; a data
 * vem como `20260815`, `20260815120000` ou `20260815120000[-3:BRT]`. Um parser
 * de XML estrito recusa metade dos arquivos reais, e por isso este le por
 * varredura de tags - deliberadamente tolerante.
 *
 * O que ele NAO faz e adivinhar. Linha sem data, sem valor ou sem identificador
 * volta como erro com o numero da linha, e nao entra na conciliacao: um
 * lancamento inventado num extrato bancario e pior do que um extrato incompleto.
 */

export interface LinhaDoExtrato {
  /** O identificador do banco. No OFX e o `FITID`; no CSV, a coluna escolhida. */
  readonly identificador: string;
  /** `YYYY-MM-DD`. */
  readonly data: string;
  /** Positivo entra, negativo sai. Escala 6, como o resto do sistema. */
  readonly valor: string;
  readonly descricao: string;
}

export interface ErroDeLeitura {
  readonly linha: number;
  readonly motivo: string;
}

export interface ExtratoLido {
  readonly linhas: readonly LinhaDoExtrato[];
  readonly erros: readonly ErroDeLeitura[];
}

/** `20260815`, `20260815120000`, `20260815120000[-3:BRT]` -> `2026-08-15`. */
export function dataDoOfx(bruto: string): string | null {
  const digitos = bruto.trim().replace(/\[.*$/, "").replace(/\D/g, "");
  if (digitos.length < 8) return null;
  const ano = digitos.slice(0, 4);
  const mes = digitos.slice(4, 6);
  const dia = digitos.slice(6, 8);
  const data = `${ano}-${mes}-${dia}`;
  // `2026-13-45` passaria pelo formato e nao existe no calendario.
  const conferencia = new Date(`${data}T00:00:00Z`);
  if (Number.isNaN(conferencia.getTime())) return null;
  return conferencia.toISOString().slice(0, 10) === data ? data : null;
}

/**
 * Numero de extrato brasileiro: `1.234,56`, `-1234.56`, `1234,56 D`.
 *
 * O sufixo `D`/`C` aparece em CSV de banco: debito e credito ditos por letra em
 * vez de sinal. Ignora-lo transformaria uma saida em entrada, e o extrato
 * "conciliaria" com o dobro do valor errado.
 */
export function valorDoExtrato(bruto: string, decimalSemprePonto = false): string | null {
  let texto = bruto.trim();
  if (!texto) return null;

  let negativo = texto.startsWith("-");
  const sufixo = /\s*([DC])$/i.exec(texto);
  if (sufixo) {
    if (sufixo[1]!.toUpperCase() === "D") negativo = true;
    texto = texto.slice(0, sufixo.index);
  }
  texto = texto.replace(/[^\d,.-]/g, "").replace(/^-/, "");
  // Sem digito nenhum nao ha valor. Sem esta linha, "saldo" e "nao e numero"
  // caiam no `|| "0"` la embaixo e viravam ZERO - uma celula com lixo entrando
  // no extrato como transacao de valor nulo, que concilia com nada e some.
  if (!/\d/.test(texto)) return null;

  // Decide o separador decimal pelo ULTIMO simbolo: "1.234,56" e "1,234.56"
  // existem os dois, e escolher pelo primeiro erra por fator de mil.
  const ultimaVirgula = texto.lastIndexOf(",");
  const ultimoPonto = texto.lastIndexOf(".");
  let inteira = texto;
  let decimal = "";
  if (ultimaVirgula >= 0 || ultimoPonto >= 0) {
    const corte = Math.max(ultimaVirgula, ultimoPonto);
    const depois = texto.slice(corte + 1);
    const ehDecimal =
      // No OFX o ponto e SEMPRE decimal, por especificacao: "1.234" la sao
      // um e duzentos e trinta e quatro milesimos, e nao mil duzentos e trinta
      // e quatro. Adivinhar aqui seria inventar ambiguidade onde nao ha.
      decimalSemprePonto
        ? texto[corte] === "."
        : // No CSV brasileiro nao ha especificacao, e a ambiguidade e real.
          // TRES digitos depois do separador e milhar - "1.234" num extrato de
          // banco daqui e mil duzentos e trinta e quatro. Duas casas, ou uma, e
          // centavo. Esta regra tambem erra as vezes; erra MENOS.
          depois.length !== 3;

    if (ehDecimal && depois.length > 0 && depois.length <= 6 && /^\d+$/.test(depois)) {
      inteira = texto.slice(0, corte).replace(/[.,]/g, "");
      decimal = depois;
    } else {
      inteira = texto.replace(/[.,]/g, "");
    }
  }
  if (!/^\d+$/.test(inteira || "0")) return null;

  const casas = decimal.padEnd(6, "0").slice(0, 6);
  const valor = `${inteira || "0"}.${casas}`;
  return negativo ? `-${valor}` : valor;
}

/** Le um OFX por varredura de tags, tolerante a fechamento ausente. */
export function lerOfx(conteudo: string): ExtratoLido {
  const linhas: LinhaDoExtrato[] = [];
  const erros: ErroDeLeitura[] = [];

  const blocos = conteudo.split(/<STMTTRN>/i).slice(1);
  blocos.forEach((bloco, indice) => {
    const corpo = bloco.split(/<\/STMTTRN>/i)[0] ?? bloco;
    const tag = (nome: string): string | null => {
      const achado = new RegExp(`<${nome}>([^<\\r\\n]*)`, "i").exec(corpo);
      return achado ? achado[1]!.trim() : null;
    };

    const numero = indice + 1;
    const identificador = tag("FITID");
    const data = tag("DTPOSTED");
    const valor = tag("TRNAMT");

    if (!identificador) {
      erros.push({ linha: numero, motivo: "transação sem FITID: não dá para evitar duplicar" });
      return;
    }
    const dataLida = data ? dataDoOfx(data) : null;
    if (!dataLida) {
      erros.push({ linha: numero, motivo: `data inválida ou ausente: "${data ?? ""}"` });
      return;
    }
    // `true`: no OFX o ponto e decimal por especificacao.
    const valorLido = valor ? valorDoExtrato(valor, true) : null;
    if (valorLido === null) {
      erros.push({ linha: numero, motivo: `valor inválido ou ausente: "${valor ?? ""}"` });
      return;
    }

    linhas.push({
      identificador,
      data: dataLida,
      valor: valorLido,
      // `MEMO` e o comum; `NAME` aparece em banco que nao manda memo.
      descricao: tag("MEMO") ?? tag("NAME") ?? "",
    });
  });

  return { linhas, erros };
}

export interface MapeamentoDeCsv {
  readonly identificador?: string;
  readonly data: string;
  readonly valor: string;
  readonly descricao?: string;
}

/**
 * Le um CSV de extrato, com as colunas que a pessoa apontou.
 *
 * Sem coluna de identificador, ele deriva um de data + valor + descricao. Isso
 * torna a reimportacao idempotente na maioria dos casos e NAO em todos: duas
 * transacoes identicas no mesmo dia - dois saques iguais - colapsam numa so. O
 * relatorio avisa quando isso acontece, em vez de silenciar.
 */
export function lerCsv(
  conteudo: string,
  mapeamento: MapeamentoDeCsv,
  separador = ";",
): ExtratoLido {
  const linhas: LinhaDoExtrato[] = [];
  const erros: ErroDeLeitura[] = [];

  const cruas = conteudo.split(/\r?\n/).filter((l) => l.trim() !== "");
  if (cruas.length === 0) return { linhas, erros };

  const cabecalho = dividir(cruas[0]!, separador).map((c) => c.trim());
  const indiceDe = (nome?: string): number => (nome ? cabecalho.indexOf(nome) : -1);
  const iData = indiceDe(mapeamento.data);
  const iValor = indiceDe(mapeamento.valor);
  const iDescricao = indiceDe(mapeamento.descricao);
  const iIdentificador = indiceDe(mapeamento.identificador);

  if (iData < 0 || iValor < 0) {
    return {
      linhas,
      erros: [{ linha: 1, motivo: "o arquivo não tem as colunas de data e valor apontadas" }],
    };
  }

  for (const [i, crua] of cruas.slice(1).entries()) {
    const numero = i + 2;
    const campos = dividir(crua, separador);
    const data = dataDoExtratoCsv(campos[iData] ?? "");
    if (!data) {
      erros.push({ linha: numero, motivo: `data inválida: "${campos[iData] ?? ""}"` });
      continue;
    }
    const valor = valorDoExtrato(campos[iValor] ?? "");
    if (valor === null) {
      erros.push({ linha: numero, motivo: `valor inválido: "${campos[iValor] ?? ""}"` });
      continue;
    }
    const descricao = (campos[iDescricao] ?? "").trim();
    linhas.push({
      identificador:
        iIdentificador >= 0 && campos[iIdentificador]?.trim()
          ? campos[iIdentificador]!.trim()
          : `${data}|${valor}|${descricao}`,
      data,
      valor,
      descricao,
    });
  }

  return { linhas, erros };
}

/** `15/08/2026`, `2026-08-15`, `15-08-2026`. */
export function dataDoExtratoCsv(bruto: string): string | null {
  const texto = bruto.trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(texto)) return dataDoOfx(texto.replace(/-/g, ""));
  const achado = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})/.exec(texto);
  if (!achado) return dataDoOfx(texto);
  const [, dia, mes, ano] = achado;
  return dataDoOfx(`${ano}${mes!.padStart(2, "0")}${dia!.padStart(2, "0")}`);
}

/** Divisao de CSV que respeita aspas: descricao de banco tem `;` dentro. */
function dividir(linha: string, separador: string): string[] {
  const campos: string[] = [];
  let atual = "";
  let dentroDeAspas = false;
  for (let i = 0; i < linha.length; i++) {
    const c = linha[i]!;
    if (c === '"') {
      if (dentroDeAspas && linha[i + 1] === '"') {
        atual += '"';
        i++;
      } else {
        dentroDeAspas = !dentroDeAspas;
      }
    } else if (c === separador && !dentroDeAspas) {
      campos.push(atual);
      atual = "";
    } else {
      atual += c;
    }
  }
  campos.push(atual);
  return campos;
}
