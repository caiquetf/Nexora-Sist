import { SetMetadata } from "@nestjs/common";

export const IS_PUBLIC = "nexora:public";

/**
 * Marca a rota como acessivel sem autenticacao.
 *
 * O guard e global e nega por padrao, entao esquecer este decorator torna a
 * rota inacessivel - falha barulhenta e imediata. O inverso (guard opcional,
 * decorator para proteger) falharia em silencio: a rota ficaria aberta e
 * ninguem perceberia ate alguem encontrar.
 */
export const Public = () => SetMetadata(IS_PUBLIC, true);
