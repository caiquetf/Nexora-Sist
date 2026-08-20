import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { exigirSessao, pode } from "../../../../lib/sessao-servidor";
import { AssistenteDeImportacao } from "./assistente";

export const metadata: Metadata = { title: "Importar produtos · NEXORA" };

/**
 * Importacao de produtos por arquivo.
 *
 * Existe porque migrar do ERP legado e o obstaculo COMERCIAL da venda: quem ja
 * tem quinze mil produtos num sistema antigo nao troca se precisar redigitar
 * tudo.
 */
export default async function ImportarPage() {
  const sessao = await exigirSessao();
  // Permissao propria, com piso em gerencia: uma importacao toca milhares de
  // linhas de uma vez, e desfazer nao e clicar - e um caso de restaurar backup.
  if (!pode(sessao, "registry.import.run")) notFound();

  return (
    <div className="flex flex-col gap-4">
      <header className="flex flex-col gap-1">
        <h1 className="text-2xl">Importar produtos</h1>
        <p className="text-sm text-text-muted">
          Traga o catálogo do sistema antigo. O arquivo é lido aqui no navegador e nada fica gravado
          no servidor até você mandar.
        </p>
      </header>
      <AssistenteDeImportacao />
    </div>
  );
}
