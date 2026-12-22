"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { chamarApi, falha, TRACE_LOCAL, type EstadoDeFormulario } from "../../../lib/acoes";
import type { ContaDoCliente, ProdutoNoBalcao } from "./tipos";

/**
 * O PDV: abrir o turno, movimentar a gaveta, vender e fechar.
 *
 * A validacao de forma acontece na API - os schemas do modulo sao os mesmos dos
 * dois lados. Aqui a tela apenas monta o corpo.
 *
 * Nenhuma destas acoes calcula preco nem total: os precos vem do catalogo NO
 * SERVIDOR, e um total que viesse daqui seria um desconto que ninguem aprovou.
 * O que a tela mostra enquanto o operador bipa e uma PREVIA - a conta que vale
 * e a que a API devolve no cupom.
 */

function texto(dados: FormData, campo: string): string {
  const valor = dados.get(campo);
  return typeof valor === "string" ? valor.trim() : "";
}

export async function abrirCaixa(
  _anterior: EstadoDeFormulario,
  dados: FormData,
): Promise<EstadoDeFormulario> {
  const resultado = await chamarApi<{ id: string }>("/pos/sessions", {
    method: "POST",
    body: {
      terminalId: texto(dados, "terminalId"),
      openingAmount: texto(dados, "openingAmount") || "0",
      notes: texto(dados, "notes"),
    },
  });
  if (!resultado.ok) return falha(resultado.error);

  revalidatePath("/pdv");
  revalidatePath("/pdv/caixas");
  return { ok: true, mensagem: "Caixa aberto." };
}

export async function movimentarCaixa(
  _anterior: EstadoDeFormulario,
  dados: FormData,
): Promise<EstadoDeFormulario> {
  const sessionId = texto(dados, "sessionId");
  const kind = texto(dados, "kind");
  const resultado = await chamarApi(`/pos/sessions/${sessionId}/movements`, {
    method: "POST",
    body: { kind, amount: texto(dados, "amount"), reason: texto(dados, "reason") },
  });
  if (!resultado.ok) return falha(resultado.error);

  revalidatePath("/pdv");
  revalidatePath(`/pdv/caixas/${sessionId}`);
  return {
    ok: true,
    mensagem: kind === "withdrawal" ? "Sangria registrada." : "Suprimento registrado.",
  };
}

export async function fecharCaixa(
  _anterior: EstadoDeFormulario,
  dados: FormData,
): Promise<EstadoDeFormulario> {
  const sessionId = texto(dados, "sessionId");
  const resultado = await chamarApi<{ conferencia: { diferenca: string | null } }>(
    `/pos/sessions/${sessionId}/close`,
    {
      method: "POST",
      body: {
        countedAmount: texto(dados, "countedAmount"),
        differenceReason: texto(dados, "differenceReason"),
      },
    },
  );
  if (!resultado.ok) return falha(resultado.error);

  revalidatePath("/pdv");
  revalidatePath("/pdv/caixas");
  revalidatePath(`/pdv/caixas/${sessionId}`);

  // Vai para a FICHA do turno, e nao fica onde estava.
  //
  // Ficar seria pior do que parece: fechado o caixa, `/pdv` volta a mostrar o
  // formulario de abertura, e o formulario de fechamento - com o aviso que
  // confirma a operacao - some da tela junto. O operador clicaria em "fechar",
  // veria a tela trocar para "abrir caixa" e nao teria confirmacao nenhuma nem
  // o numero que acabou de assinar. A ficha mostra exatamente esses tres:
  // esperado, contado e diferenca.
  redirect(`/pdv/caixas/${sessionId}`);
}

/**
 * O produto do codigo bipado, pela rota do PROPRIO PDV.
 *
 * Nao pela busca do catalogo: a rota do PDV usa a mesma resolucao exata que a
 * venda usa, e duas resolucoes diferentes para o mesmo codigo divergiriam no
 * dia em que uma mudasse - a tela mostraria um produto e a venda registraria
 * outro, com o cliente assistindo.
 */
