import Link from "next/link";
import type { Metadata } from "next";
import { chamarApi } from "../../../lib/acoes";
import { exigirSessao, pode } from "../../../lib/sessao-servidor";
import { SemAcesso } from "../../../shell/sem-acesso";
import { ListaDeParceiros } from "./lista";
import type { PaginaDeParceiros } from "./tipos";

export const metadata: Metadata = { title: "Clientes e fornecedores · NEXORA" };

/**
 * Clientes e fornecedores.
 *
 * A consulta acontece no servidor, com o token que sai do cookie `httpOnly`:
 * nenhuma credencial chega ao JavaScript da pagina, e a lista ja vai
 * renderizada no primeiro byte - o que importa numa rede de loja.
 */
export default async function ParceirosPage({
  searchParams,
}: {
  readonly searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const busca = primeiro(params.search) ?? "";
  const papel = primeiro(params.role) ?? "";
  const incluirInativos = primeiro(params.includeInactive) === "1";
  const page = Math.max(1, Number.parseInt(primeiro(params.page) ?? "1", 10) || 1);

  const consulta = new URLSearchParams({ page: String(page) });
  if (busca) consulta.set("q", busca);
  if (papel) consulta.set("role", papel);
  if (incluirInativos) consulta.set("includeInactive", "true");

  const [sessao, lista] = await Promise.all([
    exigirSessao(),
    chamarApi<PaginaDeParceiros>(`/registry/partners?${consulta.toString()}`),
  ]);

  if (!lista.ok) {
    return (
      <SemAcesso
        titulo="Clientes e fornecedores"
        mensagem={mensagemDeRecusa(lista.error.code, lista.error.message)}
        traceId={lista.error.traceId}
      />
    );
  }

  const podeGerenciar = pode(sessao, "registry.partner.manage");

  return (
    <div className="flex flex-col gap-4">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl">Clientes e fornecedores</h1>
        {podeGerenciar ? (
          <Link
            href="/parceiros/novo"
            className="inline-flex min-h-11 items-center rounded-md bg-primary px-4 font-semibold text-primary-foreground hover:bg-primary-hover"
          >
            Novo cadastro
          </Link>
        ) : null}
      </header>

      <ListaDeParceiros
        parceiros={lista.data.items}
        total={lista.data.total}
        page={lista.data.page}
        pageSize={lista.data.pageSize}
        busca={busca}
        papel={papel}
        incluirInativos={incluirInativos}
        podeGerenciar={podeGerenciar}
      />
    </div>
  );
}

/**
 * Modulo desligado e permissao negada sao conversas diferentes.
 *
 * Uma pede falar com quem administra a instalacao; a outra pede falar com quem
 * administra as permissoes da empresa. Mostrar a mesma frase para as duas manda
 * a pessoa procurar quem nao pode ajudar.
 */
function mensagemDeRecusa(code: string, mensagem: string): string {
  if (code === "MODULE_NOT_ACTIVE") {
    return "O módulo Cadastros não está ativo nesta empresa. Quem administra a instalação pode ligá-lo na tela de Módulos.";
  }
  if (code === "MODULE_NOT_LICENSED") {
    return "O módulo Cadastros não está contratado nesta licença.";
  }
  if (code === "PERMISSION_DENIED") {
    return "Você não tem permissão para ver os clientes e fornecedores desta empresa.";
  }
  return mensagem;
}

function primeiro(valor: string | string[] | undefined): string | undefined {
  return Array.isArray(valor) ? valor[0] : valor;
}
