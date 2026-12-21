import type { Metadata } from "next";
import { chamarApi } from "../../../../lib/acoes";
import { exigirSessao } from "../../../../lib/sessao-servidor";
import { SemAcesso } from "../../../../shell/sem-acesso";
import { definirDaPessoa, definirPadrao, definirPagamento } from "./acoes";
import { PainelDeDescontos } from "./painel";
import type { PoliticaDeDesconto } from "./tipos";

export const metadata: Metadata = { title: "Descontos · NEXORA" };

/**
 * Configuracoes de desconto: o limite padrao da loja e o de cada pessoa.
 *
 * O teto de cada produto fica na ficha do produto, ao lado do preco: e onde se
 * pensa na margem daquela peca.
 */
export default async function DescontosPage() {
  const [, politica] = await Promise.all([
    exigirSessao(),
    chamarApi<PoliticaDeDesconto>("/sales/discount-policy"),
  ]);

  if (!politica.ok) {
    return (
      <SemAcesso
        titulo="Descontos"
        mensagem={
          politica.error.code === "FORBIDDEN"
            ? "Configurar descontos é de quem responde pelo resultado da loja."
            : politica.error.message
        }
        traceId={politica.error.traceId}
      />
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <header className="flex flex-col gap-1">
        <h1 className="text-2xl">Descontos</h1>
        <p className="text-sm text-text-muted">
          Quanto cada pessoa pode dar de desconto, em percentual do valor da venda. Conta tudo que
          tira valor do preço sugerido: o campo de desconto, o desconto no total e o preço digitado
          abaixo do sugerido. O teto de cada produto se configura na ficha do produto, e vale para
          todos.
        </p>
      </header>
      <PainelDeDescontos
        politica={politica.data}
        definirPadrao={definirPadrao}
        definirDaPessoa={definirDaPessoa}
        definirPagamento={definirPagamento}
      />
    </div>
  );
}
