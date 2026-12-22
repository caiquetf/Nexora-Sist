import type { ReactNode } from "react";
import { empresaAtual } from "../../lib/empresa";
import { exigirSessao, navegacao } from "../../lib/sessao-servidor";
import { Conta } from "../../shell/conta";
import { Navegacao } from "../../shell/navegacao";
import { AlternadorDeTema } from "../../shell/tema";

/**
 * Shell da aplicacao.
 *
 * Tudo que exige sessao vive dentro deste grupo de rotas. O portao do middleware
 * ja resolveu a ausencia de cookie; aqui se descobre o que so a API sabe - sessao
 * encerrada em outro dispositivo, papel rebaixado, empresa desativada.
 *
 * As duas leituras acontecem em PARALELO: a identidade e o menu nao dependem uma
 * da outra, e encadea-las dobraria a espera antes da primeira pintura.
 */
export default async function AppLayout({ children }: { readonly children: ReactNode }) {
  const [sessao, itens, empresa] = await Promise.all([exigirSessao(), navegacao(), empresaAtual()]);

  return (
    <div className="flex min-h-dvh flex-col bg-background">
      {/* Uma barra so, no alto: menus a esquerda, quem esta usando a direita.
          Eram duas - a coluna de menu e um cabecalho -, e a tela comecava com
          metade dela ocupada antes de qualquer conteudo. */}
      <Navegacao
        itens={itens}
        direita={
          <>
            <AlternadorDeTema />
            <Conta email={sessao.email} role={sessao.role} companyName={empresa} />
          </>
        }
      />

      {/* `min-w-0`: sem isso, um filho largo - tabela - estica o flex e produz
          rolagem horizontal na pagina inteira, que e exatamente o que o
          criterio de 360px proibe. A largura maxima centraliza o conteudo num
          monitor grande, em vez de espalhar uma tabela de ponta a ponta. */}
      <main className="mx-auto w-full max-w-7xl min-w-0 flex-1 p-4 lg:p-6">{children}</main>
    </div>
  );
}
