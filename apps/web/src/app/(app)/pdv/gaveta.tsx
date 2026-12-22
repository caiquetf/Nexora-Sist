"use client";

import { useActionState } from "react";
import { Aviso, Button, Field } from "../../../ui";
import { ESTADO_INICIAL, type EstadoDeFormulario } from "../../../lib/formulario";
import { dinheiro, ROTULO_DO_MOVIMENTO, type SessaoDetalhe } from "./tipos";

type Acao = (anterior: EstadoDeFormulario, dados: FormData) => Promise<EstadoDeFormulario>;

/** Abrir o turno: o fundo de troco CONTADO, e não um valor sugerido. */
export function FormularioDeAbertura({
  terminalId,
  acao,
}: {
  readonly terminalId: string;
  readonly acao: Acao;
}) {
  const [estado, enviar, enviando] = useActionState(acao, ESTADO_INICIAL);

  return (
    <form
      action={enviar}
      className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-4"
    >
      <Aviso estado={estado} />
      <input type="hidden" name="terminalId" value={terminalId} />
      <h2 className="text-lg">Abrir caixa</h2>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field
          label="Fundo de troco"
          name="openingAmount"
          inputMode="decimal"
          defaultValue="0"
          hint="O que foi contado na gaveta agora. Zero é legítimo."
          error={estado.campos?.openingAmount}
        />
        <Field label="Observação" name="notes" error={estado.campos?.notes} />
      </div>
      <div>
        <Button type="submit" busy={enviando}>
          Abrir caixa
        </Button>
      </div>
    </form>
  );
}

/**
 * O primeiro caixa, criado e aberto dali mesmo.
 *
 * Numa loja recem-instalada nao ha terminal, e a frente de caixa dizia so
 * "nenhum terminal ativo" - um beco sem saida para quem so queria vender. O
 * unico dado que a pessoa precisa dar e o mesmo de toda abertura: quanto ha na
 * gaveta. O resto (terminal, deposito, consumidor padrao) sai do que a loja ja
 * tem, e pode ser ajustado depois em Configuracoes → Terminais do PDV.
 */
export function PrimeiroCaixa({ acao }: { readonly acao: Acao }) {
  const [estado, enviar, enviando] = useActionState(acao, ESTADO_INICIAL);

  return (
    <form
      action={enviar}
      className="mx-auto flex w-full max-w-lg flex-col gap-4 rounded-xl border border-border bg-surface p-6"
    >
      <Aviso estado={estado} />
      <div>
        <h2 className="text-xl font-semibold">Abrir o caixa</h2>
        <p className="mt-1 text-sm text-text-muted">
          Esta loja ainda não tem um caixa. Informe quanto há na gaveta e o sistema prepara o Caixa
          1 e já abre o turno.
        </p>
      </div>
      <Field
        label="Fundo de troco"
        name="openingAmount"
        inputMode="decimal"
        defaultValue="0"
        hint="O que foi contado na gaveta agora. Zero é legítimo."
        error={estado.campos?.openingAmount}
      />
      <Button type="submit" busy={enviando}>
        Abrir o caixa
      </Button>
    </form>
  );
}

/**
 * Sangria e suprimento.
 *
 * O motivo é obrigatório no formulário porque é obrigatório na API — e é
 * obrigatório na API porque uma sangria sem motivo é dinheiro que saiu da
 * gaveta com autorização e sem explicação, e a conferência do fim do turno não
 * distingue isso de um desvio.
 */
export function FormularioDeMovimento({
  sessionId,
  acao,
  podeSangrar,
  naJanela = false,
}: {
  readonly sessionId: string;
  readonly acao: Acao;
  /** Dentro de uma Janela: sem moldura e sem titulo proprio (a janela ja tem). */
  readonly naJanela?: boolean;
  readonly podeSangrar: boolean;
}) {
  const [estado, enviar, enviando] = useActionState(acao, ESTADO_INICIAL);

  return (
    <form
      action={enviar}
      className={
        naJanela
          ? "flex flex-col gap-3"
          : "flex flex-col gap-3 rounded-lg border border-border bg-surface p-4"
      }
    >
      <Aviso estado={estado} />
      <input type="hidden" name="sessionId" value={sessionId} />
      {naJanela ? null : <h2 className="text-lg">Movimentações do caixa</h2>}
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Tipo" required error={estado.campos?.kind}>
          {(controle) => (
            <select
              {...controle}
              name="kind"
              required
              defaultValue="supply"
              className="min-h-11 w-full rounded-md border border-border-control bg-surface px-3"
            >
              <option value="supply">{ROTULO_DO_MOVIMENTO.supply}</option>
              {/* A sangria só aparece para quem pode fazê-la. Esconder não é
                  proteção — a API recusa de todo jeito —, mas oferecer o que
                  vai ser recusado é atrito sem propósito. */}
              {podeSangrar ? (
                <option value="withdrawal">{ROTULO_DO_MOVIMENTO.withdrawal}</option>
              ) : null}
            </select>
          )}
        </Field>
        <Field
          label="Valor"
          name="amount"
          inputMode="decimal"
          required
          error={estado.campos?.amount}
        />
        <Field
          label="Motivo"
          name="reason"
          required
          hint="Para onde foi, ou de onde veio."
          error={estado.campos?.reason}
        />
      </div>
      <div>
        <Button type="submit" variant="secondary" busy={enviando}>
          Registrar
        </Button>
      </div>
    </form>
  );
}

/**
 * O fechamento.
 *
 * O esperado aparece na tela ANTES da contagem de propósito — e essa é uma
 * decisão discutível. Escondê-lo evitaria que o operador "contasse" o número
 * que o sistema espera; mostrá-lo permite conferir na hora, com o dinheiro na
 * mão, em vez de descobrir a diferença depois. A auditoria fica no registro:
 * o contado, o esperado e a diferença vão gravados e assinados, e quem confere
 * o turno vê os três.
 */
export function FormularioDeFechamento({
  sessao,
  moeda,
  acao,
  naJanela = false,
}: {
  readonly sessao: SessaoDetalhe;
  readonly moeda: string;
  readonly acao: Acao;
  /** Dentro de uma Janela: sem moldura e sem titulo proprio (a janela ja tem). */
  readonly naJanela?: boolean;
}) {
  const [estado, enviar, enviando] = useActionState(acao, ESTADO_INICIAL);

  return (
    <form
      action={enviar}
      className={
        naJanela
          ? "flex flex-col gap-3"
          : "flex flex-col gap-3 rounded-lg border border-border bg-surface p-4"
      }
    >
      <Aviso estado={estado} />
      <input type="hidden" name="sessionId" value={sessao.id} />
      {naJanela ? null : <h2 className="text-lg">Fechar o caixa</h2>}
      <p className="text-sm text-text-muted">
        Esperado na gaveta: <strong>{dinheiro(sessao.conferencia.esperado, moeda)}</strong> — o
        fundo de troco, mais as vendas em dinheiro e os suprimentos, menos as sangrias e os trocos.
        Cartão e pix não entram: eles não passam pela gaveta.
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field
          label="Valor contado"
          name="countedAmount"
          inputMode="decimal"
          required
          hint="O que está fisicamente na gaveta."
          error={estado.campos?.countedAmount}
        />
        <Field
          label="Justificativa da diferença"
          name="differenceReason"
          hint="Se houver diferença, explique aqui."
          error={estado.campos?.differenceReason}
        />
      </div>
      <div>
        <Button type="submit" variant="danger" busy={enviando}>
          Fechar caixa
        </Button>
      </div>
    </form>
  );
}
