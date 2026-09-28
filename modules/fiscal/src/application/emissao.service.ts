import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from "@nestjs/common";
import { DATABASE } from "@nexora/api-kit";
import {
  allocateNumber,
  branches,
  companies,
  recordAudit,
  somarDecimais,
  withTenantTransaction,
  type Database,
  type Executor,
} from "@nexora/core";
import { and, desc, eq } from "drizzle-orm";
import { uuidv7 } from "uuidv7";
import { ambitoEntreUfs, cfopPara, conferirCfop } from "../domain/cfop.js";
import { montarChave, novoCodigoNumerico } from "../domain/chave.js";
import {
  aceitaEdicao,
  dentroDoPrazoDeCancelamento,
  motivoDeNaoPoder,
  transicaoPermitida,
  type EstadoDoDocumento,
} from "../domain/documento.js";
import {
  estadoDepoisDaConsulta,
  estadoDepoisDaTransmissao,
  fraseParaOperador,
} from "../domain/transmissao.js";
import { calcularTributos, type TributosDoItem } from "../domain/tributos.js";
import {
  fiscalDocumentItems,
  fiscalDocuments,
  fiscalEvents,
  fiscalSeries,
} from "../schema/fiscal.js";
import {
  CATALOGO_PARA_FISCAL,
  EMISSOR_FISCAL,
  PARCEIROS_PARA_FISCAL,
  VENDAS_PARA_FISCAL,
  type CatalogoParaFiscal,
  type EmissorFiscal,
  type ParceirosParaFiscal,
  type ProdutoParaNota,
  type VendasParaFiscal,
} from "./ports.js";
import { RegrasTributariasService, type RegraGravada } from "./regras.service.js";

export interface Ator {
  readonly companyId: string;
  readonly userId: string;
  readonly ipAddress?: string | undefined;
}

/**
 * A EMISSAO, e a ordem em que ela escreve.
 *
 * ---------------------------------------------------------------------------
 * Por que a ordem e o assunto principal deste arquivo
 * ---------------------------------------------------------------------------
 *
 * Nenhuma transacao cobre os dois lados: o banco e nosso, a SEFAZ nao. Entao o
 * que garante recuperacao nao e transacao, e sim a ORDEM em que o estado e
 * gravado - e a regra e sempre a mesma: **grave o estado que descreve o pior
 * caso ANTES de causar o pior caso.**
 *
 *   1. Numera e grava `pendente`, e COMMITA. O numero saiu da sequencia e nao
 *      volta. Se o processo morrer aqui, o documento fica pendente com numero -
 *      transmitir de novo e seguro, porque nada foi enviado.
 *
 *   2. Grava `transmitido`, e COMMITA - ANTES de chamar o sidecar.
 *      Parece cedo, e e proposital. Se a ordem fosse "chamar e depois gravar",
 *      uma queda entre as duas deixaria o documento em `pendente` com a nota JA
 *      AUTORIZADA do outro lado, e a proxima tentativa duplicaria. Gravando
 *      antes, a queda deixa `transmitido`, que e o estado que diz "consulte".
 *      O preco e o caso oposto - `transmitido` sem nada ter sido enviado - e ele
 *      se resolve: a consulta responde `inexistente` e o documento volta para
 *      `pendente`.
 *
 *   3. Chama o sidecar FORA de transacao (CLAUDE.md, defeito 2: porta nunca de
 *      dentro de transacao).
 *
 *   4. Grava o que voltou, com o evento na mesma transacao.
 *
 * Entre os dois modos de falha possiveis, so um e aceitavel, e a ordem acima
 * escolhe esse.
 */
