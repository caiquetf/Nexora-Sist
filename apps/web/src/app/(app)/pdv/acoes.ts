"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { chamarApi, falha, TRACE_LOCAL, type EstadoDeFormulario } from "../../../lib/acoes";
import type { ProdutoNoBalcao } from "./tipos";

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
  },
): Promise<{ ok: true; cupom: CupomRegistrado } | EstadoDeFormulario> {
  if (cupom.items.length === 0) {
    return { ok: false, mensagem: "Um cupom sem itens não é uma venda.", traceId: TRACE_LOCAL };
  }
  // Sem forma de pagamento so com o premio: e a compra que ele pode cobrir
  // inteira. Com total acima de zero, a API recusa e diz o total.
  if (cupom.payments.length === 0 && !cupom.useLoyaltyReward) {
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