export async function consultarProduto(
  codigo: string,
): Promise<{ ok: true; produto: ProdutoNoBalcao } | { ok: false; mensagem: string }> {
  const limpo = codigo.trim();
  if (!limpo) return { ok: false, mensagem: "Bipe ou digite o código do produto." };

  const resposta = await chamarApi<ProdutoNoBalcao>(
    `/pos/products?codigo=${encodeURIComponent(limpo)}`,
  );
  if (!resposta.ok) return { ok: false, mensagem: resposta.error.message };
  return { ok: true, produto: resposta.data };
}

export interface CupomRegistrado {
  readonly saleId: string;
  readonly numero: string;
  readonly total: string;
  readonly troco: string;
  /** Quanto do desconto veio da regra "no Pix ou no dinheiro". */
  readonly descontoDePagamento?: string;
  /** O premio do cartao fidelidade usado nesta venda. */
  readonly premio?: string;
  readonly items: readonly {
    readonly description: string;
    readonly unitCode: string;
    readonly quantity: string;
    readonly unitPrice: string;
    readonly total: string;
  }[];
  readonly pagamentos: readonly { readonly method: string; readonly amount: string }[];
  /** A troca deste cupom: quanto voltou, quanto pagou e quanto virou credito. */
  readonly troca?: { readonly credito: string; readonly aplicado: string; readonly sobra: string };
}

/**
 * Fecha o cupom.
 *
 * Os itens vao pelo CODIGO, e nao pelo id que a tela ja resolveu: quem decide
 * qual produto sai e o servidor, com a mesma consulta exata da previa. Mandar o
 * id economizaria uma consulta e abriria a porta para um id trocado no
 * caminho - e o balcao e onde ninguem confere a tela antes de entregar.
 */
export async function fecharCupom(
  sessionId: string,
  cupom: {
    readonly items: readonly { codigo: string; quantity: string; discount?: string }[];
    readonly payments: readonly { method: string; amount: string; authorization?: string }[];
    readonly discount?: string;
    readonly customerId?: string;
    /** O cliente quis o desconto de pagamento da loja. */
    readonly paymentDiscount?: boolean;
    /** Usa o premio do cartao fidelidade (com `customerId`). */
    readonly useLoyaltyReward?: boolean;
    /** A troca que este cupom completa: o que voltou paga parte do que vai. */
    readonly exchange?: {
      readonly returned: readonly ItemDevolvidoNaTela[];
      readonly notes?: string;
    };
    /** O orcamento puxado: encerrado pela API depois que a venda existir. */
    readonly quoteId?: string;
  },
): Promise<{ ok: true; cupom: CupomRegistrado } | EstadoDeFormulario> {
  if (cupom.items.length === 0) {
    return { ok: false, mensagem: "Um cupom sem itens não é uma venda.", traceId: TRACE_LOCAL };
  }
  // Sem forma de pagamento so com o premio: e a compra que ele pode cobrir
  // inteira. Com total acima de zero, a API recusa e diz o total.
  if (cupom.payments.length === 0 && !cupom.useLoyaltyReward && !cupom.exchange) {
    return { ok: false, mensagem: "Informe como o cliente pagou.", traceId: TRACE_LOCAL };
  }

  const resultado = await chamarApi<CupomRegistrado>(`/pos/sessions/${sessionId}/sales`, {
    method: "POST",
    body: {
      items: cupom.items,
      payments: cupom.payments,
      ...(cupom.discount ? { discount: cupom.discount } : {}),
      ...(cupom.customerId ? { customerId: cupom.customerId } : {}),
      ...(cupom.paymentDiscount ? { paymentDiscount: true } : {}),
      ...(cupom.useLoyaltyReward ? { useLoyaltyReward: true } : {}),
      ...(cupom.quoteId ? { quoteId: cupom.quoteId } : {}),
      ...(cupom.exchange
        ? {
            exchange: {
              returned: cupom.exchange.returned,
              ...(cupom.exchange.notes?.trim() ? { notes: cupom.exchange.notes.trim() } : {}),
            },
          }
        : {}),
    },
  });
  if (!resultado.ok) return falha(resultado.error);

  revalidatePath("/pdv");
  revalidatePath(`/pdv/caixas/${sessionId}`);
  return { ok: true, cupom: resultado.data };
}

