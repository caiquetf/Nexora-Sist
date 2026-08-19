import { spawn } from "node:child_process";
import type { Readable, Writable } from "node:stream";

/**
 * Conversa com o PostgreSQL pelas ferramentas dele.
 *
 * `pg_dump` e `pg_restore`, e nao uma copia tabela a tabela escrita aqui. A
 * razao nao e preguica: as duas conhecem ordem de dependencia, tipos que a
 * biblioteca de driver nao representa fielmente, sequencias, `identity`,
 * particao e o que o PostgreSQL acrescentar na proxima versao. Uma copia
 * propria acerta o caso simples e erra o do cliente que usa o recurso que
 * ninguem lembrou - e erra em silencio, num arquivo que so sera lido no pior
 * dia possivel.
 *
 * A consequencia e uma exigencia de instalacao: as ferramentas cliente do
 * PostgreSQL precisam existir onde o backup roda, numa versao IGUAL OU MAIOR
 * que a do servidor. `verificarFerramentas` responde isso antes de qualquer
 * coisa, para a falha aparecer na configuracao e nao no primeiro backup
 * agendado da madrugada.
 */

export interface FalhaDeProcesso {
  readonly comando: string;
  readonly codigo: number | null;
  readonly sinal: NodeJS.Signals | null;
  readonly erro: string;
}

export class ErroDeProcesso extends Error {
  constructor(readonly falha: FalhaDeProcesso) {
    super(
      `${falha.comando} terminou com ${falha.sinal ?? `codigo ${falha.codigo}`}` +
        (falha.erro ? `: ${falha.erro.trim()}` : ""),
    );
    this.name = "ErroDeProcesso";
  }
}

/** Ultimas linhas do stderr: o erro util do `pg_restore` vem no fim, nao no inicio. */
function ultimasLinhas(texto: string, quantas = 8): string {
  return texto.trimEnd().split("\n").slice(-quantas).join("\n");
}

export interface OpcoesDeProcesso {
  /** Para onde vai a saida padrao. Ausente: descartada. */
  readonly saida?: Writable;
  /** De onde vem a entrada padrao. Ausente: fechada. */
  readonly entrada?: Readable;
  readonly ambiente?: NodeJS.ProcessEnv;
}

/**
 * Roda um comando e espera o fim.
 *
 * A senha NUNCA vai na linha de comando: `ps` de qualquer usuario da maquina
 * mostraria a URL inteira, com a senha do banco, para quem estivesse olhando.
 * Vai por ambiente, e a URL entra por `PGURL`-like nas variaveis que as
 * ferramentas ja leem.
 */
export function rodar(
  comando: string,
  argumentos: readonly string[],
  opcoes: OpcoesDeProcesso = {},
): Promise<void> {
  return new Promise((resolver, rejeitar) => {
    const processo = spawn(comando, [...argumentos], {
      env: { ...process.env, ...opcoes.ambiente },
      stdio: [opcoes.entrada ? "pipe" : "ignore", opcoes.saida ? "pipe" : "ignore", "pipe"],
    });

    let erro = "";
    processo.stderr?.setEncoding("utf8");
    processo.stderr?.on("data", (pedaco: string) => {
      erro += pedaco;
    });

    if (opcoes.entrada && processo.stdin) {
      opcoes.entrada.pipe(processo.stdin);
      opcoes.entrada.on("error", rejeitar);
    }
    if (opcoes.saida && processo.stdout) {
      processo.stdout.pipe(opcoes.saida);
      opcoes.saida.on("error", rejeitar);
    }

    processo.on("error", (e) =>
      rejeitar(
        new ErroDeProcesso({ comando, codigo: null, sinal: null, erro: (e as Error).message }),
      ),
    );

    let saidaTerminou = !opcoes.saida;
    let processoTerminou = false;
    let codigoFinal: number | null = null;
    let sinalFinal: NodeJS.Signals | null = null;

    const talvezResolver = (): void => {
      if (!saidaTerminou || !processoTerminou) return;
      if (codigoFinal === 0) resolver();
      else
        rejeitar(
          new ErroDeProcesso({
            comando,
            codigo: codigoFinal,
            sinal: sinalFinal,
            erro: ultimasLinhas(erro),
          }),
        );
    };

    // Espera o destino terminar de ESCREVER, e nao apenas o processo sair: o
    // processo pode encerrar com o ultimo bloco ainda a caminho do disco, e
    // resolver ali produziria um arquivo incompleto que parece completo.
    opcoes.saida?.on("finish", () => {
      saidaTerminou = true;
      talvezResolver();
    });

    processo.on("close", (codigo, sinal) => {
      processoTerminou = true;
      codigoFinal = codigo;
      sinalFinal = sinal;
      talvezResolver();
    });
  });
}

export interface Ferramentas {
  readonly pgDump: string;
  readonly pgRestore: string;
  readonly psql: string;
}

export const FERRAMENTAS_PADRAO: Ferramentas = {
  pgDump: process.env.NEXORA_PG_DUMP ?? "pg_dump",
  pgRestore: process.env.NEXORA_PG_RESTORE ?? "pg_restore",
  psql: process.env.NEXORA_PSQL ?? "psql",
};
