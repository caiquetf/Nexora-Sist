import { SetMetadata } from "@nestjs/common";

export const IS_PUBLIC = "nexora:public";

/**
 * Marca a rota como acessivel sem autenticacao.
 *
 * O guard e global e nega por padrao, entao esquecer este decorator torna a
 * rota inacessivel - falha barulhenta e imediata. O inverso (guard opcional,
 * decorator para proteger) falharia em silencio: a rota ficaria aberta e
 * ninguem perceberia ate alguem encontrar.
 *
 * MORA NO API-KIT, e nao na aplicacao, pela razao que o cabecalho do pacote ja
 * declara: e uma DECLARACAO que o guard le, e nao politica. A politica - quem
 * autentica, com que chave, com que nonce - continua na aplicacao. A Fase 12
 * cobrou isso: a vitrine da loja atende quem nao esta autenticado, e o
 * controller dela e do MODULO. Sem esta entrada aqui, ou o modulo alcancaria
 * `apps/api/src` (o que MODULE_SYSTEM 6 proibe), ou a vitrine seria escrita
 * dentro da aplicacao - e o monolito modular deixa de ser modular exatamente
 * assim, uma excecao de cada vez.
 *
 * O que ela NAO faz: dispensar o gate de modulo e o de licenca. Uma rota
 * publica de um modulo desligado continua respondendo que nao existe.
 */
export const Public = () => SetMetadata(IS_PUBLIC, true);
