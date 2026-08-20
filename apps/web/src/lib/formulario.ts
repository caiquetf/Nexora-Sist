/**
 * O que uma Server Action devolve ao formulario que a chamou.
 *
 * Mora num arquivo SEM nada de servidor de proposito. O formulario e componente
 * de cliente e precisa deste tipo e do estado inicial; se eles viessem de
 * `acoes.ts`, o empacotador puxaria junto a leitura de cookie e o build
 * quebraria - e a versao que nao quebrasse teria levado codigo de servidor para
 * dentro do navegador, que e pior.
 *
 * `campos` traz a mensagem POR campo, vinda dos `details` do envelope de erro da
 * API. Quando o backend recusa, a pessoa precisa ver a recusa NO campo, e nao
 * numa faixa vermelha no topo que nao diz o que corrigir.
 */
export interface EstadoDeFormulario {
  readonly ok: boolean;
  readonly mensagem?: string;
  readonly campos?: Readonly<Record<string, string>>;
  /** Correlaciona com o log tecnico quando alguem abre chamado. */
  readonly traceId?: string;
}

export const ESTADO_INICIAL: EstadoDeFormulario = { ok: false };

/** Erro de validacao local, na mesma forma do envelope da API. */
export const TRACE_LOCAL = "validação-local";

/**
 * Identidade estavel para uma linha repetivel do formulario.
 *
 * As linhas de endereco, contato e unidade sao campos NAO controlados: o valor
 * mora no DOM, e nao no estado. Com `key={indice}`, remover a linha do meio faz
 * o React reaproveitar o mesmo no do DOM para a linha seguinte - e o que a
 * pessoa digitou permanece na tela deslocado uma posicao. O formulario entao
 * envia a lista inteira com os valores trocados de lugar, e como o servico
 * SUBSTITUI a lista, o endereco apagado nao e o que foi removido.
 *
 * Uma chave propria por linha resolve na raiz: a linha removida desmonta, e as
 * outras continuam com o no que sempre foi delas.
 */
let sequenciaDeLinhas = 0;

export function comChave<T>(item: T): T & { readonly chave: string } {
  sequenciaDeLinhas += 1;
  return { ...item, chave: `linha-${sequenciaDeLinhas}` };
}
