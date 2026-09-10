import { Injectable, Logger } from "@nestjs/common";
import type {
  DocumentoParaTransmitir,
  EmissorFiscal,
  PedidoDeCancelamento,
  PedidoDeCorrecao,
  PedidoDeInutilizacao,
  SituacaoNaSefaz,
} from "@nexora/module-fiscal";
import type {
  AmbienteFiscal,
  ResultadoDaTransmissao,
  ResultadoDeEvento,
} from "@nexora/module-fiscal";
import { loadEnv } from "../config/env";

/**
 * O adaptador do sidecar fiscal.
 *
 * Fala HTTP com o contêiner que guarda o certificado, e traduz o que vier -
 * inclusive o silencio - para o vocabulario da porta.
 *
 * ---------------------------------------------------------------------------
 * A regra que este arquivo existe para cumprir
 * ---------------------------------------------------------------------------
 *
 * `transmitir`, `cancelar`, `corrigir` e `inutilizar` NAO LANCAM quando a
 * resposta nao chega. Tempo esgotado, conexao recusada, 502 do proxy: tudo isso
 * vira `indeterminado`, porque do lado de la a nota PODE ter sido autorizada. E
 * a diferenca entre "nao sei" e "falhou" e a diferenca entre uma consulta e uma
 * nota duplicada que so pode ser cancelada com justificativa.
 *
 * Lancar continua certo para o que nunca chegou a SEFAZ - corpo malformado,
 * resposta que nao e JSON. Esses sao defeito nosso, e escondê-los como
 * "indeterminado" mandaria o operador consultar uma chave que nao existe.
 */
@Injectable()
export class SidecarFiscalAdapter implements EmissorFiscal {
  private readonly logger = new Logger(SidecarFiscalAdapter.name);
  private readonly base: string | null;
  private readonly timeoutMs: number;

  constructor() {
    const env = loadEnv();
    this.base = env.FISCAL_SIDECAR_URL?.trim().replace(/\/$/, "") || null;
    this.timeoutMs = env.FISCAL_SIDECAR_TIMEOUT_MS;
  }

  /**
   * Sem sidecar configurado a emissao esta DESLIGADA, e isso nao e falha.
   *
   * A frase e a mesma em todos os caminhos e diz o que fazer, em vez de deixar
   * o operador diante de um erro de conexao para um endereco que ninguem
   * configurou.
   */
  private get desligado(): string {
    return (
      "A emissão fiscal não está configurada nesta instalação " +
      "(FISCAL_SIDECAR_URL vazio). Configure o sidecar fiscal antes de emitir."
    );
  }

  async transmitir(documento: DocumentoParaTransmitir): Promise<ResultadoDaTransmissao> {
    if (!this.base) return { tipo: "indeterminado", motivo: this.desligado };

    const resposta = await this.pedir("/transmitir", documento);
    if (!resposta.ok) return { tipo: "indeterminado", motivo: resposta.motivo };

    const corpo = resposta.corpo as Record<string, unknown>;
    switch (corpo.situacao) {
      case "autorizado":
        return {
          tipo: "autorizado",
          protocolo: String(corpo.protocolo ?? ""),
          chave: String(corpo.chave ?? documento.chave),
          autorizadoEm: this.autorizadoEm(corpo.autorizadoEm),
          codigo: String(corpo.codigo ?? ""),
          mensagem: String(corpo.mensagem ?? ""),
          xml: String(corpo.xml ?? ""),
        };
      case "rejeitado":
        return {
          tipo: "rejeitado",
          codigo: String(corpo.codigo ?? ""),
          mensagem: String(corpo.mensagem ?? ""),
        };
      case "denegado":
        return {
          tipo: "denegado",
          codigo: String(corpo.codigo ?? ""),
          mensagem: String(corpo.mensagem ?? ""),
          ...(corpo.chave ? { chave: String(corpo.chave) } : {}),
        };
      default:
        // Situacao que este adaptador nao conhece. Tratar como rejeicao seria
        // afirmar que a nota NAO passou, e nao sabemos disso: o sidecar pode
        // ter aprendido uma resposta nova. "Nao sei" e a leitura honesta.
        this.logger.error(
          `O sidecar devolveu uma situacao desconhecida: ${JSON.stringify(corpo.situacao)}`,
        );
        return {
          tipo: "indeterminado",
          motivo: `situação desconhecida devolvida pelo sidecar: ${String(corpo.situacao)}`,
        };
    }
  }

