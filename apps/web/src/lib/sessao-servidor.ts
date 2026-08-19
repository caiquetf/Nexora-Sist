import { redirect } from "next/navigation";
import { apiFetch } from "./api";
import { lerAcesso } from "./session";

/**
 * Dados da sessao, lidos no SERVIDOR a cada renderizacao.
 *
 * Nao ha cache aqui de proposito. O papel, as filiais alcancaveis e os modulos
 * contratados vem da API, que os le do banco a cada requisicao - guardar isso do
 * lado do Next reintroduziria exatamente o problema que a API evita: uma
 * permissao revogada continuando a valer ate algo expirar.
 */

export interface Sessao {
  readonly userId: string;
  readonly email: string;
  readonly companyId: string;
  readonly branchId: string | null;
  readonly role: string;
  readonly branches: readonly { id: string; code: string; name: string }[];
}

export interface ItemDeMenu {
  readonly group: string;
  readonly key: string;
  readonly href: string;
  readonly label: string;
  readonly order: number;
}

/**
 * Quem esta autenticado. Redireciona quando nao ha ninguem.
 *
 * O portao do middleware ja barrou quem nao tem cookie; aqui se descobre o caso
 * que so a API sabe - sessao encerrada por logout em outro dispositivo, senha
 * trocada, usuario desativado, empresa desativada. Todos giram o nonce ou somem
 * do vinculo, e a API responde 401 na hora.
 */
export async function exigirSessao(): Promise<Sessao> {
  const token = await lerAcesso();
  if (!token) redirect("/entrar");

  const resultado = await apiFetch<Sessao>("/auth/me", { token });
  if (!resultado.ok) {
    // 401 aqui significa sessao encerrada do lado do servidor. Mandar para a
    // renovacao seria um laco: o refresh tambem sera recusado.
    redirect("/entrar");
  }
  return resultado.data;
}

/**
 * O menu desta pessoa: modulo CONTRATADO, ATIVO na empresa e permitido ao papel.
 *
 * Vem da API, e nao de uma lista no frontend, porque a resposta depende das tres
 * coisas ao mesmo tempo e duas delas mudam sem restart. O menu nao protege nada -
 * cada rota tem o proprio guard - mas nao pode discordar do backend.
 */
export async function navegacao(): Promise<readonly ItemDeMenu[]> {
  const token = await lerAcesso();
  if (!token) return [];

  const resultado = await apiFetch<{ nav?: ItemDeMenu[] }>("/modules/navigation", { token });
  if (!resultado.ok) return [];
  return [...(resultado.data.nav ?? [])].sort((a, b) => a.order - b.order);
}
