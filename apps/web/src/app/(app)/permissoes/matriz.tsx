"use client";

import { useActionState } from "react";
import type { PermissionEntry, PermissionMatrix, RoleValue } from "@nexora/contracts";
import { Aviso, Badge, Button } from "../../../ui";
import { ROTULO_DE_PAPEL } from "../../../lib/rotulos";
import { ESTADO_INICIAL, type EstadoDeFormulario } from "../../../lib/formulario";

/**
 * Matriz de permissoes: quais PAPEIS tem cada permissao, nesta empresa.
 *
 * O catalogo e fechado - o cliente nao inventa permissao, decide quem tem as
 * que existem. Quatro decisoes moldam esta tela:
 *
 * 1. **Uma arvore so, reordenada por CSS.** As outras listagens deste sistema
 *    desenham a tabela e os cartoes do celular como dois blocos, escondendo um
 *    deles - inofensivo em leitura, defeito em formulario: os dois enviariam, e
 *    desmarcar no celular deixaria a copia da tabela marcada. Aqui a mesma
 *    tabela vira blocos abaixo de `md`.
 * 2. **Permissao fixa aparece, e nao se edita.** Sao as que guardam a propria
 *    matriz e o ciclo de vida da empresa: torna-las concediveis deixaria um
 *    owner revogar de si mesmo a capacidade de corrigir qualquer concessao,
 *    inclusive essa. Esconde-las faria a lista parecer incompleta.
 * 3. **Papel abaixo do piso aparece desabilitado, com o motivo.** A API recusa
 *    essa concessao em vez de eleva-la em silencio; sumir com a caixa levaria a
 *    pessoa a procurar a coluna que "faltou".
 * 4. **O que difere do padrao fica marcado.** Numa matriz de dezenas de linhas,
 *    e a unica forma de responder "o que mudaram aqui?" sem comparar linha a
 *    linha com outra instalacao.
 */
export function MatrizDePermissoes({
  matriz,
  acao,
  somenteLeitura,
}: {
  readonly matriz: PermissionMatrix;
  readonly acao: (anterior: EstadoDeFormulario, dados: FormData) => Promise<EstadoDeFormulario>;
  readonly somenteLeitura: boolean;
}) {
  const [estado, enviar, enviando] = useActionState(acao, ESTADO_INICIAL);

  return (
    <form action={enviar} className="flex flex-col gap-4">
      <Aviso estado={estado} />

      <div className="rounded-lg border border-border bg-surface">
        <table className="w-full border-collapse text-sm max-md:block">
          <caption className="sr-only">
            Permissoes por papel nesta empresa. Marque quais papeis tem cada permissao.
          </caption>
          {/* Os cabecalhos de coluna somem no celular, onde cada caixa carrega o
              proprio rotulo visivel. */}
          <thead className="max-md:hidden">
            <tr className="border-b border-border text-left">
              <th scope="col" className="px-3 py-2 font-semibold text-text-muted">
                Permissao
              </th>
              {matriz.roles.map((papel) => (
                <th
                  key={papel}
                  scope="col"
                  className="px-3 py-2 text-center font-semibold text-text-muted"
                >
                  {ROTULO_DE_PAPEL[papel]}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="max-md:block">
            {matriz.entries.map((entrada) => (
              <tr
                key={entrada.key}
                className="border-b border-border last:border-0 max-md:block max-md:p-3"
              >
                <th
                  scope="row"
                  className="px-3 py-2 text-left font-normal max-md:block max-md:px-0"
                >
                  <Rotulo entrada={entrada} />
                  {/* A chave viaja mesmo sem nenhum papel marcado: a rota
                      substitui a matriz inteira, e sem isto "ninguem tem esta
                      permissao" seria indistinguivel de "esta chave nao estava
                      na tela". Permissao fixa nao viaja - a API a recusa. */}
                  {entrada.grantable && !somenteLeitura ? (
                    <>
                      <input type="hidden" name="chave" value={entrada.key} />
                      {entrada.defaultRoles.map((papel) => (
                        <input
                          key={papel}
                          type="hidden"
                          name={`padrao:${entrada.key}`}
                          value={papel}
                        />
                      ))}
                    </>
                  ) : null}
                </th>
                {matriz.roles.map((papel) => (
                  <td
                    key={papel}
                    className="px-3 py-2 text-center max-md:inline-block max-md:px-0 max-md:pr-4"
                  >
                    <Caixa entrada={entrada} papel={papel} somenteLeitura={somenteLeitura} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {somenteLeitura ? null : (
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" busy={enviando}>
            Salvar matriz
          </Button>
          <p className="text-sm text-text-muted">
            O que ficar igual ao padrao volta a acompanhar o padrao do sistema.
          </p>
        </div>
      )}
    </form>
  );
}

function Rotulo({ entrada }: { readonly entrada: PermissionEntry }) {
  return (
    <span className="flex flex-wrap items-center gap-2">
      <span>{entrada.label}</span>
      <code className="font-mono text-xs text-text-muted">{entrada.key}</code>
      {entrada.customized ? <Badge tone="info">Alterada</Badge> : null}
      {entrada.grantable ? null : <Badge tone="neutral">Fixa</Badge>}
    </span>
  );
}

/**
 * Uma caixa da matriz.
 *
 * O rotulo e texto real dentro do `label`: visivel no celular, onde nao ha
 * cabecalho de coluna, e apenas audivel no computador, onde ha. Caixa sem
 * rotulo e anunciada como "caixa de selecao, nao marcada" e mais nada - quem
 * usa leitor de tela nao descobre qual papel esta marcando.
 */
function Caixa({
  entrada,
  papel,
  somenteLeitura,
}: {
  readonly entrada: PermissionEntry;
  readonly papel: RoleValue;
  readonly somenteLeitura: boolean;
}) {
  const abaixoDoPiso = NIVEIS[papel] < NIVEIS[entrada.floorRole];
  const motivo = !entrada.grantable
    ? "permissao fixa: nenhuma concessao a altera"
    : abaixoDoPiso
      ? `abaixo do piso: exige ${ROTULO_DE_PAPEL[entrada.floorRole]} ou acima`
      : undefined;

  return (
    <label className="inline-flex min-h-11 items-center gap-2 md:min-h-0">
      <input
        type="checkbox"
        name={`papeis:${entrada.key}`}
        value={papel}
        defaultChecked={entrada.roles.includes(papel)}
        disabled={somenteLeitura || motivo !== undefined}
        className="size-4 rounded-sm border border-border-control accent-primary disabled:opacity-40"
      />
      <span className="text-sm md:sr-only">
        {ROTULO_DE_PAPEL[papel]}
        {motivo ? <span className="sr-only"> — {motivo}</span> : null}
      </span>
    </label>
  );
}

/**
 * Ordem dos papeis, repetida aqui.
 *
 * A da API e a que vale - ela decide o acesso. Esta so desabilita a caixa que a
 * API recusaria, para a recusa nao chegar depois de a pessoa ter montado a
 * matriz inteira.
 */
const NIVEIS: Readonly<Record<RoleValue, number>> = Object.freeze({
  viewer: 1,
  operator: 2,
  manager: 3,
  admin: 4,
  owner: 5,
});