export async function criarTerminal(
  _anterior: EstadoDeFormulario,
  dados: FormData,
): Promise<EstadoDeFormulario> {
  const resultado = await chamarApi<{ id: string }>("/pos/terminals", {
    method: "POST",
    body: {
      branchId: texto(dados, "branchId"),
      code: texto(dados, "code"),
      name: texto(dados, "name"),
      ...(texto(dados, "warehouseId") ? { warehouseId: texto(dados, "warehouseId") } : {}),
    },
  });
  if (!resultado.ok) return falha(resultado.error);

  revalidatePath("/pdv");
  revalidatePath("/pdv/terminais");
  return { ok: true, mensagem: "Terminal cadastrado." };
}

/**
 * O consumidor padrao do balcao.
 *
 * O campo vazio APAGA a preferencia - e a partir daí todo cupom identifica o
 * cliente. A diferenca importa: uma empresa que passa a identificar todo mundo
 * precisa conseguir desligar o padrao, e "campo em branco nao mexe" nao
 * expressa isso.
 */
export async function definirConsumidorPadrao(
  _anterior: EstadoDeFormulario,
  dados: FormData,
): Promise<EstadoDeFormulario> {
  const escolhido = texto(dados, "defaultCustomerId");
  const tolerancia = texto(dados, "differenceTolerance");
  const resultado = await chamarApi(`/pos/settings`, {
    method: "PUT",
    body: {
      defaultCustomerId: escolhido === "" ? null : escolhido,
      ...(tolerancia ? { differenceTolerance: tolerancia } : {}),
    },
  });
  if (!resultado.ok) return falha(resultado.error);

  revalidatePath("/pdv");
  revalidatePath("/pdv/terminais");
  return {
    ok: true,
    mensagem: escolhido
      ? "Consumidor padrão definido."
      : "Consumidor padrão removido: cada cupom passa a identificar o cliente.",
  };
}

/**
 * Corrige um terminal já cadastrado.
 *
 * O depósito é o campo que importa: o cadastro aceita terminal sem ele, e um
 * terminal sem depósito não vende. Sem esta ação, um clique errado deixaria a
 * filial com um caixa morto na lista e nenhum caminho na tela para consertar.
 */
export async function atualizarTerminal(
  _anterior: EstadoDeFormulario,
  dados: FormData,
): Promise<EstadoDeFormulario> {
  const terminalId = texto(dados, "terminalId");
  const deposito = texto(dados, "warehouseId");
  const resultado = await chamarApi(`/pos/terminals/${terminalId}`, {
    method: "PUT",
    body: {
      name: texto(dados, "name"),
      // Vazio APAGA o depósito, e não "não mexe": a diferença importa porque
      // trocar de depósito e remover são as duas correções possíveis aqui.
      warehouseId: deposito === "" ? null : deposito,
      isActive: dados.get("isActive") === "on",
    },
  });
  if (!resultado.ok) return falha(resultado.error);

  revalidatePath("/pdv");
  revalidatePath("/pdv/terminais");
  return { ok: true, mensagem: "Terminal atualizado." };
}

interface FilialResumo {
  readonly id: string;
  readonly isHeadquarters: boolean;
  readonly isActive: boolean;
}

interface DepositoResumo {
  readonly id: string;
  readonly code: string;
  readonly branchId: string;
  readonly isActive: boolean;
}

const NOME_DO_CONSUMIDOR = "Consumidor final";

/**
 * O primeiro caixa da loja, num clique so, a partir da propria frente de caixa.
 *
 * Sem isto, quem clicava em "Caixa" numa instalacao nova lia "nenhum terminal
 * ativo" e tinha de descobrir sozinho tres cadastros em tres telas: o
 * terminal, o deposito dele e o consumidor padrao - sem o qual a primeira venda
 * e recusada ("informe o cliente"). Aqui os tres saem com o que a loja ja tem,
 * ou sao criados: a matriz (ou a unica filial), o primeiro deposito ativo dela
 * (ou um "Loja") e um "Consumidor final" reaproveitado se ja existir.
 *
 * Sao chamadas separadas a API, e cada uma confere permissao por conta propria:
 * esta acao nao concede nada que a pessoa nao pudesse fazer tela a tela. E e
 * seguro repetir depois de uma falha no meio - terminal, deposito e
 * consumidor que ja existem sao reaproveitados, e nao duplicados.
 */
