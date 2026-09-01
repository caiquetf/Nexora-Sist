import { Controller, Get, NotFoundException, Param, Query } from "@nestjs/common";
import { Public, ZodValidationPipe } from "@nexora/api-kit";
import { VitrineService, type CanalResolvido } from "../application/vitrine.service.js";
import { consultaDaVitrineSchema, type ConsultaDaVitrine } from "./ecommerce.dto.js";

/**
 * A VITRINE PUBLICA: a unica borda deste sistema que atende quem nao entrou.
 *
 * Todo o resto da API exige identidade, empresa ativa, modulo contratado e
 * permissao. Aqui nao ha nada disso - ha um endereco na internet e uma chave
 * que qualquer um pode ler. Isso muda quatro decisoes, e cada uma delas foi
 * tomada pensando em quem NAO deveria descobrir o que.
 *
 * 1. **404 para tudo o que nao serve.** Canal inexistente, canal desligado,
 *    modulo nao contratado, licenca vencida: a resposta e a mesma, "nao
 *    existe". Um 403 dizendo `MODULE_NOT_LICENSED` seria correto na API
 *    interna - e la ele esta certo, porque quem le e o cliente - e aqui
 *    entregaria a um desconhecido o estado comercial da empresa: que ela usa
 *    este sistema, e que nao pagou por este modulo.
 *
 * 2. **Nunca custo, fornecedor ou saldo exato.** O que sai daqui e titulo,
 *    descricao, preco e "tem/nao tem". Custo medio numa resposta publica
 *    entrega a margem ao concorrente, e a quantidade exata entrega o giro:
 *    consulta hoje, consulta amanha, e ele sabe quanto voce vendeu.
 *
 * 3. **Somente leitura.** Nao ha rota de escrita nesta borda. O pedido entra
 *    pelo adaptador do canal, autenticado - e nao por um POST anonimo, que
 *    seria um formulario aberto para encher a fila de pedidos falsos e, pior,
 *    para segurar estoque de graca.
 *
 * 4. **A chave publica nao e segredo, e o desenho conta com isso.** Ela vai na
 *    URL do catalogo. Nao autoriza nada alem do que a empresa ja decidiu expor
 *    ao mundo, e por isso vazar a chave nao vaza dado nenhum.
 */
@Controller("vitrine")
export class VitrineController {
  constructor(private readonly vitrine: VitrineService) {}

  /**
   * O que a loja vende.
   *
   * A chave vai no caminho, e nao num cabecalho: e um endereco que se cola num
   * navegador, e uma vitrine que so responde a quem sabe montar um cabecalho
   * nao e uma vitrine.
   */
  @Public()
  @Get(":chavePublica")
  async catalogo(
    @Param("chavePublica") chavePublica: string,
    @Query(new ZodValidationPipe(consultaDaVitrineSchema)) consulta: ConsultaDaVitrine,
  ) {
    const canal = await this.resolver(chavePublica);
    const itens = await this.vitrine.catalogoDoCanal(canal, {
      ...(consulta.busca ? { busca: consulta.busca } : {}),
      ...(consulta.limite !== undefined ? { limite: consulta.limite } : {}),
    });

    return {
      loja: canal.nome,
      // A resposta e montada campo a campo, e nao espalhando o objeto do
      // servico. Um `...item` faria toda coluna nova do dominio vazar para a
      // internet no dia em que alguem a acrescentasse - sem revisao, sem aviso.
      itens: itens.map((i) => ({
        sku: i.sku,
        titulo: i.titulo,
        descricao: i.descricao,
        preco: i.preco,
        unidade: i.unitCode,
        disponivel: i.temEstoque,
        restam: i.restam,
      })),
    };
  }

  /**
   * Um item, pelo SKU.
   *
   * Existe para a pagina de produto. Devolve exatamente os mesmos campos da
   * lista: uma rota de detalhe que devolvesse "um pouco mais" seria o caminho
   * por onde o campo interno acabaria saindo.
   */
  @Public()
  @Get(":chavePublica/:sku")
  async item(@Param("chavePublica") chavePublica: string, @Param("sku") sku: string) {
    const canal = await this.resolver(chavePublica);
    // Busca pelo SKU no banco, e nao um `find` sobre uma janela da lista: o
    // item fora da janela apareceria como "produto nao encontrado" para um
    // produto que existe e esta a venda (CLAUDE.md, defeito 3).
    const itens = await this.vitrine.catalogoDoCanal(canal, { busca: sku, limite: 200 });
    const achado = itens.find((i) => i.sku.toUpperCase() === sku.trim().toUpperCase());
    if (!achado) throw new NotFoundException();

    return {
      loja: canal.nome,
      sku: achado.sku,
      titulo: achado.titulo,
      descricao: achado.descricao,
      preco: achado.preco,
      unidade: achado.unitCode,
      disponivel: achado.temEstoque,
      restam: achado.restam,
    };
  }

  /**
   * 404 sem mensagem, sempre.
   *
   * `NotFoundException()` sem texto de proposito: qualquer frase aqui - "canal
   * desligado", "loja nao contratada" - responde a uma pergunta que quem esta
   * do outro lado nao deveria conseguir fazer.
   */
  private async resolver(chavePublica: string): Promise<CanalResolvido> {
    const canal = await this.vitrine.resolverCanal(chavePublica);
    if (!canal) throw new NotFoundException();
    return canal;
  }
}
