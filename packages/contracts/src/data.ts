/**
 * A data civil (AAAA-MM-DD) de um instante, no fuso LOCAL de quem executa.
 *
 * `toISOString().slice(0, 10)` da a data em UTC. No Brasil, das 21h a
 * meia-noite, isso ja e o DIA SEGUINTE: o titulo que vence hoje aparecia como
 * vencido, a baixa registrada a noite vinha datada de amanha - e a venda
 * concluida as 22h do ultimo dia do mes lancava receita no mes SEGUINTE, o que
 * so aparece no fechamento contabil, depois de alguem ja ter conferido o mes.
 *
 * "Local" e o fuso do processo: no navegador, o de quem esta na tela; no
 * servidor, o `TZ` do container, que a instalacao define junto com o horario
 * do backup (INSTALL.md). Nenhum dos dois e UTC por acaso.
 *
 * Instante invalido e RECUSADO: `getDate()` de `Invalid Date` e `NaN`, e a
 * data sairia "NaN-NaN-NaN" - um texto que atravessa qualquer comparacao de
 * string sem reclamar (CLAUDE.md, as armadilhas de JavaScript).
 */
export function dataLocal(instante: Date = new Date()): string {
  if (Number.isNaN(instante.getTime())) {
    throw new RangeError("dataLocal: instante invalido");
  }
  const d = (n: number) => String(n).padStart(2, "0");
  return `${instante.getFullYear()}-${d(instante.getMonth() + 1)}-${d(instante.getDate())}`;
}
