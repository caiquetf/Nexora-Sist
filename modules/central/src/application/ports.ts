import type { PublicKeyRing } from "@nexora/core";

/**
 * O que a Central precisa da aplicacao, e nao pode buscar sozinha.
 *
 * Portas, e nao import: a Central nao conhece `apps/api` nem os outros modulos
 * (MODULE_SYSTEM.md 6). Quem as implementa e a raiz de composicao.
 */

/**
 * As chaves PUBLICAS de licenca desta instalacao - as mesmas que conferem a
 * licenca do proprio sistema.
 *
 * A Central confere com elas cada texto que o navegador assinou antes de
 * grava-lo. Uma chave errada escolhida no disco (a de atualizacao, a de teste,
 * a de outro produto) produz uma assinatura que nenhum cliente aceitaria; sem
 * esta conferencia, a Central registraria como entregue uma licenca que nao
 * abre nada, e o cliente descobriria no balcao.
 */
export const CHAVES_DE_LICENCA = Symbol("CENTRAL_CHAVES_DE_LICENCA");
export type ChavesDeLicenca = PublicKeyRing;

/** Um modulo que pode entrar numa licenca. */
export interface ModuloVendavel {
  readonly id: string;
  readonly name: string;
}

/**
 * Os modulos licenciaveis presentes no artefato.
 *
 * Um plano so pode vender o que existe: um id digitado errado ("finace") viraria
 * uma licenca que libera um modulo inexistente e deixa de liberar o real - e o
 * cliente pagaria pelo Financeiro sem recebe-lo.
 */
export const MODULOS_VENDAVEIS = Symbol("CENTRAL_MODULOS_VENDAVEIS");
export type ModulosVendaveis = readonly ModuloVendavel[];