export async function prepararCaixa(
  _anterior: EstadoDeFormulario,
  dados: FormData,
): Promise<EstadoDeFormulario> {
  const [terminais, filiais, depositos, preferencias] = await Promise.all([
    chamarApi<readonly { id: string; code: string; isActive: boolean }[]>("/pos/terminals"),
    chamarApi<readonly FilialResumo[]>("/companies/current/branches"),
    chamarApi<readonly DepositoResumo[]>("/inventory/warehouses"),
    chamarApi<{ defaultCustomerId: string | null }>("/pos/settings"),
  ]);
  if (!terminais.ok) return falha(terminais.error);
  if (!filiais.ok) return falha(filiais.error);
  if (!depositos.ok) return falha(depositos.error);
  if (!preferencias.ok) return falha(preferencias.error);

  // 1. O terminal: o que ja existe (ativo), ou um novo na matriz.
  let terminalId = terminais.data.find((t) => t.isActive)?.id ?? null;
  if (!terminalId) {
    const ativas = filiais.data.filter((f) => f.isActive);
    const filial = ativas.find((f) => f.isHeadquarters) ?? ativas[0];
    if (!filial) {
      return falhaLocal(
        "Nenhuma filial ativa nesta empresa. Cadastre uma em Configurações → Empresa.",
      );
    }
    // O deposito de onde a mercadoria do balcao sai. Uma instalacao nova nao
    // tem nenhum - e terminal sem deposito cadastra e nao vende -, entao cria
    // o "Loja" da matriz. Desativado nao conta: reativar um deposito antigo e
    // decisao de quem conhece o estoque, e nao desta tela.
    let depositoId = depositos.data.find((d) => d.isActive && d.branchId === filial.id)?.id ?? null;
    if (!depositoId) {
      const codigos = new Set(depositos.data.map((d) => d.code.toUpperCase()));
      let codigo = "LOJA";
      for (let i = 2; codigos.has(codigo); i += 1) codigo = `LOJA-${i}`;
      const criado = await chamarApi<{ id: string }>("/inventory/warehouses", {
        method: "POST",
        body: { branchId: filial.id, code: codigo, name: "Loja" },
      });
      if (!criado.ok) return falha(criado.error);
      depositoId = criado.data.id;
    }
    // O codigo e unico por filial, e um terminal desativado continua com o
    // dele: escolhe o primeiro CXnn que ninguem usa, em vez de tentar e errar.
    const usados = new Set(terminais.data.map((t) => t.code.toUpperCase()));
    let n = 1;
    while (usados.has(`CX${String(n).padStart(2, "0")}`)) n += 1;
    const criado = await chamarApi<{ id: string }>("/pos/terminals", {
      method: "POST",
      body: {
        branchId: filial.id,
        code: `CX${String(n).padStart(2, "0")}`,
        name: `Caixa ${n}`,
        warehouseId: depositoId,
      },
    });
    if (!criado.ok) return falha(criado.error);
    terminalId = criado.data.id;
  }

  // 2. O consumidor padrao, sem o qual a primeira venda sem cliente e recusada.
  if (!preferencias.data.defaultCustomerId) {
    const achados = await chamarApi<{ items: readonly { id: string; legalName: string }[] }>(
      `/registry/partners?role=customer&pageSize=50&q=${encodeURIComponent(NOME_DO_CONSUMIDOR)}`,
    );
    if (!achados.ok) return falha(achados.error);
    let consumidor =
      achados.data.items.find((p) => p.legalName.toLowerCase() === NOME_DO_CONSUMIDOR.toLowerCase())
        ?.id ?? null;
    if (!consumidor) {
      const criado = await chamarApi<{ id: string }>("/registry/partners", {
        method: "POST",
        body: {
          roles: ["customer"],
          personType: "individual",
          legalName: NOME_DO_CONSUMIDOR,
          icmsTaxpayer: "not_contributor",
          isActive: true,
          addresses: [],
          contacts: [],
        },
      });
      if (!criado.ok) return falha(criado.error);
      consumidor = criado.data.id;
    }
    const definido = await chamarApi("/pos/settings", {
      method: "PUT",
      body: { defaultCustomerId: consumidor },
    });
    if (!definido.ok) return falha(definido.error);
  }

  // 3. Abre o turno com o fundo de troco informado.
  const aberto = await chamarApi<{ id: string }>("/pos/sessions", {
    method: "POST",
    body: { terminalId, openingAmount: texto(dados, "openingAmount") || "0", notes: "" },
  });
  if (!aberto.ok) return falha(aberto.error);

  revalidatePath("/pdv");
  revalidatePath("/pdv/terminais");
  revalidatePath("/pdv/caixas");
  redirect(`/pdv?terminal=${terminalId}`);
}

