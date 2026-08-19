/**
 * Junta classes, descartando o que for falso.
 *
 * Proposital nao usar `clsx` nem `tailwind-merge`: sao quinze linhas de
 * necessidade real, e uma dependencia por isso e superficie sem contrapartida.
 * `tailwind-merge` resolveria conflito entre utilitarios, mas o conflito nasce
 * de empilhar classes contraditorias - e aqui cada componente decide as suas,
 * com a variante escolhendo o conjunto em vez de sobrepor.
 */
export function cn(...partes: (string | false | null | undefined)[]): string {
  return partes.filter(Boolean).join(" ");
}
