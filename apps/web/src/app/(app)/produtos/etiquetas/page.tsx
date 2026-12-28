import type { Metadata } from "next";
import { chamarApi } from "../../../../lib/acoes";
import { exigirSessao, pode } from "../../../../lib/sessao-servidor";
import { SemAcesso } from "../../../../shell/sem-acesso";
import { FilaDeEtiquetas } from "./fila";
import type { ItemDaFila } from "./tipos";

export const metadata: Metadata = { title: "Etiquetas · NEXORA" };

/**
 * Cadastros > Etiquetas: a fila do que falta imprimir.
 *
 * Tela propria, como a de impressao do sistema anterior: quem cadastra ou da
 * entrada numa nota manda para a fila, e quem imprime junta tudo numa folha
 * so, em vez de gastar uma folha de sessenta para cada produto.
 */
export default async function EtiquetasPage() {
  const [sessao, fila] = await Promise.all([
    exigirSessao(),
    chamarApi<ItemDaFila[]>("/registry/label-queue"),
  ]);
  if (!pode(sessao, "registry.product.manage")) {
    return (
      <SemAcesso
        titulo="Etiquetas"
        mensagem="Imprimir etiquetas pede a permissão de editar produtos: a etiqueta é o preço na prateleira."
      />
    );
  }
  return (
    <div className="flex flex-col gap-4">
      <header>
        <h1 className="text-2xl">Etiquetas</h1>
        <p className="text-sm text-text-muted">
          Monte a fila com os produtos e as quantidades, escolha a posição da folha onde começar e
          imprima tudo de uma vez. A fila fica guardada até alguém limpá-la.
        </p>
      </header>
      {fila.ok ? (
        <FilaDeEtiquetas inicial={fila.data} />
      ) : (
        <p role="alert" className="text-danger">
          Não foi possível ler a fila: {fila.error.message}
        </p>
      )}
    </div>
  );
}
