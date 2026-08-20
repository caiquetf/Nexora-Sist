import type { RoleValue } from "@nexora/contracts";

/**
 * Nomes em portugues do que a API devolve em ingles.
 *
 * Num so lugar de proposito: papel aparece no cabecalho, na lista de usuarios,
 * na matriz de permissoes e na auditoria, e traduzir em cada tela produz
 * "Gerente" numa e "Manager" na outra - a mesma pessoa parecendo ter dois
 * papeis diferentes.
 *
 * A chave continua sendo o valor da API. O rotulo e apresentacao; regra nenhuma
 * depende dele.
 */
export const ROTULO_DE_PAPEL: Readonly<Record<RoleValue, string>> = Object.freeze({
  viewer: "Consulta",
  operator: "Operação",
  manager: "Gerência",
  admin: "Administração",
  owner: "Proprietário",
});

/** Papel desconhecido aparece como veio, e nao como campo vazio. */
export function rotuloDePapel(papel: string): string {
  return ROTULO_DE_PAPEL[papel as RoleValue] ?? papel;
}

/**
 * Data e hora no formato do Brasil.
 *
 * Fuso do SERVIDOR do cliente, e nao UTC: um lancamento feito as 23h de terca
 * mostrado como quarta-feira faz o operador procurar no dia errado.
 */
export function dataHora(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short" }).format(d);
}

/**
 * CNPJ ou CPF para leitura.
 *
 * O banco guarda so digitos - pontuacao e formatacao de tela, e guardar
 * `12.345.678/0001-90` e `12345678000190` como coisas diferentes cadastraria a
 * mesma empresa duas vezes sem o indice unico perceber. A pontuacao volta aqui,
 * onde alguem le.
 *
 * Valor com tamanho inesperado sai como veio: inventar pontuacao sobre um
 * documento truncado inventaria um documento.
 */
export function documento(valor: string | null): string {
  if (!valor) return "—";
  const digitos = valor.replace(/\D/g, "");
  if (digitos.length === 14) {
    return digitos.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, "$1.$2.$3/$4-$5");
  }
  if (digitos.length === 11) {
    return digitos.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, "$1.$2.$3-$4");
  }
  return valor;
}
