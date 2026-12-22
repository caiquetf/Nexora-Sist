import Link from "next/link";
import { empresaAtual } from "../../lib/empresa";
import { exigirSessao, navegacao } from "../../lib/sessao-servidor";

/**
 * Inicio: o nome da loja e os atalhos do dia, e mais nada.
 *
 * A tela de abertura do sistema que a loja ja usa e o logotipo sozinho: tudo o
 * mais fica nos menus ate alguem pedir. Um painel cheio de numero e grafico e
 * justamente o "muita coisa aparecendo ao mesmo tempo" de que ela reclamou.
 * Ficam so os caminhos que se tomam todo dia - e so os que esta pessoa pode
 * abrir, pela mesma lista que monta o menu.
 */
const ATALHOS: readonly { href: string; exige: string; titulo: string; texto: string }[] = [
  { href: "/pdv", exige: "/pdv", titulo: "Caixa", texto: "Vender no balcão" },
  { href: "/vendas/nova", exige: "/vendas", titulo: "Nova venda", texto: "Pedido ou orçamento" },
  { href: "/produtos", exige: "/produtos", titulo: "Produtos", texto: "Consultar e cadastrar" },
  { href: "/parceiros", exige: "/parceiros", titulo: "Clientes", texto: "E fornecedores" },
  { href: "/estoque", exige: "/estoque", titulo: "Estoque", texto: "Quanto tem de cada peça" },
  {
    href: "/vendas/encomendas",
    exige: "/vendas/encomendas",
    titulo: "Encomendas",
    texto: "Peças pedidas pelo cliente",
  },
  {
    href: "/financeiro/titulos",
    exige: "/financeiro/titulos",
    titulo: "Contas",
    texto: "A pagar e a receber",
  },
];

export default async function Inicio() {
  const [, itens, empresa] = await Promise.all([exigirSessao(), navegacao(), empresaAtual()]);
  const disponiveis = new Set(itens.map((i) => i.href));
  const atalhos = ATALHOS.filter((a) => disponiveis.has(a.exige));

  return (
    <div className="mx-auto flex max-w-4xl flex-col items-center gap-8 py-6 lg:py-12">
      <div className="text-center">
        <h1 className="text-3xl font-bold tracking-tight lg:text-4xl">{empresa || "NEXORA"}</h1>
        <p className="mt-1 text-text-muted">O que vamos fazer agora?</p>
      </div>

      {atalhos.length === 0 ? (
        <p className="text-sm text-text-muted">
          Nenhum módulo ativo ainda. Os atalhos aparecem aqui conforme os módulos forem ligados.
        </p>
      ) : (
        <ul className="grid w-full gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {atalhos.map((a, i) => (
            <li key={a.href}>
              <Link
                href={a.href}
                className={
                  i === 0
                    ? "flex min-h-28 flex-col justify-center rounded-xl bg-primary p-5 text-primary-foreground hover:bg-primary-hover"
                    : "flex min-h-28 flex-col justify-center rounded-xl border border-border bg-surface p-5 hover:border-primary"
                }
              >
                <span className="text-xl font-semibold">{a.titulo}</span>
                <span className={i === 0 ? "text-sm opacity-90" : "text-sm text-text-muted"}>
                  {a.texto}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