function falhaLocal(mensagem: string): EstadoDeFormulario {
  return { ok: false, mensagem, traceId: TRACE_LOCAL };
}

/** Uma venda em espera, como a API devolve. */
export interface VendaEmEspera {
  readonly id: string;
  readonly label: string | null;
  readonly customerId: string | null;
  readonly customerName: string | null;
  readonly items: readonly { readonly codigo: string; readonly quantity: string }[];
  readonly createdAt: string;
}

export async function listarEmEspera(
  terminalId: string,
): Promise<{ ok: true; vendas: readonly VendaEmEspera[] } | { ok: false; mensagem: string }> {
  const resposta = await chamarApi<VendaEmEspera[]>(`/pos/terminals/${terminalId}/held-sales`);
  if (!resposta.ok) return { ok: false, mensagem: resposta.error.message };
  return { ok: true, vendas: resposta.data };
}

/**
 * Coloca a venda da tela em espera.
 *
 * Vao so os CODIGOS e as quantidades, como no fechamento do cupom: o preco e
 * resolvido de novo ao retomar, e um preco guardado seria um preco que ninguem
 * aprovou se o cadastro mudasse enquanto o cliente buscava a vela.
 */
export async function guardarEmEspera(
  terminalId: string,
  venda: {
    readonly label?: string;
    readonly customerId?: string;
    readonly customerName?: string;
    readonly items: readonly { codigo: string; quantity: string }[];
  },
): Promise<{ ok: true } | { ok: false; mensagem: string }> {
  if (venda.items.length === 0) {
    return { ok: false, mensagem: "Não há o que guardar: a venda está vazia." };
  }
  const resposta = await chamarApi(`/pos/terminals/${terminalId}/held-sales`, {
    method: "POST",
    body: {
      items: venda.items,
      ...(venda.label?.trim() ? { label: venda.label.trim() } : {}),
      ...(venda.customerId ? { customerId: venda.customerId } : {}),
      ...(venda.customerId && venda.customerName ? { customerName: venda.customerName } : {}),
    },
  });
  if (!resposta.ok) return { ok: false, mensagem: resposta.error.message };
  return { ok: true };
}

/** Retomar tira a venda da lista: dois caixas nao levam a mesma para a tela. */
export async function retomarEmEspera(
  id: string,
): Promise<{ ok: true; venda: VendaEmEspera } | { ok: false; mensagem: string }> {
  const resposta = await chamarApi<VendaEmEspera>(`/pos/held-sales/${id}/resume`, {
    method: "POST",
  });
  if (!resposta.ok) return { ok: false, mensagem: resposta.error.message };
  return { ok: true, venda: resposta.data };
}

/** A conta do cliente, para o Receber oferecer credito e crediario. */
export async function consultarConta(
  customerId: string,
): Promise<{ ok: true; conta: ContaDoCliente } | { ok: false; mensagem: string }> {
  const resposta = await chamarApi<ContaDoCliente>(`/pos/accounts/${customerId}`);
  if (!resposta.ok) return { ok: false, mensagem: resposta.error.message };
  return { ok: true, conta: resposta.data };
}

/** Um item devolvido na troca, como a tela manda. */
export interface ItemDevolvidoNaTela {
  readonly codigo: string;
  readonly quantity: string;
  readonly unitValue: string;
  readonly defective: boolean;
}

/**
 * A troca sem nada levado: o que voltou vira credito na loja do cliente.
 * Com algo levado, a troca vai junto do cupom (`fecharCupom` com `exchange`).
 */
export async function devolverParaCredito(
  sessionId: string,
  troca: {
    readonly customerId: string;
    readonly returned: readonly ItemDevolvidoNaTela[];
    readonly notes?: string;
  },
): Promise<
  { ok: true; credito: string; saldo: string } | { ok: false; mensagem: string; traceId?: string }
