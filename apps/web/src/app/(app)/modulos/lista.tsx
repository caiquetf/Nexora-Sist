"use client";

import { useActionState } from "react";
import {
  Aviso,
  Badge,
  Button,
  Tabela,
  useUltimaResposta,
  type BadgeTone,
  type Coluna,
} from "../../../ui";
import { ESTADO_INICIAL, type EstadoDeFormulario } from "../../../lib/formulario";

export interface EstadoDeModulo {
  readonly moduleId: string;
  readonly name: string;
  readonly version: string;
  /**
   * `available` e `inactive` NAO sao a mesma coisa, e a diferenca importa:
   * disponivel e o modulo que chegou numa atualizacao e nunca foi ligado por
   * ninguem; inativo e o que o cliente desligou. Mostrar os dois como "inativo"
   * faria parecer que alguem desligou algo que nunca esteve ligado.
   */
  readonly state: "available" | "active" | "inactive";
  readonly licensable: boolean;
  /** Contratado nesta licenca. Vem da API porque a tela nao ve a licenca. */
  readonly licensed: boolean;
  readonly dependsOn: readonly string[];
  readonly activatedAt: string | null;
}

const ROTULO: Record<string, string> = {
  active: "Ativo",
  inactive: "Desligado",
  available: "Disponível",
};

const TOM: Record<string, BadgeTone> = {
  active: "success",
  inactive: "neutral",
  available: "info",
};

/**
 * Os modulos desta instalacao, na visao desta empresa.
 *
 * A tela existe porque sem ela o sistema de modulos nao e um recurso do
 * produto: o modulo estaria no artefato, licenciado, e ainda assim inalcancavel
 * - a ativacao so aconteceria por chamada direta a API, o que e uma tarefa de
 * consultoria, e nao uma funcionalidade (ARCHITECTURE.md 1, principio 4).
 */
export function ListaDeModulos({
  modulos,
  podeGerenciar,
  ativar,
  desativar,
}: {
  readonly modulos: readonly EstadoDeModulo[];
  readonly podeGerenciar: boolean;
  readonly ativar: (anterior: EstadoDeFormulario, dados: FormData) => Promise<EstadoDeFormulario>;
  readonly desativar: (
    anterior: EstadoDeFormulario,
    dados: FormData,
  ) => Promise<EstadoDeFormulario>;
}) {
  const [estadoAtivar, acaoAtivar, ativando] = useActionState(ativar, ESTADO_INICIAL);
  const [estadoDesativar, acaoDesativar, desativando] = useActionState(desativar, ESTADO_INICIAL);
  // Pela ordem em que ACONTECERAM: com a preferencia fixa pela desativacao,
  // ativar um modulo depois de ter desativado outro continuava mostrando
  // "Módulo desativado." - a tela dizia o contrario do que a pessoa fez.
  const ultimo = useUltimaResposta(estadoAtivar, estadoDesativar);

  const colunas: readonly Coluna<EstadoDeModulo>[] = [
    {
      key: "name",
      header: "Módulo",
      celula: (m) => (
        <span className="flex flex-wrap items-center gap-2">
          <span className="font-medium">{m.name}</span>
          <span className="font-mono text-xs text-text-muted">{m.moduleId}</span>
        </span>
      ),
    },
    {
      key: "version",
      header: "Versão",
      celula: (m) => <span className="font-mono">{m.version}</span>,
    },
    {
      key: "state",
      header: "Situação",
      celula: (m) =>
        m.licensed ? (
          <Badge tone={TOM[m.state] ?? "neutral"}>{ROTULO[m.state] ?? m.state}</Badge>
        ) : (
          // Aparecer e o ponto: o administrador precisa saber que o modulo
          // existe e que falta contrata-lo. Some-lo faria a pergunta "cade o
          // estoque?" virar um chamado de suporte.
          <Badge tone="warning">Fora da licença</Badge>
        ),
    },
    {
      key: "dependsOn",
      header: "Depende de",
      celula: (m) => (m.dependsOn.length > 0 ? m.dependsOn.join(", ") : "—"),
    },
  ];

  return (
    <div className="flex flex-col gap-3">
      <Aviso estado={ultimo} />

      <Tabela
        titulo="Módulos desta instalação"
        colunas={colunas}
        linhas={modulos}
        chave={(m) => m.moduleId}
        vazio="Nenhum módulo instalado."
        acoes={(m) => {
          // O nucleo nao se liga nem se desliga: sem ele nao ha sistema. Mostrar
          // um botao desabilitado seria oferecer algo que nunca vai funcionar.
          if (!m.licensable) return <span className="text-sm text-text-muted">Sempre ativo</span>;
          if (!podeGerenciar) return null;
          // Sem contrato nao ha botao: a API recusaria, e um botao que sempre
          // falha e pior do que a ausencia dele.
          if (!m.licensed) return null;

          const ativo = m.state === "active";
          return (
            <form action={ativo ? acaoDesativar : acaoAtivar}>
              <input type="hidden" name="moduleId" value={m.moduleId} />
              <Button
                type="submit"
                size="sm"
                variant={ativo ? "secondary" : "primary"}
                busy={ativo ? desativando : ativando}
              >
                {ativo ? "Desativar" : "Ativar"}
              </Button>
            </form>
          );
        }}
      />

      <p className="text-sm text-text-muted">
        Desativar não apaga nada. O módulo sai do menu e as rotas dele passam a recusar, mas o
        cadastro continua inteiro no banco — reativar traz tudo de volta.
      </p>
    </div>
  );
}
