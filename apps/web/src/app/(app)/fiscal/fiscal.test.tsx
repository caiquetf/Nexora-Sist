import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { ESTADO_INICIAL } from "../../../lib/formulario";
import { AcoesDaNota } from "./[documentId]/acoes-da-nota";
import { ListaDeNotas } from "./lista";
import {
  ROTULO_DA_SITUACAO,
  SITUACOES,
  TOM_DA_SITUACAO,
  chaveLegivel,
  type DocumentoFiscal,
} from "./tipos";

afterEach(cleanup);

const NOTA: DocumentoFiscal = {
  id: "n1",
  modelo: "55",
  serie: 1,
  numero: 42,
  ambiente: "1",
  situacao: "autorizado",
  chave: "3".repeat(44),
  destinatario: "Maria Oliveira",
  documentoDoDestinatario: "39053344705",
  emitidoEm: "2026-03-10T12:00:00.000Z",
  autorizadoEm: "2026-03-10T12:00:05.000Z",
  protocolo: "135260000123456",
  codigoDaSefaz: "100",
  mensagemDaSefaz: "Autorizado o uso da NF-e",
  total: "100.000000",
  origem: "sale",
  origemId: "v1",
};

const acoes = {
  transmitir: vi.fn(async () => ESTADO_INICIAL),
  consultar: vi.fn(async () => ESTADO_INICIAL),
  cancelar: vi.fn(async () => ESTADO_INICIAL),
};

function renderAcoes(over: Partial<Parameters<typeof AcoesDaNota>[0]> = {}) {
  return render(
    <AcoesDaNota
      documentId="n1"
      situacao="autorizado"
      podeEmitir
      podeCancelar
      {...acoes}
      {...over}
    />,
  );
}

describe("a lista de notas", () => {
  it("marca a nota de homologacao, que nao tem valor fiscal", () => {
    // Quem olha a lista precisa saber disso sem abrir a nota: entregar ao
    // cliente uma nota de homologacao e entregar um papel que nao vale.
    render(<ListaDeNotas notas={[{ ...NOTA, ambiente: "2" }]} moeda="BRL" filtrada={false} />);
    expect(screen.getAllByText(/homologação/i).length).toBeGreaterThan(0);
  });

  it("nao marca a nota de producao", () => {
    render(<ListaDeNotas notas={[NOTA]} moeda="BRL" filtrada={false} />);
    expect(screen.queryByText(/homologação/i)).toBeNull();
  });

  it("vazio por filtro e vazio por cadastro dizem coisas diferentes", () => {
    const { unmount } = render(<ListaDeNotas notas={[]} moeda="BRL" filtrada />);
    expect(screen.getByText(/Nenhuma nota nesta situação/i)).toBeTruthy();
    unmount();

    render(<ListaDeNotas notas={[]} moeda="BRL" filtrada={false} />);
    expect(screen.getByText(/nascem de uma venda concluída/i)).toBeTruthy();
  });

  it("a nota sem numero aparece como tal, e nao como zero", () => {
    render(
      <ListaDeNotas
        notas={[{ ...NOTA, numero: null, situacao: "rascunho" }]}
        moeda="BRL"
        filtrada={false}
      />,
    );
    expect(screen.getByText(/sem número/i)).toBeTruthy();
  });
});

describe("as acoes da nota", () => {
  it("na ENVIADA SEM RESPOSTA, avisa para nao emitir outra e oferece consultar", () => {
    // E o defeito que duplica nota: o operador ve "enviada", nao entende, e
    // emite outra - enquanto a primeira pode estar autorizada na SEFAZ.
    renderAcoes({ situacao: "transmitido" });
    expect(screen.getByText(/Não emita outra/i)).toBeTruthy();
    expect(screen.getByRole("button", { name: /Consultar na SEFAZ/i })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Transmitir/i })).toBeNull();
  });

  it("na REJEITADA, diz que o numero e o mesmo", () => {
    renderAcoes({ situacao: "rejeitado" });
    expect(screen.getByRole("button", { name: /transmitir de novo/i })).toBeTruthy();
    expect(screen.getByText(/mesmo número/i)).toBeTruthy();
  });

  it("na DENEGADA, explica que nao se cancela nem se inutiliza", () => {
    renderAcoes({ situacao: "denegado" });
    expect(screen.getByText(/nunca foi autorizada/i)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Cancelar nota/i })).toBeNull();
  });

  it("so a AUTORIZADA oferece cancelar", () => {
    for (const situacao of SITUACOES.filter((s) => s !== "autorizado")) {
      const { unmount } = renderAcoes({ situacao });
      expect({ situacao, botao: screen.queryByRole("button", { name: /Cancelar nota/i }) }).toEqual(
        {
          situacao,
          botao: null,
        },
      );
      unmount();
    }
    renderAcoes({ situacao: "autorizado" });
    expect(screen.getByRole("button", { name: /Cancelar nota/i })).toBeTruthy();
  });

  it("sem permissao de emitir, o botao nao aparece", () => {
    // A tela nao protege nada - a API tem os guards -, mas nao pode discordar
    // deles: oferecer o que a API recusa faz o operador descobrir a regra por
    // uma mensagem de erro, com o cliente esperando.
    renderAcoes({ situacao: "pendente", podeEmitir: false });
    expect(screen.queryByRole("button", { name: /Transmitir/i })).toBeNull();
  });

  it("sem permissao de cancelar, o formulario nao aparece", () => {
    renderAcoes({ situacao: "autorizado", podeCancelar: false });
    expect(screen.queryByRole("button", { name: /Cancelar nota/i })).toBeNull();
  });

  it("estado terminal diz que nao ha o que fazer", () => {
    renderAcoes({ situacao: "cancelado" });
    expect(screen.getByText(/Nada a fazer/i)).toBeTruthy();
  });
});

describe("a chave de acesso na tela", () => {
  it("sai em blocos de quatro, que e como se confere no papel", () => {
    expect(chaveLegivel("1234567890")).toBe("1234 5678 90");
    expect(chaveLegivel(null)).toBe("—");
  });
});

/**
 * A tela usa a lista DO MODULO, e nao uma copia.
 *
 * `tipos.ts` importa `@nexora/module-fiscal/contracts`, que reune so o dominio
 * livre do kernel. O que este caso guarda e o outro lado: toda situacao que o
 * modulo conhece precisa ter rotulo e tom aqui, senao a tela mostraria o nome
 * cru do estado - ou, pior, um `undefined` no lugar dele.
 */
describe("a tela cobre todo o dominio", () => {
  it("toda situacao tem rotulo e tom", () => {
    for (const estado of SITUACOES) {
      expect({ estado, rotulo: ROTULO_DA_SITUACAO[estado] }).toEqual({
        estado,
        rotulo: expect.any(String),
      });
      expect(TOM_DA_SITUACAO[estado]).toBeTruthy();
    }
  });

  it("o estado que pede acao e o unico marcado como aviso", () => {
    // `transmitido` pinta de aviso porque e o que exige consulta. Pinta-lo de
    // neutro faria a nota mais urgente da lista parecer a mais tranquila.
    const avisos = SITUACOES.filter((s) => TOM_DA_SITUACAO[s] === "aviso");
    expect(avisos).toEqual(["transmitido"]);
  });
});