@Injectable()
export class EmissaoService {
  private readonly logger = new Logger(EmissaoService.name);

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(EMISSOR_FISCAL) private readonly emissor: EmissorFiscal,
    @Inject(VENDAS_PARA_FISCAL) private readonly vendas: VendasParaFiscal,
    @Inject(CATALOGO_PARA_FISCAL) private readonly catalogo: CatalogoParaFiscal,
    @Inject(PARCEIROS_PARA_FISCAL) private readonly parceiros: ParceirosParaFiscal,
    private readonly regras: RegrasTributariasService,
  ) {}

  // -------------------------------------------------------------------------
  // Montar
  // -------------------------------------------------------------------------

  /**
   * Cria o RASCUNHO a partir de uma venda concluida.
   *
   * Tudo o que vem de fora - venda, produtos, destinatario, emitente, regra
   * tributaria - e lido ANTES da transacao. Chamar porta de dentro dela pegaria
   * uma segunda conexao do pool com a primeira na mao, e com `max` emissoes
   * simultaneas a API travaria inteira, sem erro e sem log.
   */
  async rascunhoDeVenda(ator: Ator, entrada: { saleId: string; seriesId: string }) {
    const venda = await this.vendas.vendaEmitivel(ator.companyId, entrada.saleId);
    if (!venda) {
      throw new NotFoundException(
        "Venda não encontrada, ou ainda não concluída. Só a venda concluída vira nota — " +
          "emitir de um orçamento produziria uma nota de algo que o cliente não comprou.",
      );
    }

    const serie = await this.serie(ator.companyId, entrada.seriesId);
    if (serie.branchId !== venda.branchId) {
      throw new BadRequestException(
        "A série é de outra filial. A numeração fiscal é por estabelecimento: " +
          "a nota tem de sair pela série da filial que vendeu.",
      );
    }

    const emitente = await this.emitente(ator.companyId, venda.branchId);
    const destinatario = await this.parceiros.destinatario(ator.companyId, venda.customerId);
    const produtos = await this.catalogo.produtos(
      ator.companyId,
      venda.itens.map((i) => i.productId),
    );

    // O ambito decide o CFOP e o DIFAL, e sai das duas UFs.
    const ambito = ambitoEntreUfs(emitente.uf ?? "", destinatario?.uf ?? emitente.uf ?? "");

    interface LinhaMontada {
      readonly item: (typeof venda.itens)[number];
      readonly produto: ProdutoParaNota | undefined;
      readonly regra: RegraGravada;
      /** `quantidade * preco`, ANTES do desconto - o `vProd` da NF-e. */
      readonly valorBruto: string;
      readonly tributos: TributosDoItem;
      readonly cfop: string;
      readonly numeroDaLinha: number;
    }

    const linhas: LinhaMontada[] = [];
    for (const [indice, item] of venda.itens.entries()) {
      const produto = produtos.get(item.productId);
      const regra = await this.regras.resolver(ator.companyId, {
        productId: item.productId,
        ncm: produto?.ncm ?? null,
        destinationState: destinatario?.uf ?? null,
        customerProfile: destinatario?.indicadorDeIe ?? null,
        operation: "venda",
      });

      if (!regra) {
        throw new BadRequestException(
          `Sem regra tributária para "${produto?.name ?? item.descricao}". ` +
            "Cadastre uma regra em Fiscal › Regras tributárias antes de emitir — " +
            "emitir sem regra sairia com imposto zerado, autorizado, e cobrado depois.",
        );
      }

      // O `total` DA VENDA JA VEM LIQUIDO: `totalDoItem` de Vendas e
      // `quantidade * preco - desconto`. Passa-lo como `valorProdutos` junto
      // com o `desconto` subtrai o desconto DUAS VEZES - uma em Vendas, outra
      // no `montante()` daqui -, e a base sai menor do que a operacao.
      //
      // Numa linha de 10 x 9,99 com 0,90 de desconto, a base do ICMS saia em 98,10
      // no lugar de 99,00: imposto a menor, nota AUTORIZADA - a SEFAZ nao
      // recalcula a base a partir da quantidade e do preco -, e a diferenca
      // cobrada depois, com multa, no cruzamento.
      //
      // O bruto vem da soma, e nao de `quantidade * valorUnitario`: e o inverso
      // exato do que Vendas fez, sem uma segunda multiplicacao que pudesse
      // arredondar para outro centavo e discordar da venda.
      const valorBruto = somarDecimais([item.total, item.desconto]);

      const composicao = {
        valorProdutos: valorBruto,
        desconto: item.desconto,
        frete: "0",
        seguro: "0",
        outrasDespesas: "0",
      };
      const tributos = calcularTributos(composicao, regra);

      // O CFOP da regra e sugestao; quem manda e a operacao. O primeiro digito
      // e consequencia do sentido e do ambito, nunca escolha.
      const cfop = cfopPara(regra.cfop ?? "5102", { sentido: "saida", ambito });
      const problema = conferirCfop(cfop, { sentido: "saida", ambito });
      if (problema) throw new BadRequestException(problema);

      linhas.push({
        item,
        produto,
        regra,
        valorBruto,
        tributos,
        cfop,
        numeroDaLinha: indice + 1,
      });
    }

    const somar = (pegar: (l: (typeof linhas)[number]) => string) =>
      somarDecimais(linhas.map(pegar));

    return withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const id = uuidv7();
        const [documento] = await tx
          .insert(fiscalDocuments)
          .values({
            id,
            companyId: ator.companyId,
            branchId: venda.branchId,
            seriesId: serie.id,
            model: serie.model,
            series: serie.series,
            number: null,
            environment: serie.environment,
            status: "rascunho",
            customerId: venda.customerId,
            customerName: destinatario?.nome ?? null,
            customerDocument: destinatario?.documento ?? null,
            origin: "sale",
            originId: venda.id,
            // `vProd` da NF-e e a soma BRUTA das linhas, e `vDesc` carrega
            // TODO desconto - o de cada item e o do documento. O
            // `venda.itemsTotal` ja vem liquido dos descontos de item, e
            // `venda.desconto` e so o do documento: usar os dois direto
            // descontaria o de item duas vezes no XML, exatamente como
            // acontecia na base de calculo.
            //
            // Com estes dois, `vProd - vDesc + frete` volta a dar o total do
            // documento, que e o que a SEFAZ reconfere.
            itemsTotal: somar((l) => l.valorBruto),
            discountTotal: somarDecimais([...linhas.map((l) => l.item.desconto), venda.desconto]),
            freightTotal: venda.frete,
            insuranceTotal: "0",
            otherTotal: "0",
            icmsBaseTotal: somar((l) => l.tributos.baseIcms),
            icmsTotal: somar((l) => l.tributos.valorIcms),
            icmsStTotal: somar((l) => l.tributos.valorIcmsSt),
            fcpTotal: somar((l) => l.tributos.valorFcp),
            ipiTotal: somar((l) => l.tributos.valorIpi),
            pisTotal: somar((l) => l.tributos.valorPis),
            cofinsTotal: somar((l) => l.tributos.valorCofins),
            documentTotal: venda.total,
            createdBy: ator.userId,
          })
          .returning();

        await tx.insert(fiscalDocumentItems).values(
          linhas.map((l) => ({
            id: uuidv7(),
            companyId: ator.companyId,
            documentId: id,
            lineNumber: l.numeroDaLinha,
            productId: l.item.productId,
            productCode: l.produto?.sku ?? l.item.productId,
            description: l.produto?.name ?? l.item.descricao,
            ncm: l.produto?.ncm ?? null,
            cest: l.produto?.cest ?? null,
            unit: l.item.unidade,
            barcode: l.produto?.barcode ?? null,
            cfop: l.cfop,
            quantity: l.item.quantidade,
            unitPrice: l.item.valorUnitario,
            lineTotal: l.valorBruto,
            discount: l.item.desconto,
            freight: "0",
            insurance: "0",
            other: "0",
            taxOrigin: l.produto?.origem ?? "0",
            icmsSituation: l.regra.situacaoIcms,
            icmsBase: l.tributos.baseIcms,
            icmsRate: l.regra.aliquotaIcms,
            icmsValue: l.tributos.valorIcms,
            fcpBase: l.tributos.baseFcp,
            fcpValue: l.tributos.valorFcp,
            icmsStBase: l.tributos.baseIcmsSt,
            icmsStValue: l.tributos.valorIcmsSt,
            ipiBase: l.tributos.baseIpi,
            ipiRate: l.regra.aliquotaIpi,
            ipiValue: l.tributos.valorIpi,
            pisBase: l.tributos.basePis,
            pisValue: l.tributos.valorPis,
            cofinsBase: l.tributos.baseCofins,
            cofinsValue: l.tributos.valorCofins,
          })),
        );

        await recordAudit(tx, {
          companyId: ator.companyId,
          userId: ator.userId,
          action: "fiscal.document.draft",
          entityType: "fiscal_document",
          entityId: id,
          after: { origem: "sale", vendaId: venda.id, itens: linhas.length },
          ipAddress: ator.ipAddress,
        });

        return this.resumo(documento!);
      },
      ator.userId,
    );
  }

  // -------------------------------------------------------------------------
  // Transmitir
  // -------------------------------------------------------------------------

  /**
   * Numera, marca transmitido, envia, e grava o que voltou.
   *
   * Ver o cabecalho da classe para a ordem e o porque de cada COMMIT.
   */
  async transmitir(ator: Ator, documentId: string) {
    // ---- 1. numerar e commitar -------------------------------------------
    const numerado = await withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const documento = await this.travar(tx, ator.companyId, documentId);

        // JA TEM NUMERO: nao pede outro.
        //
        // O caminho e o da rejeitada que volta - e ela retransmite com o MESMO
        // numero, que e a regra legal do documento recusado. Pedir outro
        // deixaria o anterior sem destino e abriria na sequencia exatamente a
        // lacuna que a fiscalizacao cobra. A chave tambem nao muda: ela carrega
        // o numero e o codigo numerico, e os dois continuam sendo os mesmos.
        if (documento.number !== null) {
          if (documento.status === "pendente") return documento;

          // `transmitido` NAO REABRE POR AQUI - so pela consulta.
          //
          // A tabela de transicoes permite `transmitido -> pendente`, e o
          // comentario dela diz que "nenhum outro caminho do servico chega a
          // esta transicao" alem de `estadoDepoisDaConsulta`. Este caminho
          // chegava: a conferencia abaixo so pergunta se a transicao EXISTE, e
          // ela existe.
          //
          // O efeito era o que o proprio comentario chama de "retransmitir as
          // cegas - e e assim que se duplica nota". Uma segunda transmissao
          // reabria o documento que a primeira estava enviando, e as duas
          // chegavam a SEFAZ. Voltar de `transmitido` exige a PROVA de que a
          // SEFAZ nao recebeu, e quem tem essa prova e a consulta.
          if (documento.status === "transmitido") {
            throw new ConflictException(
              "Este documento foi transmitido e ainda não tem resposta da SEFAZ. " +
                "Consulte a situação dele antes — transmitir de novo sem saber se a " +
                "primeira chegou é como se duplica nota.",
            );
          }

          const impedimento = motivoDeNaoPoder(documento.status, "pendente");
          if (impedimento) throw new ConflictException(impedimento);
          const [reaberto] = await tx
            .update(fiscalDocuments)
            .set({ status: "pendente", updatedBy: ator.userId })
            .where(eq(fiscalDocuments.id, documentId))
            .returning();
          return reaberto!;
        }

        const problema = motivoDeNaoPoder(documento.status, "pendente");
        if (problema) throw new ConflictException(problema);

        const emitente = await this.emitenteNaTransacao(tx, ator.companyId, documento.branchId);
        if (!emitente.uf || !emitente.cnpj) {
          throw new BadRequestException(
            "A filial emitente está sem UF ou sem CNPJ. Preencha o emitente em " +
              "Empresa e filiais antes de emitir — a chave de acesso não se monta sem eles.",
          );
        }

        // O numero sai da sequencia SEM LACUNA do kernel, por (empresa, serie,
        // filial). O sidecar nunca numera: tirar a numeracao daqui a tiraria de
        // onde ela e garantida.
        const numero = await allocateNumber(tx, {
          companyId: ator.companyId,
          branchId: documento.branchId,
          series: `fiscal:${documento.model}:${documento.series}`,
        });

        const codigoNumerico = documento.numericCode ?? novoCodigoNumerico();
        const emitidoEm = documento.issuedAt ?? new Date();
        const chave = montarChave({
          uf: emitente.uf,
          emitidaEm: emitidoEm,
          cnpj: emitente.cnpj,
          modelo: documento.model,
          serie: documento.series,
          numero: numero.value,
          tipoDeEmissao: 1,
          codigoNumerico,
        });

        const [depois] = await tx
          .update(fiscalDocuments)
          .set({
            status: "pendente",
            number: numero.value,
            accessKey: chave,
            numericCode: codigoNumerico,
            issuedAt: emitidoEm,
            updatedBy: ator.userId,
          })
          .where(eq(fiscalDocuments.id, documentId))
          .returning();
        return depois!;
      },
      ator.userId,
    );

    // ---- 2. marcar transmitido, e commitar ANTES de enviar ----------------
    //
    // ESTE PASSO E A REIVINDICACAO, e a condicao `status = 'pendente'` NA
    // ESCRITA e o que o torna uma.
    //
    // Ele gravava `transmitido` filtrando so pelo id, sem reler o estado e sem
    // passar pela tabela de transicoes - enquanto todo o resto do arquivo trava
    // e confere. E o passo 1 devolve o documento SEM ERRO quando ele ja esta
    // `pendente` com numero, entao duas transmissoes chegavam aqui juntas.
    //
    // O desfecho: A transmite, a SEFAZ autoriza, o passo 4 grava `autorizado`.
    // B, milissegundos atras, escreve `transmitido` POR CIMA de `autorizado` -
    // transicao que a tabela nao permite -, retransmite a mesma chave, recebe
    // duplicidade, e grava `rejeitado`. A NF-e esta valida na SEFAZ e o ERP diz
    // que nao: a mercadoria sai sem DANFE, e o operador emite outra nota para a
    // mesma venda.
    //
    // Agora so uma das duas atualiza a linha, e so ela fala com a SEFAZ.
    const reivindicado = await withTenantTransaction(
      this.db,
      ator.companyId,
      (tx) =>
        tx
          .update(fiscalDocuments)
          .set({ status: "transmitido", updatedBy: ator.userId })
          .where(
            and(
              eq(fiscalDocuments.companyId, ator.companyId),
              eq(fiscalDocuments.id, documentId),
              eq(fiscalDocuments.status, "pendente"),
            ),
          )
          .returning({ id: fiscalDocuments.id }),
      ator.userId,
    );
    if (reivindicado.length === 0) {
      throw new ConflictException(
        "Este documento já está sendo transmitido, ou acabou de mudar de situação. " +
          "Atualize a tela antes de tentar de novo — transmitir duas vezes a mesma chave " +
          "faria a SEFAZ responder duplicidade.",
      );
    }

    // ---- 3. o sidecar, FORA de transacao ---------------------------------
    const itens = await withTenantTransaction(
      this.db,
      ator.companyId,
      (tx) =>
        tx
          .select()
          .from(fiscalDocumentItems)
          .where(
            and(
              eq(fiscalDocumentItems.companyId, ator.companyId),
              eq(fiscalDocumentItems.documentId, documentId),
            ),
          )
          .orderBy(fiscalDocumentItems.lineNumber),
      ator.userId,
    );
    const emitente = await this.emitente(ator.companyId, numerado.branchId);

    const resultado = await this.emissor.transmitir({
      chave: numerado.accessKey!,
      modelo: numerado.model,
      serie: numerado.series,
      numero: numerado.number!,
      ambiente: numerado.environment,
      emitidoEm: numerado.issuedAt ?? new Date(),
      codigoNumerico: numerado.numericCode!,
      emitente,
      destinatario: numerado.customerId
        ? await this.destinatarioDoDocumento(ator.companyId, numerado.customerId)
        : null,
      itens: itens.map((i) => ({
        numeroDaLinha: i.lineNumber,
        codigo: i.productCode,
        descricao: i.description,
        ncm: i.ncm,
        cest: i.cest,
        cfop: i.cfop,
        unidade: i.unit,
        quantidade: i.quantity,
        valorUnitario: i.unitPrice,
        valorTotal: i.lineTotal,
        desconto: i.discount,
        origem: i.taxOrigin,
        situacaoIcms: i.icmsSituation,
        baseIcms: i.icmsBase,
        aliquotaIcms: i.icmsRate,
        valorIcms: i.icmsValue,
        baseIcmsSt: i.icmsStBase,
        valorIcmsSt: i.icmsStValue,
        valorFcp: i.fcpValue,
        baseIpi: i.ipiBase,
        aliquotaIpi: i.ipiRate,
        valorIpi: i.ipiValue,
        valorPis: i.pisValue,
        valorCofins: i.cofinsValue,
      })),
      totais: {
        produtos: numerado.itemsTotal,
        desconto: numerado.discountTotal,
        frete: numerado.freightTotal,
        seguro: numerado.insuranceTotal,
        outras: numerado.otherTotal,
        baseIcms: numerado.icmsBaseTotal,
        icms: numerado.icmsTotal,
        icmsSt: numerado.icmsStTotal,
        fcp: numerado.fcpTotal,
        ipi: numerado.ipiTotal,
        pis: numerado.pisTotal,
        cofins: numerado.cofinsTotal,
        documento: numerado.documentTotal,
      },
    });

    // ---- 4. gravar o que voltou ------------------------------------------
    const destino = estadoDepoisDaTransmissao(resultado);
    if (destino === null) {
      // Sem resposta: o documento FICA em `transmitido`, que e o estado que diz
      // "consulte". Mexer nele aqui seria afirmar algo que nao sabemos.
      this.logger.warn(
        `Documento ${documentId} sem resposta da SEFAZ: ${resultado.tipo === "indeterminado" ? resultado.motivo : ""}`,
      );
      return { situacao: "transmitido" as const, mensagem: fraseParaOperador(resultado) };
    }

    await this.aplicar(ator, documentId, destino, {
      kind:
        destino === "autorizado"
          ? "autorizacao"
          : destino === "rejeitado"
            ? "rejeicao"
            : "denegacao",
      protocolo: resultado.tipo === "autorizado" ? resultado.protocolo : null,
      codigo: "codigo" in resultado ? resultado.codigo : null,
      mensagem: "mensagem" in resultado ? resultado.mensagem : null,
      xml: resultado.tipo === "autorizado" ? resultado.xml : null,
      autorizadoEm: resultado.tipo === "autorizado" ? resultado.autorizadoEm : null,
    });

    return { situacao: destino, mensagem: fraseParaOperador(resultado) };
  }

  /**
   * A saida do `transmitido`: pergunta a SEFAZ o que aconteceu.
   *
   * Nunca reenvia. Se a resposta for `inexistente`, a nota nunca chegou e o
   * documento volta para `pendente` - com o MESMO numero.
   */
  async consultar(ator: Ator, documentId: string) {
    const documento = await this.buscar(ator.companyId, documentId);
    if (!documento.accessKey) {
      throw new BadRequestException("Documento sem chave de acesso: nada a consultar.");
    }

    const situacao = await this.emissor.consultar(documento.accessKey, documento.environment);
    const destino = estadoDepoisDaConsulta(situacao);

    if (destino === null) {
      return {
        situacao: documento.status,
        mensagem: "A SEFAZ não respondeu à consulta. Tente novamente em instantes.",
      };
    }
    if (destino === documento.status) {
      return { situacao: destino, mensagem: "A situação na SEFAZ já é a que consta aqui." };
    }

    await this.aplicar(ator, documentId, destino, {
      kind:
        destino === "autorizado"
          ? "autorizacao"
          : destino === "cancelado"
            ? "cancelamento"
            : destino === "denegado"
              ? "denegacao"
              : "rejeicao",
      protocolo: "protocolo" in situacao ? situacao.protocolo : null,
      codigo: "codigo" in situacao ? situacao.codigo : null,
      mensagem: "mensagem" in situacao ? situacao.mensagem : null,
      xml: situacao.tipo === "autorizado" ? situacao.xml : null,
      autorizadoEm: situacao.tipo === "autorizado" ? situacao.autorizadoEm : null,
      // A volta para `pendente` nao registra evento: nada aconteceu na SEFAZ.
      semEvento: destino === "pendente",
    });

    return {
      situacao: destino,
      mensagem:
        destino === "pendente"
          ? "A SEFAZ não conhece esta chave: a nota nunca chegou. Pode transmitir de novo, com o mesmo número."
          : `Situação na SEFAZ: ${destino}.`,
    };
  }

  async cancelar(ator: Ator, documentId: string, justificativa: string) {
    const documento = await this.buscar(ator.companyId, documentId);

    const problema = motivoDeNaoPoder(documento.status, "cancelado");
    if (problema) throw new ConflictException(problema);

    const serie = await this.serie(ator.companyId, documento.seriesId);
    if (
      !documento.authorizedAt ||
      !dentroDoPrazoDeCancelamento(documento.authorizedAt, new Date(), serie.cancelWindowHours)
    ) {
      throw new ConflictException(
        `O prazo de cancelamento desta série é de ${serie.cancelWindowHours} horas e já passou. ` +
          "Fora do prazo, o caminho é emitir uma nota de devolução.",
      );
    }

    const resultado = await this.emissor.cancelar({
      chave: documento.accessKey!,
      protocolo: documento.protocol!,
      justificativa,
      ambiente: documento.environment,
    });

    if (resultado.tipo === "indeterminado") {
      return {
        situacao: documento.status,
        mensagem:
          "A SEFAZ não respondeu ao cancelamento. Ele PODE ter sido aceito — consulte a nota antes de tentar de novo.",
      };
    }
    if (resultado.tipo === "recusado") {
      throw new ConflictException(
        `A SEFAZ recusou o cancelamento (${resultado.codigo}): ${resultado.mensagem}`,
      );
    }

    await this.aplicar(ator, documentId, "cancelado", {
      kind: "cancelamento",
      protocolo: resultado.protocolo,
      codigo: resultado.codigo,
      mensagem: resultado.mensagem,
      xml: resultado.xml,
      autorizadoEm: null,
      justificativa,
    });

    return { situacao: "cancelado" as const, mensagem: "Nota cancelada na SEFAZ." };
  }

  // -------------------------------------------------------------------------
  // Leitura
  // -------------------------------------------------------------------------

  async listar(companyId: string, filtro: { status?: string; limite?: number } = {}) {
    const limite = Number.isInteger(filtro.limite) ? Math.min(filtro.limite!, 200) : 50;
    return withTenantTransaction(this.db, companyId, async (tx) => {
      const condicoes = [eq(fiscalDocuments.companyId, companyId)];
      if (filtro.status) {
        condicoes.push(eq(fiscalDocuments.status, filtro.status as EstadoDoDocumento));
      }
      const linhas = await tx
        .select()
        .from(fiscalDocuments)
        .where(and(...condicoes))
        .orderBy(desc(fiscalDocuments.createdAt))
        .limit(limite);
      return linhas.map((l) => this.resumo(l));
    });
  }

  async detalhe(companyId: string, documentId: string) {
    return withTenantTransaction(this.db, companyId, async (tx) => {
      const [documento] = await tx
        .select()
        .from(fiscalDocuments)
        .where(and(eq(fiscalDocuments.id, documentId), eq(fiscalDocuments.companyId, companyId)))
        .limit(1);
      if (!documento) throw new NotFoundException("Documento fiscal não encontrado nesta empresa.");

      const itens = await tx
        .select()
        .from(fiscalDocumentItems)
        .where(
          and(
            eq(fiscalDocumentItems.companyId, companyId),
            eq(fiscalDocumentItems.documentId, documentId),
          ),
        )
        .orderBy(fiscalDocumentItems.lineNumber);

      const eventos = await tx
        .select()
        .from(fiscalEvents)
        .where(and(eq(fiscalEvents.companyId, companyId), eq(fiscalEvents.documentId, documentId)))
        .orderBy(fiscalEvents.occurredAt);

      return {
        ...this.resumo(documento),
        itens,
        eventos,
        editavel: aceitaEdicao(documento.status),
      };
    });
  }

  async series(companyId: string) {
    return withTenantTransaction(this.db, companyId, (tx) =>
      tx
        .select()
        .from(fiscalSeries)
        .where(eq(fiscalSeries.companyId, companyId))
        .orderBy(fiscalSeries.series),
    );
  }

  // -------------------------------------------------------------------------
  // Interno
  // -------------------------------------------------------------------------

  private resumo(linha: typeof fiscalDocuments.$inferSelect) {
    return {
      id: linha.id,
      branchId: linha.branchId,
      modelo: linha.model,
      serie: linha.series,
      numero: linha.number,
      ambiente: linha.environment,
      situacao: linha.status,
      chave: linha.accessKey,
      destinatario: linha.customerName,
      documentoDoDestinatario: linha.customerDocument,
      emitidoEm: linha.issuedAt,
      autorizadoEm: linha.authorizedAt,
      protocolo: linha.protocol,
      codigoDaSefaz: linha.sefazStatus,
      mensagemDaSefaz: linha.sefazMessage,
      total: linha.documentTotal,
      origem: linha.origin,
      origemId: linha.originId,
    };
  }

  /**
   * Grava a transicao E o evento na MESMA transacao.
   *
   * Juntos de proposito: o evento e a prova do que a SEFAZ respondeu, e um
   * estado gravado sem a prova - ou uma prova sem o estado - deixaria a ficha
   * contando uma historia que o proprio banco desmente.
   */
  private async aplicar(
    ator: Ator,
    documentId: string,
    destino: EstadoDoDocumento,
    evento: {
      kind: "autorizacao" | "rejeicao" | "denegacao" | "cancelamento";
      protocolo: string | null;
      codigo: string | null;
      mensagem: string | null;
      xml: string | null;
      autorizadoEm: Date | null;
      justificativa?: string;
      semEvento?: boolean;
    },
  ): Promise<void> {
    await withTenantTransaction(
      this.db,
      ator.companyId,
      async (tx) => {
        const documento = await this.travar(tx, ator.companyId, documentId);
        if (!transicaoPermitida(documento.status, destino)) {
          throw new ConflictException(
            motivoDeNaoPoder(documento.status, destino) ??
              `Transição inválida de "${documento.status}" para "${destino}".`,
          );
        }

        await tx
          .update(fiscalDocuments)
          .set({
            status: destino,
            ...(evento.protocolo ? { protocol: evento.protocolo } : {}),
            ...(evento.codigo ? { sefazStatus: evento.codigo } : {}),
            ...(evento.mensagem ? { sefazMessage: evento.mensagem } : {}),
            ...(evento.xml ? { xml: evento.xml } : {}),
            ...(evento.autorizadoEm ? { authorizedAt: evento.autorizadoEm } : {}),
            updatedBy: ator.userId,
          })
          .where(eq(fiscalDocuments.id, documentId));

        if (!evento.semEvento) {
          await tx.insert(fiscalEvents).values({
            id: uuidv7(),
            companyId: ator.companyId,
            documentId,
            kind: evento.kind,
            sequence: 1,
            protocol: evento.protocolo,
            sefazStatus: evento.codigo,
            sefazMessage: evento.mensagem,
            reason: evento.justificativa ?? null,
            xml: evento.xml,
            createdBy: ator.userId,
          });
        }

        await recordAudit(tx, {
          companyId: ator.companyId,
          userId: ator.userId,
          action: `fiscal.document.${destino}`,
          entityType: "fiscal_document",
          entityId: documentId,
          before: { situacao: documento.status },
          after: { situacao: destino, protocolo: evento.protocolo },
          ipAddress: ator.ipAddress,
        });
      },
      ator.userId,
    );
  }

  /** Trava a linha: duas transmissoes do mesmo documento se enfileiram. */
  private async travar(tx: Executor, companyId: string, documentId: string) {
    const [linha] = await tx
      .select()
      .from(fiscalDocuments)
      .where(and(eq(fiscalDocuments.id, documentId), eq(fiscalDocuments.companyId, companyId)))
      .for("update")
      .limit(1);
    if (!linha) throw new NotFoundException("Documento fiscal não encontrado nesta empresa.");
    return linha;
  }

  private async buscar(companyId: string, documentId: string) {
    return withTenantTransaction(this.db, companyId, async (tx) => {
      const [linha] = await tx
        .select()
        .from(fiscalDocuments)
        .where(and(eq(fiscalDocuments.id, documentId), eq(fiscalDocuments.companyId, companyId)))
        .limit(1);
      if (!linha) throw new NotFoundException("Documento fiscal não encontrado nesta empresa.");
      return linha;
    });
  }

  private async serie(companyId: string, seriesId: string) {
    return withTenantTransaction(this.db, companyId, async (tx) => {
      const [linha] = await tx
        .select()
        .from(fiscalSeries)
        .where(and(eq(fiscalSeries.id, seriesId), eq(fiscalSeries.companyId, companyId)))
        .limit(1);
      if (!linha) throw new NotFoundException("Série fiscal não encontrada nesta empresa.");
      if (!linha.isActive) {
        throw new BadRequestException("Esta série está desativada e não emite mais notas.");
      }
      return linha;
    });
  }

  private emitente(companyId: string, branchId: string) {
    return withTenantTransaction(this.db, companyId, (tx) =>
      this.emitenteNaTransacao(tx, companyId, branchId),
    );
  }

  /**
   * O emitente, lido do KERNEL.
   *
   * Sem porta: `companies` e `branches` sao tabelas do kernel, e o modulo pode
   * le-las direto. Porta existe para nao importar OUTRO MODULO, e o kernel nao
   * e modulo de negocio.
   */
  private async emitenteNaTransacao(tx: Executor, companyId: string, branchId: string) {
    const [empresa] = await tx.select().from(companies).where(eq(companies.id, companyId)).limit(1);
    const [filial] = await tx
      .select()
      .from(branches)
      .where(and(eq(branches.id, branchId), eq(branches.companyId, companyId)))
      .limit(1);
    if (!empresa || !filial) throw new NotFoundException("Emitente não encontrado.");

    return {
      cnpj: (filial.document ?? empresa.document ?? "").replace(/\D/g, ""),
      inscricaoEstadual: filial.stateRegistration,
      razaoSocial: empresa.legalName,
      nomeFantasia: empresa.tradeName,
      regimeTributario: empresa.taxRegime ?? "3",
      logradouro: filial.street,
      numero: filial.number,
      complemento: filial.complement,
      bairro: filial.district,
      codigoMunicipio: filial.cityCode,
      municipio: filial.city,
      uf: filial.state,
      cep: filial.zipCode,
      telefone: filial.phone,
    };
  }

  private async destinatarioDoDocumento(companyId: string, customerId: string) {
    const parceiro = await this.parceiros.destinatario(companyId, customerId);
    if (!parceiro) return null;
    return {
      documento: parceiro.documento,
      nome: parceiro.nome,
      inscricaoEstadual: parceiro.inscricaoEstadual,
      indicadorDeIe: parceiro.indicadorDeIe,
      logradouro: parceiro.logradouro,
      numero: parceiro.numero,
      bairro: parceiro.bairro,
      codigoMunicipio: parceiro.codigoMunicipio,
      municipio: parceiro.municipio,
      uf: parceiro.uf,
      cep: parceiro.cep,
    };
  }
}