  async consultar(chave: string, ambiente: AmbienteFiscal): Promise<SituacaoNaSefaz> {
    if (!this.base) return { tipo: "indeterminado", motivo: this.desligado };

    const resposta = await this.pedir("/consultar", { chave, ambiente });
    if (!resposta.ok) return { tipo: "indeterminado", motivo: resposta.motivo };

    const corpo = resposta.corpo as Record<string, unknown>;
    const codigo = String(corpo.codigo ?? "");
    const mensagem = String(corpo.mensagem ?? "");

    switch (corpo.situacao) {
      case "autorizado":
        return {
          tipo: "autorizado",
          protocolo: String(corpo.protocolo ?? ""),
          autorizadoEm: this.autorizadoEm(corpo.autorizadoEm),
          codigo,
          mensagem,
          xml: String(corpo.xml ?? ""),
        };
      case "cancelado":
        return { tipo: "cancelado", protocolo: String(corpo.protocolo ?? ""), codigo, mensagem };
      case "denegado":
        return { tipo: "denegado", codigo, mensagem };
      case "inexistente":
        return { tipo: "inexistente", codigo, mensagem };
      default:
        return {
          tipo: "indeterminado",
          motivo: `situação desconhecida na consulta: ${String(corpo.situacao)}`,
        };
    }
  }

  cancelar(pedido: PedidoDeCancelamento): Promise<ResultadoDeEvento> {
    return this.evento("/cancelar", pedido);
  }

  corrigir(pedido: PedidoDeCorrecao): Promise<ResultadoDeEvento> {
    return this.evento("/corrigir", pedido);
  }

  inutilizar(pedido: PedidoDeInutilizacao): Promise<ResultadoDeEvento> {
    return this.evento("/inutilizar", pedido);
  }

  async saude(): Promise<{
    disponivel: boolean;
    certificadoValidoAte: Date | null;
    detalhe: string;
  }> {
    if (!this.base) {
      return { disponivel: false, certificadoValidoAte: null, detalhe: this.desligado };
    }
    const resposta = await this.pedir("/saude", {}, "GET");
    if (!resposta.ok) {
      return { disponivel: false, certificadoValidoAte: null, detalhe: resposta.motivo };
    }
    const corpo = resposta.corpo as Record<string, unknown>;
    return {
      disponivel: corpo.disponivel === true,
      certificadoValidoAte: dataOuNulo(corpo.certificadoValidoAte),
      detalhe: String(corpo.detalhe ?? ""),
    };
  }

  /**
   * A data da autorizacao, que NAO pode faltar.
   *
   * Se o sidecar mandar algo que nao e data, a nota mesmo assim foi autorizada -
   * o protocolo esta ali. Descartar a autorizacao por causa do carimbo seria
   * perder a nota; entao vale AGORA, que erra por segundos, com o registro alto
   * no log. A epoch erraria por 56 anos e quebraria o prazo de cancelamento.
   */
  private autorizadoEm(valor: unknown): Date {
    const data = dataOuNulo(valor);
    if (data) return data;
    this.logger.error(
      `O sidecar autorizou sem data legivel (${JSON.stringify(valor)}). ` +
        "Usando o instante atual: o protocolo prova a autorizacao, e a epoch quebraria o prazo de cancelamento.",
    );
    return new Date();
  }

  private async evento(caminho: string, pedido: unknown): Promise<ResultadoDeEvento> {
    if (!this.base) return { tipo: "indeterminado", motivo: this.desligado };

    const resposta = await this.pedir(caminho, pedido);
    if (!resposta.ok) return { tipo: "indeterminado", motivo: resposta.motivo };

    const corpo = resposta.corpo as Record<string, unknown>;
    if (corpo.situacao === "aceito") {
      return {
        tipo: "aceito",
        protocolo: String(corpo.protocolo ?? ""),
        codigo: String(corpo.codigo ?? ""),
        mensagem: String(corpo.mensagem ?? ""),
        xml: String(corpo.xml ?? ""),
      };
    }
    if (corpo.situacao === "recusado") {
      return {
        tipo: "recusado",
        codigo: String(corpo.codigo ?? ""),
        mensagem: String(corpo.mensagem ?? ""),
      };
    }
    return {
      tipo: "indeterminado",
      motivo: `situação desconhecida no evento: ${String(corpo.situacao)}`,
    };
  }

