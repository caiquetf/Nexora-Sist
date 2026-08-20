/**
 * Token de injecao da conexao com o banco.
 *
 * Mora aqui, e nao no `DatabaseModule` da aplicacao, porque quem injeta nao e
 * so a aplicacao: todo modulo de negocio precisa do mesmo token para receber a
 * mesma conexao. Deixa-lo do lado de la obrigaria o modulo a importar de dentro
 * do `apps/api`, que e exatamente a fronteira que o sistema de modulos existe
 * para manter.
 *
 * O `@Module` que PROVE a conexao continua na aplicacao: quem decide a URL, o
 * tamanho do pool e o encerramento e a instalacao, nao o modulo.
 */
export const DATABASE = Symbol("NEXORA_DATABASE");
