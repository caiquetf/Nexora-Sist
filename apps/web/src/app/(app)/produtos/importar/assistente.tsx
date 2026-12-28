"use client";

import Link from "next/link";
import { useActionState, useState } from "react";
import { CAMPOS_IMPORTAVEIS } from "@nexora/module-registry/contracts";
import { Aviso, Badge, Button, Tabela, type Coluna } from "../../../../ui";
import { ESTADO_INICIAL } from "../../../../lib/formulario";
import { importar, lerArquivo, type EstadoDaImportacao, type EstadoDaPrevia } from "./acoes";

/** Como cada campo se chama na tela. */
const ROTULO: Record<string, string> = {
  sku: "Código (obrigatório)",
  name: "Nome (obrigatório)",
  barcode: "Código de barras",
  description: "Descrição",
  categoryPath: "Categoria",
  unitCode: "Unidade",
  costPrice: "Preço de custo",
  salePrice: "Preço de venda",
  ncm: "NCM",
  cest: "CEST",
  taxOrigin: "Origem",
  labelName: "Nome na etiqueta",
  labelModel: "Tipo de etiqueta",
  size: "Tamanho",
};

/**
 * Assistente de importacao.
 *
 * Tres passos, nesta ordem, e a ordem e o ponto: escolher o arquivo, conferir o
 * mapeamento, ENSAIAR, e so entao gravar. O ensaio nao e opcional na pratica -
 * e o unico jeito de ler o relatorio de erro antes de sujar a base, e um
 * importador que grava direto obriga a descobrir o problema com os dados ja
 * dentro.
 *
 * O arquivo e lido no NAVEGADOR e mandado como texto. Nao ha upload nem arquivo
 * temporario no servidor: nada sobra no disco se a requisicao cair no meio.
 */