  /**
   * Uma requisicao ao sidecar.
   *
   * Devolve `{ ok: false, motivo }` para TUDO o que impede saber a resposta -
   * rede, tempo esgotado, status fora de 2xx. Quem chama transforma isso em
   * `indeterminado`; nada aqui lanca por isso.
   */
  private async pedir(
    caminho: string,
    corpo: unknown,
    metodo: "GET" | "POST" = "POST",
  ): Promise<{ ok: true; corpo: unknown } | { ok: false; motivo: string }> {
    const relogio = AbortSignal.timeout(this.timeoutMs);
    try {
      const resposta = await fetch(`${this.base}${caminho}`, {
        method: metodo,
        headers: { "Content-Type": "application/json" },
        ...(metodo === "POST" ? { body: JSON.stringify(corpo) } : {}),
        signal: relogio,
      });

      if (!resposta.ok) {
        // 4xx e 5xx do sidecar ou do proxy nao dizem o que aconteceu com a
        // nota: a requisicao pode ter chegado a SEFAZ e a resposta ter se
        // perdido na volta.
        return {
          ok: false,
          motivo: `o sidecar respondeu ${resposta.status} em ${caminho}`,
        };
      }

      const texto = await resposta.text();
      try {
        return { ok: true, corpo: texto ? JSON.parse(texto) : {} };
      } catch {
        // Resposta que nao e JSON e defeito de integracao, e nao ausencia de
        // resposta - mas ela chegou DEPOIS de a requisicao ter ido, entao o
        // destino da nota continua desconhecido. Registra alto e devolve
        // "nao sei", que e o unico caminho seguro.
        this.logger.error(
          `O sidecar devolveu resposta ilegivel em ${caminho}: ${texto.slice(0, 200)}`,
        );
        return { ok: false, motivo: `resposta ilegível do sidecar em ${caminho}` };
      }
    } catch (erro) {
      const motivo =
        relogio.aborted || (erro as Error)?.name === "TimeoutError"
          ? `o sidecar não respondeu em ${this.timeoutMs} ms`
          : `falha ao falar com o sidecar: ${(erro as Error)?.message ?? String(erro)}`;
      this.logger.warn(`${caminho}: ${motivo}`);
      return { ok: false, motivo };
    }
  }
}

/**
 * Uma data vinda do sidecar, ou `null` quando ela nao e data.
 *
 * `null` e nao uma data de mentira: a epoch (1970) atravessaria toda comparacao
 * sem reclamar e diria "fora do prazo" no cancelamento de uma nota autorizada
 * agora - o operador veria a SEFAZ recusar um cancelamento que ele tinha
 * direito de fazer, sem nada explicando o porque.
 *
 * E `Invalid Date` NAO basta para saber que a data e de mentira. Conferir por
 * ida e volta e o mesmo cuidado que `somarDias` de Compras ja tomava, pelo mesmo
 * motivo: `new Date("2026-02-30")` nao e invalida - o JavaScript rola o dia
 * excedente e devolve 2 de marco, calado. Uma autorizacao com o dia rolado
 * andaria dois dias, e sao dois dias a menos - ou a mais - na janela de
 * cancelamento, que e contada em horas a partir dela.
 */
function dataOuNulo(valor: unknown): Date | null {
  if (valor === null || valor === undefined || valor === "") return null;
  const texto = String(valor);
  const data = new Date(texto);
  if (Number.isNaN(data.getTime())) return null;

  // O dia que voltou tem de ser o dia que entrou. Vale so para o texto que
  // COMECA com `YYYY-MM-DD` - a unica forma em que o sidecar manda instante, e
  // a unica em que a comparacao significa alguma coisa.
  const escrito = /^(\d{4}-\d{2}-\d{2})/.exec(texto);
  if (escrito && data.toISOString().slice(0, 10) !== escrito[1]) return null;

  return data;
}