> {
  const resposta = await chamarApi<{ credito: string; saldo: string }>(
    `/pos/sessions/${sessionId}/exchanges`,
    {
      method: "POST",
      body: {
        customerId: troca.customerId,
        returned: troca.returned,
        ...(troca.notes?.trim() ? { notes: troca.notes.trim() } : {}),
      },
    },
  );
  if (!resposta.ok) return { ok: false, mensagem: resposta.error.message };
  revalidatePath("/pdv");
  return { ok: true, credito: resposta.data.credito, saldo: resposta.data.saldo };
}

/** O cliente pagando o crediario no caixa. Em dinheiro, entra na gaveta. */
export async function receberCrediario(
  sessionId: string,
  recebimento: { readonly customerId: string; readonly amount: string; readonly method: string },
): Promise<{ ok: true; conta: ContaDoCliente } | { ok: false; mensagem: string }> {
  const resposta = await chamarApi<ContaDoCliente>(`/pos/sessions/${sessionId}/account-receipts`, {
    method: "POST",
    body: recebimento,
  });
  if (!resposta.ok) return { ok: false, mensagem: resposta.error.message };
  revalidatePath("/pdv");
  revalidatePath(`/pdv/caixas/${sessionId}`);
  return { ok: true, conta: resposta.data };
}

export async function definirLimiteDaConta(
  _anterior: EstadoDeFormulario,
  dados: FormData,
): Promise<EstadoDeFormulario> {
  const customerId = texto(dados, "customerId");
  const resultado = await chamarApi(`/pos/accounts/${customerId}/limit`, {
    method: "PUT",
    body: { creditLimit: texto(dados, "creditLimit").replace(",", ".") || "0" },
  });
  if (!resultado.ok) return falha(resultado.error);
  revalidatePath("/pdv/contas");
  revalidatePath(`/pdv/contas/${customerId}`);
  return { ok: true, mensagem: "Limite do crediário salvo." };
}

export async function acertarConta(
  _anterior: EstadoDeFormulario,
  dados: FormData,
): Promise<EstadoDeFormulario> {
  const customerId = texto(dados, "customerId");
  const sentido = texto(dados, "sentido");
  const valor = texto(dados, "amount").replace(",", ".");
  const resultado = await chamarApi(`/pos/accounts/${customerId}/adjustments`, {
    method: "POST",
    body: { amount: sentido === "divida" ? `-${valor}` : valor, reason: texto(dados, "reason") },
  });
  if (!resultado.ok) return falha(resultado.error);
  revalidatePath("/pdv/contas");
  revalidatePath(`/pdv/contas/${customerId}`);
  return { ok: true, mensagem: "Acerto registrado." };
}

/** Um orcamento em aberto, na lista do caixa. */
export interface OrcamentoNaLista {
  readonly id: string;
  readonly numero: string;
  readonly cliente: string;
  readonly total: string;
  readonly emitidoEm: string;
}

/** O orcamento para puxar: itens pelo codigo, com os descontos combinados. */
export interface OrcamentoParaPuxar {
  readonly id: string;
  readonly numero: string;
  readonly customerId: string;
  readonly cliente: string;
  readonly discount: string;
  readonly itens: readonly {
    readonly codigo: string | null;
    readonly description: string;
    readonly quantity: string;
    readonly discount: string;
  }[];
}

export async function listarOrcamentos(): Promise<
  | { ok: true; orcamentos: readonly OrcamentoNaLista[]; total: number }
  | { ok: false; mensagem: string }
> {
  const resposta = await chamarApi<{ itens: OrcamentoNaLista[]; total: number }>("/pos/quotes");
  if (!resposta.ok) return { ok: false, mensagem: resposta.error.message };
  return { ok: true, orcamentos: resposta.data.itens, total: resposta.data.total };
}

export async function puxarOrcamento(
  id: string,
): Promise<{ ok: true; orcamento: OrcamentoParaPuxar } | { ok: false; mensagem: string }> {
  const resposta = await chamarApi<OrcamentoParaPuxar>(`/pos/quotes/${id}`);
  if (!resposta.ok) return { ok: false, mensagem: resposta.error.message };
  return { ok: true, orcamento: resposta.data };
}