export function AssistenteDeImportacao() {
  const [previa, lerAcao, lendo] = useActionState<EstadoDaPrevia, FormData>(
    lerArquivo,
    ESTADO_INICIAL,
  );
  const [resultado, importarAcao, importando] = useActionState<EstadoDaImportacao, FormData>(
    importar,
    ESTADO_INICIAL,
  );
  const [conteudo, definirConteudo] = useState("");
  const [nomeDoArquivo, definirNome] = useState("");

  async function aoEscolher(evento: React.ChangeEvent<HTMLInputElement>): Promise<void> {
    const arquivo = evento.target.files?.[0];
    if (!arquivo) return;
    definirNome(arquivo.name);
    definirConteudo(await arquivo.text());
  }

  const colunas = previa.previa?.colunas ?? [];

  return (
    <div className="flex flex-col gap-6">
      <section className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-4">
        <h2 className="text-lg">1. O arquivo</h2>
        <p className="text-sm text-text-muted">
          CSV exportado do sistema antigo. Ponto e vírgula, vírgula ou tabulação — o separador é
          descoberto sozinho.
        </p>

        <form action={lerAcao} className="flex flex-wrap items-end gap-3">
          {/* Largura total no celular, e nao a intrinseca.
              O campo de arquivo desenha "Escolher arquivo / Nenhum arquivo
              escolhido" com a largura que o NAVEGADOR quiser, e essa largura
              nao encolhe: em 360px ele ia a 408px e a tela inteira passava a
              rolar de lado - o criterio que a fase promete nao fazer. */}
          <label className="flex w-full min-w-0 flex-col gap-1 text-sm sm:w-auto">
            <span className="text-text-muted">Arquivo CSV</span>
            <input
              type="file"
              accept=".csv,text/csv,text/plain"
              onChange={(e) => void aoEscolher(e)}
              className="min-h-11 w-full min-w-0 rounded-md border border-border-control bg-surface px-3 py-2"
            />
          </label>
          {/* O conteudo viaja num campo oculto: a Server Action recebe texto, e
              nao um `File` - nenhum arquivo temporario existe no servidor.
              O campo e CONTROLADO pelo estado. Escrever nele por `ref`, que era
              o que estava aqui, nao funciona: o React reescreve o valor do
              campo nao controlado na re-renderizacao que a propria escolha do
              arquivo provoca, e o formulario ia para o servidor com o conteudo
              VAZIO - a tela respondia "Escolha um arquivo CSV." logo depois de
              a pessoa ter escolhido um. So aparece no navegador de verdade:
              tanto o teste da acao quanto o da API mandam o texto direto. */}
          <input type="hidden" name="content" value={conteudo} readOnly />
          <Button type="submit" busy={lendo} disabled={conteudo.length === 0}>
            Ler arquivo
          </Button>
          {nomeDoArquivo ? <Badge tone="neutral">{nomeDoArquivo}</Badge> : null}
        </form>

        <Aviso estado={previa.ok === false ? previa : ESTADO_INICIAL} />
      </section>

      {previa.previa ? (
        <form action={importarAcao} className="flex flex-col gap-6">
          <input type="hidden" name="content" value={previa.conteudo ?? ""} />

          <section className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-4">
            <h2 className="text-lg">2. As colunas</h2>
            <p className="text-sm text-text-muted">
              {previa.previa.linhas} linha(s), separador{" "}
              <span className="font-mono">
                {previa.previa.separador === "\t" ? "tabulação" : previa.previa.separador}
              </span>
              . O palpite abaixo veio dos nomes das colunas; corrija o que estiver errado.
            </p>

            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {CAMPOS_IMPORTAVEIS.map((campo) => (
                <label key={campo} className="flex flex-col gap-1 text-sm">
                  <span className="text-text-muted">{ROTULO[campo] ?? campo}</span>
                  <select
                    name={`map.${campo}`}
                    defaultValue={previa.previa?.sugestao[campo] ?? ""}
                    className="min-h-11 rounded-md border border-border-control bg-surface px-3"
                  >
                    <option value="">— não importar —</option>
                    {colunas.map((coluna) => (
                      <option key={coluna} value={coluna}>
                        {coluna}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
            </div>

            {previa.previa.amostra.length > 0 ? (
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-xs">
                  <caption className="sr-only">Primeiras linhas do arquivo</caption>
                  <thead>
                    <tr className="border-b border-border text-left">
                      {colunas.map((c) => (
                        <th key={c} scope="col" className="px-2 py-1 font-semibold text-text-muted">
                          {c}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {previa.previa.amostra.map((linha, i) => (
                      <tr key={i} className="border-b border-border last:border-0">
                        {linha.map((campo, j) => (
                          <td key={j} className="px-2 py-1">
                            {campo}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : null}
          </section>

          <section className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-4">
            <h2 className="text-lg">3. Ensaiar e gravar</h2>
            <p className="text-sm text-text-muted">
              O ensaio percorre o arquivo inteiro e <strong>não grava nada</strong>. Rodar o mesmo
              arquivo duas vezes não duplica: linha com código que já existe atualiza.
            </p>

            <div className="flex flex-wrap gap-3">
              <Button type="submit" name="acao" value="ensaiar" busy={importando}>
                Ensaiar
              </Button>
              <Button
                type="submit"
                name="acao"
                value="gravar"
                variant="secondary"
                busy={importando}
              >
                Gravar de verdade
              </Button>
            </div>

            <Aviso estado={resultado} />

            {resultado.resultado ? <Relatorio resultado={resultado.resultado} /> : null}
          </section>
        </form>
      ) : null}
    </div>
  );
}

export function Relatorio({
  resultado,
}: {
  readonly resultado: NonNullable<EstadoDaImportacao["resultado"]>;
}) {
  const colunas: readonly Coluna<{ linha: number; coluna: string | null; mensagem: string }>[] = [
    { key: "linha", header: "Linha", numerico: true, celula: (e) => e.linha },
    { key: "coluna", header: "Campo", celula: (e) => e.coluna ?? "—" },
    { key: "mensagem", header: "Problema", celula: (e) => e.mensagem },
  ];

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap gap-2">
        <Badge tone="neutral">{resultado.linhas} linha(s)</Badge>
        <Badge tone="success">{resultado.criados} a criar</Badge>
        <Badge tone="info">{resultado.atualizados} a atualizar</Badge>
        <Badge tone={resultado.recusados > 0 ? "warning" : "neutral"}>
          {resultado.recusados} recusada(s)
        </Badge>
      </div>

      {resultado.categoriasCriadas && resultado.categoriasCriadas.length > 0 ? (
        <p className="text-sm">
          {resultado.ensaio ? "Categorias que serão criadas" : "Categorias criadas"} (
          {resultado.categoriasCriadas.length}): {resultado.categoriasCriadas.join(", ")}
        </p>
      ) : null}

      {resultado.erros.length > 0 ? (
        <>
          <Tabela
            titulo="Linhas recusadas"
            colunas={colunas}
            linhas={resultado.erros}
            chave={(e) => `${e.linha}-${e.coluna ?? ""}`}
            vazio="Nenhuma linha recusada."
          />
          {/* O relatorio e cortado no servidor: um arquivo todo errado
              produziria 200 mil erros, e nenhuma tela - nem pessoa - le isso. */}
          {resultado.recusados > resultado.erros.length ? (
            <p className="text-sm text-text-muted">
              Mostrando as primeiras {resultado.erros.length} de {resultado.recusados}. Corrija
              estas e rode o arquivo de novo — as linhas boas já importadas não duplicam.
            </p>
          ) : null}
        </>
      ) : null}

      {!resultado.ensaio ? (
        <Link href="/produtos" className="text-primary underline">
          Ver os produtos
        </Link>
      ) : null}
    </div>
  );
}
