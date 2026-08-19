import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { Badge, Button, Field } from "./index";

/**
 * Primitivos da interface.
 *
 * O que estes casos verificam nao e aparencia - e o que a aparencia esconde: o
 * rotulo ligado ao campo, o erro anunciado, o botao que nao envia o formulario
 * sem pedir. Sao os defeitos que passam despercebidos em revisao visual e
 * aparecem no cliente como "nao funciona no meu celular" ou "o leitor de tela
 * nao le".
 */

describe("Button", () => {
  it("nao envia o formulario por acidente", async () => {
    // O padrao do HTML e `type="submit"`. Um botao auxiliar dentro de um
    // formulario - "buscar", "adicionar linha" - enviaria tudo sem que ninguem
    // tivesse pedido. E o defeito mais comum de formulario.
    const enviou = vi.fn((e: React.FormEvent) => e.preventDefault());
    render(
      <form onSubmit={enviou}>
        <Button>Buscar</Button>
      </form>,
    );

    await userEvent.click(screen.getByRole("button", { name: "Buscar" }));
    expect(enviou).not.toHaveBeenCalled();
  });

  it("continua podendo enviar quando e esse o papel dele", async () => {
    const enviou = vi.fn((e: React.FormEvent) => e.preventDefault());
    render(
      <form onSubmit={enviou}>
        <Button type="submit">Salvar</Button>
      </form>,
    );

    await userEvent.click(screen.getByRole("button", { name: "Salvar" }));
    expect(enviou).toHaveBeenCalledOnce();
  });

  it("ocupado ANUNCIA o estado, e nao apenas desenha o giro", async () => {
    render(<Button busy>Salvando</Button>);
    const botao = screen.getByRole("button", { name: "Salvando" });
    expect(botao).toHaveAttribute("aria-busy", "true");
    expect(botao).toBeDisabled();
  });

  it("ocupado nao dispara a acao duas vezes", async () => {
    const clicou = vi.fn();
    render(
      <Button busy onClick={clicou}>
        Salvando
      </Button>,
    );
    await userEvent.click(screen.getByRole("button", { name: "Salvando" }));
    expect(clicou).not.toHaveBeenCalled();
  });

  it("o alvo tocavel tem altura minima nas duas medidas", () => {
    // O NEXORA roda no Android; abaixo de 44px o dedo erra.
    const { rerender } = render(<Button size="md">Grande</Button>);
    expect(screen.getByRole("button")).toHaveClass("min-h-11");
    rerender(<Button size="sm">Pequeno</Button>);
    expect(screen.getByRole("button")).toHaveClass("min-h-9");
  });
});

describe("Field", () => {
  it("liga o rotulo ao campo, sem depender de ninguem lembrar", () => {
    render(<Field label="Razao social" />);
    // `getByLabelText` so encontra se a ligacao existir de verdade.
    expect(screen.getByLabelText("Razao social")).toBeInTheDocument();
  });

  it("anuncia o erro e marca o campo como invalido", () => {
    // Campo apenas pintado de vermelho nao existe para quem usa leitor de tela,
    // nem para quem nao distingue vermelho.
    render(<Field label="E-mail" error="informe um e-mail valido" />);

    const campo = screen.getByLabelText("E-mail");
    expect(campo).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByRole("alert")).toHaveTextContent("informe um e-mail valido");
    expect(campo).toHaveAccessibleDescription(/informe um e-mail valido/);
  });

  it("a dica tambem chega a quem nao a enxerga", () => {
    render(<Field label="CNPJ" hint="apenas digitos" />);
    expect(screen.getByLabelText("CNPJ")).toHaveAccessibleDescription("apenas digitos");
  });

  it("dica e erro convivem, e os dois sao anunciados", () => {
    render(<Field label="CNPJ" hint="apenas digitos" error="CNPJ invalido" />);
    expect(screen.getByLabelText("CNPJ")).toHaveAccessibleDescription(
      /apenas digitos.*CNPJ invalido/,
    );
  });

  it("obrigatorio e dito por texto, e nao so por asterisco", () => {
    // Um `*` sozinho e um simbolo que o leitor de tela pode simplesmente pular.
    render(<Field label="Nome" required />);
    expect(screen.getByLabelText(/Nome/)).toBeRequired();
    expect(screen.getByText("(obrigatorio)")).toBeInTheDocument();
  });

  it("dois campos na mesma tela nao compartilham identificador", () => {
    // `useId` por instancia. Identificador repetido faz o rotulo do segundo
    // campo apontar para o primeiro - e o clique no rotulo foca o campo errado.
    render(
      <>
        <Field label="Primeiro" />
        <Field label="Segundo" />
      </>,
    );
    const a = screen.getByLabelText("Primeiro");
    const b = screen.getByLabelText("Segundo");
    expect(a.id).not.toBe(b.id);
  });

  it("aceita digitacao e repassa o valor", async () => {
    const mudou = vi.fn();
    render(<Field label="Busca" onChange={mudou} />);
    await userEvent.type(screen.getByLabelText("Busca"), "abc");
    expect(mudou).toHaveBeenCalledTimes(3);
  });
});

describe("Badge", () => {
  it("carrega TEXTO, nunca apenas cor", () => {
    // Cor e o unico canal que parte das pessoas nao recebe, e num ERP o estado
    // costuma ser a informacao mais importante da linha.
    render(<Badge tone="danger">Vencido</Badge>);
    expect(screen.getByText("Vencido")).toBeInTheDocument();
  });

  it("usa o par de cor do token, e nao uma combinacao improvisada", () => {
    // Cada tom aplica fundo E primeiro plano do mesmo par semantico - sao esses
    // pares que o teste de contraste verifica.
    render(<Badge tone="warning">Atencao</Badge>);
    const etiqueta = screen.getByText("Atencao");
    expect(etiqueta).toHaveClass("bg-warning");
    expect(etiqueta).toHaveClass("text-warning-foreground");
  });
});
