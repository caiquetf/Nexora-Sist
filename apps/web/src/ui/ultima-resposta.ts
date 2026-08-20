"use client";

import { useRef } from "react";
import { ESTADO_INICIAL, type EstadoDeFormulario } from "../lib/formulario";

/**
 * Qual das respostas e a mais RECENTE.
 *
 * Uma tela com varias acoes - ativar e desativar, criar e mover e remover -
 * tem um `useActionState` por acao, e cada um guarda a sua ultima resposta para
 * sempre. Escolher por ordem fixa ("mostra a de remover, senao a de criar")
 * deixa a mensagem antiga cobrir a nova: quem desativou um modulo e depois
 * ativou outro continuava lendo "Módulo desativado." - a tela dizia o oposto do
 * que a pessoa acabara de fazer.
 *
 * O `useActionState` devolve um objeto NOVO so para a acao que rodou; as outras
 * mantem a mesma referencia. Comparar por referencia diz qual mudou nesta
 * renderizacao, que e a definicao de "mais recente" sem precisar de relogio.
 */
export function useUltimaResposta(...estados: readonly EstadoDeFormulario[]): EstadoDeFormulario {
  const anteriores = useRef<readonly EstadoDeFormulario[]>(estados);
  const escolhida = useRef<EstadoDeFormulario>(ESTADO_INICIAL);

  const mudou = estados.find((estado, i) => estado !== anteriores.current[i]);
  if (mudou) escolhida.current = mudou;
  anteriores.current = estados;

  return escolhida.current;
}
