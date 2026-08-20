/**
 * Quando tirar o proximo backup, e o que apagar depois.
 *
 * Duas funcoes puras, separadas do laco que dorme e executa, porque sao elas
 * que erram: "todo dia as 2h" com horario de verao, mes virando, e a pergunta
 * mais cara de todas - quantos arquivos guardar antes que o disco encha e os
 * backups parem sem ninguem perceber.
 */

/**
 * Proxima ocorrencia da hora configurada, no fuso do SERVIDOR.
 *
 * Fuso local e nao UTC: "backup as 2h" significa 2h da madrugada de quem opera
 * a loja - a hora em que ninguem esta usando o sistema. Em UTC, um cliente no
 * Brasil teria o backup as 23h, no meio do fechamento do caixa.
 */
export function proximaExecucao(agora: Date, hora: number, minuto = 0): Date {
  // Hora invalida vira Invalid Date, `getTime()` vira NaN, a espera vira
  // `setTimeout(NaN)` - que dispara IMEDIATAMENTE. O resultado seria backup em
  // rajada continua, enchendo o disco em minutos. Falha fechada no padrao.
  if (!Number.isInteger(hora) || hora < 0 || hora > 23) {
    throw new RangeError(`hora invalida para o backup: ${hora}. Use um inteiro de 0 a 23.`);
  }
  const alvo = new Date(agora);
  alvo.setHours(hora, minuto, 0, 0);
  // Ja passou hoje: fica para amanha. `setDate` com 32 normaliza sozinho o
  // virar do mes e do ano, entao nao ha aritmetica de calendario aqui.
  if (alvo.getTime() <= agora.getTime()) alvo.setDate(alvo.getDate() + 1);
  return alvo;
}

export interface ArquivoDeBackup {
  readonly nome: string;
  readonly criadoEm: Date;
}

/**
 * O que apagar para manter `guardar` arquivos.
 *
 * Retencao existe porque backup sem ela para sozinho: o disco enche, a escrita
 * falha, e - se ninguem estiver olhando - a instalacao passa meses sem backup
 * novo achando que tem. Guardar os N mais RECENTES, e nao os N primeiros: o
 * arquivo mais util e sempre o de ontem.
 *
 * `guardar` invalido ou abaixo de 1 nao apaga nada. Uma configuracao errada nao
 * pode resultar em zero backups - esse e o unico desfecho pior do que disco
 * cheio.
 */
export function aposentar(
  arquivos: readonly ArquivoDeBackup[],
  guardar: number,
): readonly ArquivoDeBackup[] {
  // `Number.isInteger` e nao `guardar < 1`: `NaN < 1` e falso, e `slice(NaN)`
  // devolve a lista INTEIRA - a configuracao errada apagaria todos os backups
  // de uma vez, que e o desfecho que este arquivo existe para impedir.
  if (!Number.isInteger(guardar) || guardar < 1) return [];
  const doMaisNovo = [...arquivos].sort((a, b) => b.criadoEm.getTime() - a.criadoEm.getTime());
  return doMaisNovo.slice(guardar);
}

/** Nome do arquivo: ordenavel por nome, legivel por gente. */
export function nomeDeArquivo(momento: Date): string {
  const d = (n: number) => String(n).padStart(2, "0");
  return (
    `nexora-${momento.getFullYear()}${d(momento.getMonth() + 1)}${d(momento.getDate())}` +
    `-${d(momento.getHours())}${d(momento.getMinutes())}.nxbk`
  );
}

/**
 * Um numero de configuracao, com padrao e faixa.
 *
 * `Number("dois")` e `NaN`, e `NaN` atravessa comparacao sem reclamar: passa
 * por `< 1`, por `> 0` e por qualquer outra. Ler direto de `process.env` com
 * `Number(...)` foi o que deixou `BACKUP_KEEP=dois` capaz de apagar todos os
 * backups. Aqui o valor invalido cai no padrao e AVISA - silencio seria
 * trocar um desastre por outro, mais lento.
 */
export function numeroDeAmbiente(
  nome: string,
  bruto: string | undefined,
  padrao: number,
  faixa: { min: number; max: number },
  avisar: (mensagem: string) => void = console.error,
): number {
  if (bruto === undefined || bruto.trim() === "") return padrao;

  const valor = Number(bruto);
  if (!Number.isInteger(valor) || valor < faixa.min || valor > faixa.max) {
    avisar(
      `${nome}="${bruto}" nao e um inteiro entre ${faixa.min} e ${faixa.max}. ` +
        `Usando ${padrao}.`,
    );
    return padrao;
  }
  return valor;
}
