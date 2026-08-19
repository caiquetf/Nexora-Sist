import Link from "next/link";
import type { Metadata } from "next";
import type { UserPage, UserSeats } from "@nexora/contracts";
import { chamarApi } from "../../../lib/acoes";
import { exigirSessao, pode } from "../../../lib/sessao-servidor";
import { Badge } from "../../../ui";
import { SemAcesso } from "../../../shell/sem-acesso";
import { ListaDeUsuarios } from "./lista";

export const metadata: Metadata = { title: "Usuarios · NEXORA" };

/**
 * Usuarios da empresa.
 *
 * A consulta acontece no servidor, com o token que sai do cookie `httpOnly`:
 * nenhuma credencial chega ao JavaScript da pagina, e a lista ja vai renderizada
 * no primeiro byte - o que importa numa rede de loja, onde a conexao costuma ser
 * pior do que a do escritorio.
 */
export default async function UsuariosPage({
  searchParams,
}: {
  readonly searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const busca = primeiro(params.search) ?? "";
  const incluirInativos = primeiro(params.includeInactive) === "1";
  const page = Math.max(1, Number.parseInt(primeiro(params.page) ?? "1", 10) || 1);

  const consulta = new URLSearchParams({ page: String(page) });
  if (busca) consulta.set("search", busca);
  if (incluirInativos) consulta.set("includeInactive", "true");

  // Em paralelo: as tres leituras sao independentes, e serializa-las dobraria a
  // espera a toa. A sessao sai do cache de renderizacao que o layout ja
  // preencheu, entao nao custa uma segunda chamada.
  const [sessao, lista, assentos] = await Promise.all([
    exigirSessao(),
    chamarApi<UserPage>(`/users?${consulta.toString()}`),
    chamarApi<UserSeats>("/users/seats"),
  ]);

  if (!lista.ok) {
    return (
      <SemAcesso
        titulo="Usuarios"
        mensagem={
          lista.error.code === "PERMISSION_DENIED"
            ? "Voce nao tem permissao para ver os usuarios desta empresa."
            : lista.error.message
        }
        traceId={lista.error.traceId}
      />
    );
  }

  // Sem permissao de gestao a tela continua util: ver quem tem acesso e uma
  // pergunta legitima de quem nao pode alterar ninguem. A rota de gravacao tem o
  // proprio guard - isto so decide o que aparece.
  const podeGerenciar = pode(sessao, "core.user.manage");

  return (
    <div className="flex flex-col gap-4">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-2xl">Usuarios</h1>
          {assentos.ok ? <Assentos assentos={assentos.data} /> : null}
        </div>
        {podeGerenciar ? (
          <Link
            href="/usuarios/novo"
            className="inline-flex min-h-11 items-center rounded-md bg-primary px-4 font-semibold text-primary-foreground hover:bg-primary-hover"
          >
            Novo usuario
          </Link>
        ) : null}
      </header>

      <ListaDeUsuarios
        usuarios={lista.data.items}
        total={lista.data.total}
        page={lista.data.page}
        pageSize={lista.data.pageSize}
        busca={busca}
        incluirInativos={incluirInativos}
        podeGerenciar={podeGerenciar}
      />
    </div>
  );
}

/**
 * Assentos ocupados e o teto da licenca.
 *
 * Aparece ANTES de alguem preencher um cadastro inteiro e receber a recusa no
 * fim - descobrir o teto no ultimo campo e a pior hora possivel.
 */
function Assentos({ assentos }: { readonly assentos: UserSeats }) {
  if (assentos.limit === null) {
    return <Badge tone="neutral">{assentos.used} ativos · sem limite</Badge>;
  }
  const cheio = assentos.used >= assentos.limit;
  return (
    <Badge tone={cheio ? "warning" : "neutral"}>
      <span className="nx-numeric">
        {assentos.used}/{assentos.limit}
      </span>
      <span className="ml-1">{cheio ? "assentos — teto atingido" : "assentos da licenca"}</span>
    </Badge>
  );
}

function primeiro(valor: string | string[] | undefined): string | undefined {
  return Array.isArray(valor) ? valor[0] : valor;
}
