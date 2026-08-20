/**
 * Normalizacao do texto de busca.
 *
 * Existe por causa de um problema que so tem no Brasil e aparece no primeiro
 * dia de uso: ninguem digita acento na busca. Quem procura acucar escreve
 * "acucar", e o produto esta cadastrado como "Açúcar". Uma busca que nao
 * responde a isso e uma busca que o operador desiste de usar - e passa a rolar
 * a lista inteira.
 *
 * A normalizacao acontece na APLICACAO, e nao no banco com a extensao
 * `unaccent`, por um motivo de instalacao: o papel que aplica as migrations no
 * cliente e `NOSUPERUSER`, e instalar extensao pode simplesmente nao ser
 * possivel ali. Uma dependencia que funciona na maquina do fabricante e falha
 * na do cliente e pior do que nao existir.
 *
 * O mesmo texto normalizado e gravado na coluna `search_text` e usado para
 * montar a consulta - as duas pontas passam por AQUI, que e o que garante que
 * elas concordam.
 */

/**
 * Minusculas, sem acento, sem pontuacao.
 *
 * `NFD` separa a letra do acento e a faixa `̀-ͯ` apaga so o acento -
 * "ç" vira "c", "ã" vira "a", e o resto do texto fica intacto. Fazer isso com
 * uma tabela de substituicao escrita a mao erraria na primeira letra que
 * ninguem lembrou.
 */
export function normalizarParaBusca(texto: string): string {
  return (
    texto
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      // Pontuacao vira espaco, e nao nada: "PROD-1234" precisa ser encontrado
      // tanto por "prod" quanto por "1234".
      .replace(/[^a-z0-9]+/g, " ")
      .trim()
  );
}

/**
 * O texto que vai para a coluna de busca.
 *
 * Nome, codigo e codigo de barras juntos: o operador procura pelos tres, e
 * quem esta no balcao com o produto na mao procura pelo codigo de barras.
 */
export function textoDeBusca(partes: readonly (string | null | undefined)[]): string {
  return normalizarParaBusca(partes.filter(Boolean).join(" "));
}

/**
 * As palavras que o termo digitado procura.
 *
 * Todas precisam casar: quem digita "acucar cristal" quer o que tem as DUAS
 * palavras, em qualquer ordem e em qualquer posicao do nome. Buscar a frase
 * exata nao acharia "Cristal Acucar Refinado", e buscar qualquer uma das
 * palavras traria a loja inteira.
 *
 * Lista vazia quando nao sobra nada digitavel - e quem chama entao nao aplica
 * filtro nenhum, em vez de montar uma consulta que nao filtra coisa alguma.
 */
export function palavrasDaBusca(termo: string): string[] {
  return normalizarParaBusca(termo).split(" ").filter(Boolean);
}

/**
 * O limite superior do intervalo de prefixo.
 *
 * A busca por prefixo e um INTERVALO - `termo >= 'acuc' AND termo < <limite>` -
 * porque `>=` e `<` sao os unicos operadores de texto que o PostgreSQL aceita
 * aplicar ANTES da clausula de Row Level Security. `LIKE 'acuc%'` seria mais
 * legivel e nao serve: `~~` nao e leakproof, e sob RLS ele so roda como filtro
 * depois de a policy ja ter lido todas as linhas da empresa.
 *
 * `chr(255)` funciona como teto porque a coluna e `COLLATE "C"` e os termos sao
 * so letras minusculas e digitos: em ordem de byte, qualquer coisa que comece
 * com o prefixo vem antes dele.
 */
export const LIMITE_DE_PREFIXO = "\u00ff";

export function limiteSuperior(prefixo: string): string {
  return `${prefixo}${LIMITE_DE_PREFIXO}`;
}
