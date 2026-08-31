"use client";

import { useActionState } from "react";
import { Aviso, Badge, Button, Field } from "../../../../ui";
import { ESTADO_INICIAL, type EstadoDeFormulario } from "../../../../lib/formulario";
import type { Situacao } from "../tipos";

type Acao = (anterior: EstadoDeFormulario, dados: FormData) => Promise<EstadoDeFormulario>;

/**
 * O que se pode fazer com a nota, e o que NAO se pode.
 *
 * A tela nao protege nada - a API tem os proprios guards -, mas ela nao pode
 * discordar deles: oferecer um botao que a API recusa faz o operador descobrir
 * a regra por uma mensagem de erro, com o cliente esperando.
 */
export function AcoesDaNota({
  documentId,
  situacao,
  podeEmitir,
  podeCancelar,
  transmitir,
  consultar,
  cancelar,
}: {
  readonly documentId: string;
  readonly situacao: Situacao;
  readonly podeEmitir: boolean;
  readonly podeCancelar: boolean;
  readonly transmitir: Acao;
  readonly consultar: Acao;
  readonly cancelar: Acao;
}) {
  const [envio, enviarNota, enviando] = useActionState(transmitir, ESTADO_INICIAL);
  const [consulta, consultarSefaz, consultando] = useActionState(consultar, ESTADO_INICIAL);
  const [cancelamento, cancelarNota, cancelandoNota] = useActionState(cancelar, ESTADO_INICIAL);

  const transmissivel =
    situacao === "rascunho" || situacao === "pendente" || situacao === "rejeitado";
  const consultavel = situacao === "transmitido";
  const cancelavel = situacao === "autorizado";

  return (
    <section className="flex flex-col gap-4 rounded-lg border border-border bg-surface p-4">
      <h2 className="text-lg">O que fazer agora</h2>

      {/* O estado que pede acao vem primeiro, e explicado. Sem esta frase, o
          operador ve "enviada" e emite outra - e a primeira pode estar
          autorizada na SEFAZ. */}
      {consultavel ? (
        <p className="rounded-md border-l-4 border-warning bg-background p-3 text-sm">
          Esta nota foi enviada e a SEFAZ não respondeu. Ela <strong>pode</strong> estar autorizada.{" "}
          <strong>Não emita outra</strong> — consulte primeiro.
        </p>
      ) : null}

      {situacao === "denegado" ? (
        <p className="rounded-md border-l-4 border-danger bg-background p-3 text-sm">
          Nota denegada: ela nunca foi autorizada, então não se cancela — e o número já consta como
          usado na SEFAZ, então também não se inutiliza. O caminho é emitir outra nota.
        </p>
      ) : null}

      <Aviso estado={envio} />
      <Aviso estado={consulta} />
      <Aviso estado={cancelamento} />

      <div className="flex flex-wrap gap-3">
        {transmissivel && podeEmitir ? (
          <form action={enviarNota}>
            <input type="hidden" name="documentId" value={documentId} />
            <Button type="submit" busy={enviando}>
              {situacao === "rejeitado" ? "Corrigir e transmitir de novo" : "Transmitir à SEFAZ"}
            </Button>
          </form>
        ) : null}

        {consultavel && podeEmitir ? (
          <form action={consultarSefaz}>
            <input type="hidden" name="documentId" value={documentId} />
            <Button type="submit" busy={consultando}>
              Consultar na SEFAZ
            </Button>
          </form>
        ) : null}
      </div>

      {situacao === "rejeitado" ? (
        <p className="text-sm text-text-muted">
          A nota mantém o <strong>mesmo número</strong>. Emitir outra deixaria este número sem
          destino, e a numeração fiscal não pode ter lacuna.
        </p>
      ) : null}

      {cancelavel && podeCancelar ? (
        <form action={cancelarNota} className="flex flex-col gap-3 border-t border-border pt-4">
          <input type="hidden" name="documentId" value={documentId} />
          <Field
            label="Cancelar a nota"
            error={cancelamento.campos?.justificativa}
            hint="A SEFAZ exige ao menos 15 caracteres, e a justificativa fica no registro do evento."
            required
          >
            {(props) => (
              <textarea
                {...props}
                name="justificativa"
                rows={2}
                minLength={15}
                maxLength={255}
                className="w-full rounded-md border border-border-control bg-surface p-3"
              />
            )}
          </Field>
          <div>
            <Button type="submit" busy={cancelandoNota} variant="danger">
              Cancelar nota na SEFAZ
            </Button>
          </div>
        </form>
      ) : null}

      {!transmissivel && !consultavel && !cancelavel ? (
        <p className="text-sm text-text-muted">
          Nada a fazer: esta nota está <Badge tone="neutral">{situacao}</Badge> e não aceita mais
          ações.
        </p>
      ) : null}
    </section>
  );
}
