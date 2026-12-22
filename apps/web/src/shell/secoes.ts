import type { ItemDeMenu } from "../lib/sessao-servidor";

/**
 * Onde cada tela mora na barra de menus.
 *
 * O manifesto de cada modulo diz o grupo TECNICO da tela ("PDV", "Compras",
 * "Fiscal"). A loja nao pensa assim: ela pensa em vender, cadastrar, cuidar do
 * estoque, ver o dinheiro e, de vez em quando, mexer na configuracao. Esta
 * tabela traduz um no outro - e so desenho: o que aparece continua sendo
 * decidido pelo servidor, por licenca, ativacao e permissao.
 *
 * Tela que nao esta aqui (modulo novo) nao some: entra numa secao com o nome do
 * grupo do proprio manifesto, no fim da barra. Esquecer de atualizar esta
 * tabela deixa a tela no lugar errado, nunca escondida.
 */
export const CAIXA = "/pdv";

export interface Secao {
  readonly id: string;
  readonly titulo: string;
  readonly itens: readonly ItemDeMenu[];
}

const SECOES: readonly { id: string; titulo: string; hrefs: readonly string[] }[] = [
  {
    id: "vendas",
    titulo: "Vendas",
    hrefs: ["/vendas", "/vendas/encomendas", "/vendas/fidelidade", "/loja", "/fiscal"],
  },
  {
    id: "cadastros",
    titulo: "Cadastros",
    hrefs: ["/produtos", "/parceiros", "/categorias", "/atributos", "/tabelas-de-preco"],
  },
  {
    id: "estoque",
    titulo: "Estoque",
    hrefs: [
      "/estoque",
      "/estoque/quebras",
      "/compras",
      "/compras/recebimentos",
      "/estoque/depositos",
    ],
  },
  {
    id: "financeiro",
    titulo: "Financeiro",
    hrefs: [
      "/financeiro/titulos",
      "/pdv/caixas",
      "/financeiro/caixa",
      "/financeiro/balancete",
      "/financeiro/contas",
    ],
  },
  {
    id: "configuracoes",
    titulo: "Configurações",
    hrefs: [
      "/empresa",
      "/usuarios",
      "/permissoes",
      "/configuracoes/descontos",
      "/modulos",
      "/pdv/terminais",
      "/loja/canais",
      "/licenca",
      "/auditoria",
    ],
  },
  {
    id: "central",
    titulo: "Central",
    hrefs: ["/central", "/central/clientes", "/central/cobrancas", "/central/planos"],
  },
];

export function organizar(itens: readonly ItemDeMenu[]): {
  readonly caixa: ItemDeMenu | null;
  readonly secoes: readonly Secao[];
} {
  const porHref = new Map(itens.map((i) => [i.href, i]));
  const usados = new Set<string>();
  const caixa = porHref.get(CAIXA) ?? null;
  if (caixa) usados.add(CAIXA);

  const secoes: Secao[] = [];
  for (const s of SECOES) {
    const doGrupo = s.hrefs.flatMap((h) => {
      const item = porHref.get(h);
      if (!item) return [];
      usados.add(h);
      return [item];
    });
    if (doGrupo.length > 0) secoes.push({ id: s.id, titulo: s.titulo, itens: doGrupo });
  }

  // O que sobrou: tela que esta tabela ainda nao conhece.
  const resto = new Map<string, ItemDeMenu[]>();
  for (const item of itens) {
    if (usados.has(item.href)) continue;
    resto.set(item.group, [...(resto.get(item.group) ?? []), item]);
  }
  for (const [grupo, doGrupo] of resto) {
    // Grupo com o mesmo nome de uma secao que ja existe entra nela, no fim:
    // dois menus "Cadastros" lado a lado obrigariam a abrir os dois para achar
    // uma tela.
    const mesma = secoes.findIndex((s) => s.titulo.toLowerCase() === grupo.toLowerCase());
    if (mesma >= 0) {
      const alvo = secoes[mesma]!;
      secoes[mesma] = { ...alvo, itens: [...alvo.itens, ...doGrupo] };
      continue;
    }
    secoes.push({
      id: `outro-${grupo.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
      titulo: grupo,
      itens: doGrupo,
    });
  }
  return { caixa, secoes };
}
