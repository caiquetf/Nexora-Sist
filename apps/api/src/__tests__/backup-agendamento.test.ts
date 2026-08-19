import { describe, expect, it } from "vitest";
import { aposentar, nomeDeArquivo, proximaExecucao } from "../backup/agendamento";

/**
 * Agendamento e retencao.
 *
 * Sao as duas partes do backup automatico que falham em silencio: um horario
 * calculado errado atrasa o backup em um dia, e uma retencao errada enche o
 * disco - e nos dois casos ninguem percebe ate precisar do arquivo.
 */

describe("proxima execucao", () => {
  it("marca para hoje quando a hora ainda nao passou", () => {
    const agora = new Date(2026, 7, 19, 1, 30);
    expect(proximaExecucao(agora, 2)).toEqual(new Date(2026, 7, 19, 2, 0, 0, 0));
  });

  it("marca para amanha quando a hora ja passou", () => {
    const agora = new Date(2026, 7, 19, 3, 0);
    expect(proximaExecucao(agora, 2)).toEqual(new Date(2026, 7, 20, 2, 0, 0, 0));
  });

  it("nao repete a execucao que acabou de acontecer", () => {
    // Exatamente na hora marcada: o proximo e amanha. Sem o `<=`, o laco
    // acordaria, executaria e recalcularia para o mesmo instante - tirando
    // backups em rajada ate o relogio passar do minuto.
    const agora = new Date(2026, 7, 19, 2, 0, 0, 0);
    expect(proximaExecucao(agora, 2).getDate()).toBe(20);
  });

  it("vira o mes e o ano sem aritmetica de calendario", () => {
    const reveillon = new Date(2026, 11, 31, 5, 0);
    const proxima = proximaExecucao(reveillon, 2);
    expect(proxima.getFullYear()).toBe(2027);
    expect(proxima.getMonth()).toBe(0);
    expect(proxima.getDate()).toBe(1);
  });
});

describe("retencao", () => {
  const arquivo = (nome: string, dia: number): { nome: string; criadoEm: Date } => ({
    nome,
    criadoEm: new Date(2026, 7, dia),
  });

  it("guarda os mais RECENTES, e nao os primeiros da lista", () => {
    const lista = [arquivo("a", 10), arquivo("d", 19), arquivo("b", 12), arquivo("c", 15)];
    // O arquivo mais util e sempre o de ontem.
    expect(aposentar(lista, 2).map((a) => a.nome)).toEqual(["b", "a"]);
  });

  it("nao apaga nada quando ha menos arquivos do que o limite", () => {
    expect(aposentar([arquivo("a", 10)], 7)).toEqual([]);
  });

  it("configuracao invalida nao pode zerar os backups", () => {
    const lista = [arquivo("a", 10), arquivo("b", 12)];
    // Disco cheio e ruim; ficar sem backup nenhum por causa de um zero digitado
    // errado e o unico desfecho pior.
    expect(aposentar(lista, 0)).toEqual([]);
    expect(aposentar(lista, -3)).toEqual([]);
  });
});

describe("nome do arquivo", () => {
  it("ordena por nome na mesma ordem do tempo", () => {
    const antes = nomeDeArquivo(new Date(2026, 7, 9, 2, 5));
    const depois = nomeDeArquivo(new Date(2026, 7, 10, 2, 5));
    // Sem os zeros a esquerda, "9" viria depois de "10" numa listagem - e a
    // retencao por nome apagaria o arquivo errado.
    expect(antes).toBe("nexora-20260809-0205.nxbk");
    expect(antes < depois).toBe(true);
  });
});
