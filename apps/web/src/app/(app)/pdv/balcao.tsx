"use client";

import { useEffect, useRef, useState, useTransition, type ReactNode } from "react";
import { Aviso, Button, Field, Janela } from "../../../ui";
import { TRACE_LOCAL, type EstadoDeFormulario } from "../../../lib/formulario";
import {
  descontoDaLinhaEmCentavos,
  dinheiro,
  quantidadeLegivel,
  FORMAS_COMUNS,
  FORMAS_EM_ESPECIE,
  ROTULO_DA_FORMA,
  type ContaDoCliente,
  type DescontoDePagamento,
  type ProdutoNoBalcao,
} from "./tipos";
import type { CupomRegistrado } from "./acoes";
import {
  ClienteDoCupom,
  type BuscarClientes,
  type ClienteIdentificado,
  type ConsultarCartao,
} from "./cliente";
import { ConfirmarEspera, ListaDeEspera, type AcoesDeEspera } from "./espera";
import type { VendaEmEspera } from "./acoes";
import { JanelaDeTroca, creditoEmCentavos, type DevolvidoNaTela } from "./troca";
import { ReceberCrediarioNoCaixa, saldoLegivel, type AcoesDaConta } from "./conta";
import { ListaDeOrcamentos, type AcoesDeOrcamento } from "./orcamentos";
import type { OrcamentoNaLista } from "./acoes";

type Consulta = (
  codigo: string,
) => Promise<{ ok: true; produto: ProdutoNoBalcao } | { ok: false; mensagem: string }>;

type Fechar = (
  sessionId: string,
  cupom: {
    readonly items: readonly { codigo: string; quantity: string; discount?: string }[];
    readonly payments: readonly { method: string; amount: string; authorization?: string }[];
    readonly paymentDiscount?: boolean;
    readonly customerId?: string;
    readonly useLoyaltyReward?: boolean;
    readonly discount?: string;
    readonly quoteId?: string;
    readonly exchange?: {
      readonly returned: readonly {
        codigo: string;
        quantity: string;
        unitValue: string;
        defective: boolean;
      }[];
      readonly notes?: string;
    };
  },
) => Promise<{ ok: true; cupom: CupomRegistrado } | EstadoDeFormulario>;

interface LinhaDoCupom {
  readonly chave: string;
  readonly codigo: string;
  readonly produto: ProdutoNoBalcao;
  readonly quantity: string;
  /** O desconto da linha combinado no orcamento puxado, em reais. */
  readonly desconto?: string;
}

interface LinhaDePagamento {
  readonly chave: string;
  readonly method: string;
  readonly amount: string;
}

let sequencia = 0;
function proximaChave(): string {
  sequencia += 1;
  return `l-${sequencia}`;
}

/**
 * Centavos como inteiro, para a PRÉVIA da tela.
 *
 * `number` com ponto flutuante somaria 0,1 + 0,2 e daria 0,30000000000000004;
 * em centavos inteiros o erro não existe. E é só prévia: o total que vale é o
 * que a API devolve no cupom, calculado com `decimal6` sobre os preços do
 * catálogo.
 */
function centavos(valor: string): number {
  const numero = Number.parseFloat(valor);
  return Number.isFinite(numero) ? Math.round(numero * 100) : 0;
}

function deCentavos(valor: number): string {
  return (valor / 100).toFixed(2);
}

/**
 * A frente de caixa.
 *
 * O cupom mora no ESTADO desta tela até ser fechado: bipar item já ida ao
 * servidor - só para resolver o código -, mas somar ao cupom, corrigir a
 * quantidade e remover linha não podem depender da rede, porque a fila espera.
 *
 * O que a tela calcula é uma PRÉVIA. Os preços vêm do catálogo no servidor, e
 * o total que vale é o que a API devolve: um total calculado aqui seria um
 * desconto que ninguém aprovou, e código de navegador é inspecionável.
 */
export function Balcao({
  sessionId,
  moeda,
  consultarProduto,
  fecharCupom,
  descontoDePagamento = null,
  buscarClientes,
  consultarCartao,
  gaveta,
  fechamento,
  espera,
  monitor,
  conta,
  orcamentos,
}: {
  readonly sessionId: string;
  readonly moeda: string;
  readonly consultarProduto: Consulta;
  readonly fecharCupom: Fechar;
  /** A regra da loja ("no Pix ou no dinheiro, 10%"); null, o caixa nao oferece. */
  readonly descontoDePagamento?: DescontoDePagamento | null;
  /** Identificar o cliente (cartao fidelidade). Ausentes, o caixa nao oferece. */
  readonly buscarClientes?: BuscarClientes;
  readonly consultarCartao?: ConsultarCartao;
  /** Sangria e suprimento: abre numa janela (F9). Ausente, sem permissao. */
  readonly gaveta?: ReactNode;
  /** Fechamento do turno: abre numa janela (F10). Ausente, sem permissao. */
  readonly fechamento?: ReactNode;
  /** Vendas em espera (F4 guarda, F6 lista). Ausente, o caixa nao oferece. */
  readonly espera?: AcoesDeEspera;
  /** O monitor do turno (F8). Ausente, sem permissao de ver o turno. */
  readonly monitor?: ReactNode;
  /** Troca (F7), credito na loja e crediario. Ausente, o caixa nao oferece. */
  readonly conta?: AcoesDaConta;
  /** Puxar orcamento para o caixa. Ausente, o caixa nao oferece. */
  readonly orcamentos?: AcoesDeOrcamento;
}) {
  const [comDesconto, setComDesconto] = useState(false);
  const [cliente, setCliente] = useState<ClienteIdentificado | null>(null);
  const [usarPremio, setUsarPremio] = useState(false);
  const [linhas, setLinhas] = useState<readonly LinhaDoCupom[]>([]);
  const [pagamentos, setPagamentos] = useState<readonly LinhaDePagamento[]>([]);
  const [estado, setEstado] = useState<EstadoDeFormulario>({ ok: false });
  const [cupom, setCupom] = useState<CupomRegistrado | null>(null);
  const [ocupado, iniciar] = useTransition();
  const campoDoCodigo = useRef<HTMLInputElement>(null);
  const [janela, setJanela] = useState<
    | null
    | "receber"
    | "cancelar"
    | "gaveta"
    | "fechar"
    | "guardar"
    | "espera"
    | "monitor"
    | "troca"
    | "crediario"
    | "orcamentos"
  >(null);
  /** O orcamento na tela: a venda o encerra, e o desconto dele vem junto. */
  const [orcamento, setOrcamento] = useState<{
    id: string;
    numero: string;
    descontoGeral: string;
  } | null>(null);
  const [listaDeOrcamentos, setListaDeOrcamentos] = useState<{
    orcamentos: readonly OrcamentoNaLista[];
    total: number;
  }>({ orcamentos: [], total: 0 });
  const [carregandoOrcamentos, setCarregandoOrcamentos] = useState(false);
  const [erroDosOrcamentos, setErroDosOrcamentos] = useState<string | null>(null);
  const [devolvidos, setDevolvidos] = useState<readonly DevolvidoNaTela[]>([]);
  const [notasDaTroca, setNotasDaTroca] = useState("");
  const [contaDoCliente, setContaDoCliente] = useState<ContaDoCliente | null>(null);
  const [emEspera, setEmEspera] = useState<readonly VendaEmEspera[]>([]);
  const [carregandoEspera, setCarregandoEspera] = useState(false);
  const [erroDaEspera, setErroDaEspera] = useState<string | null>(null);
  const [chaveDoUltimo, setChaveDoUltimo] = useState<string | null>(null);

  // `|| 0` na quantidade, como na linha: "1,5" digitado com vírgula vira `NaN`,
  // e `NaN` contamina o total, a falta e o troco de uma vez — a tela mostraria
  // "NaN" nos três e preencheria a primeira forma de pagamento com ele.
  const bruto = linhas.reduce(
    (soma, l) =>
      soma + Math.round(centavos(l.produto.salePrice ?? "0") * (Number(l.quantity) || 0)),
    0,
  );
  const cartao = cliente?.cartao ?? null;
  // O premio antes do desconto de pagamento, como na API: os 10% valem sobre o
  // que o cliente PAGA, e nao sobre a parte paga com o premio.
  const premio =
    usarPremio && cartao?.premioDisponivel
      ? Math.min(centavos(cartao.programa.rewardAmount), bruto)
      : 0;
  const percentual = descontoDePagamento ? Number(descontoDePagamento.percentual) : 0;
  const desconto =
    comDesconto && descontoDePagamento
      ? linhas.reduce((soma, l) => {
          const quantidade = Number(l.quantity) || 0;
          const linha = Math.round(centavos(l.produto.salePrice ?? "0") * quantidade);
          // A parte da linha no premio, para CIMA, como na API.
          const parte = bruto > 0 ? Math.ceil((premio * linha) / bruto) : 0;
          return (
            soma + descontoDaLinhaEmCentavos(linha, quantidade, percentual, l.produto.teto, parte)
          );
        }, 0)
      : 0;
  // Os descontos combinados no orcamento puxado: o da linha e o geral, como o
  // servidor os aplica. Com eles na tela, o premio e o desconto de pagamento
  // nao sao oferecidos - o orcamento ja e o preco negociado, e somar regras
  // daria um total que a previa nao saberia reproduzir.
  const descontoDasLinhas = linhas.reduce((soma, l) => soma + centavos(l.desconto ?? "0"), 0);
  const descontoGeral = orcamento ? centavos(orcamento.descontoGeral) : 0;
  const orcamentoComDesconto = descontoDasLinhas + descontoGeral > 0;
  const total = bruto - premio - desconto - descontoDasLinhas - descontoGeral;
  // Os selos que esta compra da: so com cliente, programa ligado e SEM desconto
  // de pagamento (o cliente escolhe um dos dois).
  const passo = cartao?.programa.isActive ? centavos(cartao.programa.stepAmount) : 0;
  const selosDaCompra = !comDesconto && passo > 0 ? Math.floor(total / passo) : 0;
  // Forma fora da regra com o desconto ligado: a API recusaria. Avisar aqui,
  // antes do clique, poupa o cliente de esperar uma recusa.
  const formaFora =
    comDesconto && descontoDePagamento
      ? pagamentos.find((p) => !descontoDePagamento.formas.includes(p.method))
      : undefined;
  const formasDaRegra = descontoDePagamento
    ? descontoDePagamento.formas.map((f) => ROTULO_DA_FORMA[f] ?? f).join(" ou ")
    : "";
  // O credito da troca paga primeiro, ate o total, como no servidor; o que
  // sobra vira credito na loja do cliente.
  const creditoDaTroca = creditoEmCentavos(devolvidos);
  const abatidoDaTroca = Math.min(creditoDaTroca, Math.max(total, 0));
  const aPagar = total - abatidoDaTroca;
  const pago = pagamentos.reduce((soma, p) => soma + centavos(p.amount), 0);
  const emDinheiro = pagamentos
    .filter((p) => FORMAS_EM_ESPECIE.includes(p.method))
    .reduce((soma, p) => soma + centavos(p.amount), 0);
  const falta = Math.max(0, aPagar - pago);
  // O troco só sai do dinheiro: cartão e pix não devolvem troco, e aceitá-lo
  // aqui produziria uma sangria silenciosa que não aparece em movimento nenhum.
  const troco = Math.max(0, Math.min(pago - aPagar, emDinheiro));

  // Credito na loja e crediario so aparecem como forma quando o cliente os
  // tem: oferecer sem saldo seria oferecer uma recusa. A forma ja escolhida
  // fica na lista de todo jeito - um select sem o valor atual aparece vazio.
  const formasOferecidas = [
    ...FORMAS_COMUNS,
    ...(contaDoCliente && Number(contaDoCliente.creditoDisponivel) > 0 ? ["store_credit"] : []),
    ...(contaDoCliente && Number(contaDoCliente.crediarioDisponivel) > 0 ? ["account"] : []),
  ];

  // A conta e lida ao identificar o cliente: e ela que diz se ha credito.
  const consultarConta = conta?.consultar;
  const idDoCliente = cliente?.id ?? null;
  useEffect(() => {
    if (!idDoCliente || !consultarConta) {
      setContaDoCliente(null);
      return;
    }
    let vivo = true;
    void consultarConta(idDoCliente).then((r) => {
      if (vivo) setContaDoCliente(r.ok ? r.conta : null);
    });
    return () => {
      vivo = false;
    };
  }, [idDoCliente, consultarConta]);

  // O ultimo bipado, para a faixa grande; removido, vale o ultimo da lista.
  const ultimo = linhas.find((l) => l.chave === chaveDoUltimo) ?? linhas[linhas.length - 1];

  function abrirReceber(): void {
    if (linhas.length === 0) return;
    // A primeira forma ja vem com o que falta: no balcao o caso comum e uma
    // forma so, e o operador so confirma. Nada a pagar (o premio ou a troca
    // cobriram tudo) nao pede forma nenhuma.
    setPagamentos((atual) =>
      atual.length > 0 || aPagar <= 0
        ? atual
        : [{ chave: proximaChave(), method: "cash", amount: deCentavos(aPagar) }],
    );
    setJanela("receber");
  }

  // A lista e lida ao abrir a tela e depois de cada guardar/retomar: o contador
  // no botao e o que lembra o operador de que ha cliente esperando.
  const listarEspera = espera?.listar;
  const terminalDaEspera = espera?.terminalId;
  const recarregarEspera = useRef<() => Promise<void>>(async () => undefined);
  recarregarEspera.current = async () => {
    if (!listarEspera || !terminalDaEspera) return;
    const r = await listarEspera(terminalDaEspera);
    if (r.ok) {
      setEmEspera(r.vendas);
      setErroDaEspera(null);
    } else {
      setErroDaEspera(r.mensagem);
    }
  };
  useEffect(() => {
    void recarregarEspera.current();
  }, [terminalDaEspera]);

  function abrirListaDeEspera(): void {
    setJanela("espera");
    setCarregandoEspera(true);
    void recarregarEspera.current().finally(() => setCarregandoEspera(false));
  }

  function colocarEmEspera(rotulo: string): void {
    if (!espera || linhas.length === 0) return;
    iniciar(async () => {
      const r = await espera.guardar(espera.terminalId, {
        items: linhas.map((l) => ({ codigo: l.codigo, quantity: l.quantity })),
        ...(rotulo.trim() ? { label: rotulo.trim() } : {}),
        ...(cliente ? { customerId: cliente.id, customerName: cliente.nome } : {}),
      });
      if (!r.ok) {
        setJanela(null);
        setEstado({ ok: false, mensagem: r.mensagem, traceId: TRACE_LOCAL });
        return;
      }
      cancelarVenda();
      setEstado({ ok: true, mensagem: "Venda colocada em espera. O caixa está livre." });
      await recarregarEspera.current();
      campoDoCodigo.current?.focus();
    });
  }

  /**
   * Retomar: a API devolve os CODIGOS, e cada um e resolvido de novo no
   * catalogo, como numa bipada - com o preco de agora. O que nao voltar
   * (produto removido, sem preco) e dito pelo nome do codigo, e o resto entra:
   * perder a venda inteira por um item seria pior do que rebipar um.
   */
  function retomar(venda: VendaEmEspera): void {
    if (!espera || linhas.length > 0) return;
    iniciar(async () => {
      const r = await espera.retomar(venda.id);
      if (!r.ok) {
        setErroDaEspera(r.mensagem);
        await recarregarEspera.current();
        return;
      }
      const novas: LinhaDoCupom[] = [];
      const perdidos: string[] = [];
      for (const item of r.venda.items) {
        const achado = await consultarProduto(item.codigo);
        if (!achado.ok || !achado.produto.salePrice) {
          perdidos.push(item.codigo);
          continue;
        }
        novas.push({
          chave: proximaChave(),
          codigo: item.codigo,
          produto: achado.produto,
          quantity: item.quantity,
        });
      }
      if (r.venda.customerId) {
        const cartao = consultarCartao ? await consultarCartao(r.venda.customerId) : null;
        setCliente({
          id: r.venda.customerId,
          nome: r.venda.customerName ?? "Cliente",
          cartao: cartao?.ok ? cartao.cartao : null,
        });
      }
      setLinhas(novas);
      setChaveDoUltimo(novas[novas.length - 1]?.chave ?? null);
      setJanela(null);
      setEstado(
        perdidos.length > 0
          ? {
              ok: false,
              mensagem: `Venda retomada, mas ${perdidos.length === 1 ? "o código" : "os códigos"} ${perdidos.join(", ")} não ${perdidos.length === 1 ? "voltou" : "voltaram"}: o produto saiu do cadastro ou está sem preço. Bipe de novo se for o caso.`,
              traceId: TRACE_LOCAL,
            }
          : { ok: true, mensagem: "Venda retomada." },
      );
      await recarregarEspera.current();
      campoDoCodigo.current?.focus();
    });
  }

  function cancelarVenda(): void {
    setLinhas([]);
    setPagamentos([]);
    setComDesconto(false);
    setCliente(null);
    setUsarPremio(false);
    setChaveDoUltimo(null);
    setDevolvidos([]);
    setNotasDaTroca("");
    setOrcamento(null);
    setEstado({ ok: false });
    setJanela(null);
  }

  function abrirOrcamentos(): void {
    if (!orcamentos) return;
    setJanela("orcamentos");
    setCarregandoOrcamentos(true);
    void orcamentos
      .listar()
      .then((r) => {
        if (r.ok) {
          setListaDeOrcamentos({ orcamentos: r.orcamentos, total: r.total });
          setErroDosOrcamentos(null);
        } else {
          setErroDosOrcamentos(r.mensagem);
        }
      })
      .finally(() => setCarregandoOrcamentos(false));
  }

  /**
   * Puxar: como retomar a espera - cada codigo resolvido de novo no catalogo,
   * com o preco de agora, e o desconto combinado no orcamento junto da linha.
   * O que nao voltar e dito pelo nome; o resto entra.
   */
  function puxar(id: string): void {
    if (!orcamentos || linhas.length > 0) return;
    iniciar(async () => {
      const r = await orcamentos.puxar(id);
      if (!r.ok) {
        setErroDosOrcamentos(r.mensagem);
        return;
      }
      const novas: LinhaDoCupom[] = [];
      const perdidos: string[] = [];
      for (const item of r.orcamento.itens) {
        const achado = item.codigo ? await consultarProduto(item.codigo) : null;
        if (!achado || !achado.ok || !achado.produto.salePrice || !item.codigo) {
          perdidos.push(item.description);
          continue;
        }
        novas.push({
          chave: proximaChave(),
          codigo: item.codigo,
          produto: achado.produto,
          quantity: String(Number(item.quantity)),
          ...(Number(item.discount) > 0 ? { desconto: item.discount } : {}),
        });
      }
      const cartao = consultarCartao ? await consultarCartao(r.orcamento.customerId) : null;
      setCliente({
        id: r.orcamento.customerId,
        nome: r.orcamento.cliente,
        cartao: cartao?.ok ? cartao.cartao : null,
      });
      setLinhas(novas);
      setChaveDoUltimo(novas[novas.length - 1]?.chave ?? null);
      setOrcamento({
        id: r.orcamento.id,
        numero: r.orcamento.numero,
        descontoGeral: r.orcamento.discount,
      });
      setJanela(null);
      setEstado(
        perdidos.length > 0
          ? {
              ok: false,
              mensagem: `Orçamento ${r.orcamento.numero} na tela, mas ${perdidos.join(", ")} não ${perdidos.length === 1 ? "voltou" : "voltaram"}: o produto saiu do cadastro ou está sem preço.`,
              traceId: TRACE_LOCAL,
            }
          : {
              ok: true,
              mensagem: `Orçamento ${r.orcamento.numero} na tela. Os preços são os de agora.`,
            },
      );
      campoDoCodigo.current?.focus();
    });
  }

  function escolherCliente(escolhido: ClienteIdentificado | null): void {
    setCliente(escolhido);
    setUsarPremio(false);
    setPagamentos([]);
  }

  function itensDevolvidos() {
    return devolvidos.map((d) => ({
      codigo: d.codigo,
      quantity: d.quantity,
      unitValue: d.unitValue,
      defective: d.defective,
    }));
  }

  /** A troca sem nada levado: tudo o que voltou vira credito na loja. */
  function guardarCredito(): void {
    if (!conta || !cliente || devolvidos.length === 0) return;
    const nome = cliente.nome;
    iniciar(async () => {
      const r = await conta.devolverParaCredito(sessionId, {
        customerId: cliente.id,
        returned: itensDevolvidos(),
        ...(notasDaTroca.trim() ? { notes: notasDaTroca.trim() } : {}),
      });
      if (!r.ok) {
        setEstado({ ok: false, mensagem: r.mensagem, traceId: r.traceId ?? TRACE_LOCAL });
        setJanela(null);
        return;
      }
      cancelarVenda();
      setEstado({
        ok: true,
        mensagem: `Troca registrada: ${dinheiro(r.credito, moeda)} de crédito na loja para ${nome}. Saldo agora: ${dinheiro(r.saldo, moeda)}.`,
      });
      campoDoCodigo.current?.focus();
    });
  }

  // As teclas de funcao valem na tela inteira, e nao so no campo do codigo: o
  // operador aperta F2 de onde estiver. Com uma janela aberta, quem manda e
  // ela (o Esc fecha), e as teclas param - F2 dentro do Receber nao reabre nada.
  const teclas = useRef<(e: KeyboardEvent) => void>(() => undefined);
  teclas.current = (e) => {
    if (janela) return;
    const acoes: Record<string, (() => void) | undefined> = {
      F2: linhas.length > 0 ? abrirReceber : undefined,
      F3: linhas.length > 0 ? () => setJanela("cancelar") : undefined,
      // A troca nao vai para a espera: a devolucao so existe na tela.
      F4:
        espera && linhas.length > 0 && devolvidos.length === 0 && !orcamento
          ? () => setJanela("guardar")
          : undefined,
      F6: espera ? abrirListaDeEspera : undefined,
      F7: conta ? () => setJanela("troca") : undefined,
      F8: monitor ? () => setJanela("monitor") : undefined,
      F9: gaveta ? () => setJanela("gaveta") : undefined,
      F10: fechamento ? () => setJanela("fechar") : undefined,
    };
    const acao = acoes[e.key];
    if (!acao) return;
    // O navegador usa F3 (buscar), F7 (cursor) e F10 (menu): sem isto, abririam junto.
    e.preventDefault();
    acao();
  };
  useEffect(() => {
    const ouvir = (e: KeyboardEvent) => teclas.current(e);
    window.addEventListener("keydown", ouvir);
    return () => window.removeEventListener("keydown", ouvir);
  }, []);

  function bipar(codigo: string): void {
    const limpo = codigo.trim();
    if (!limpo) return;
    iniciar(async () => {
      const achado = await consultarProduto(limpo);
      if (!achado.ok) {
        setEstado({ ok: false, mensagem: achado.mensagem, traceId: TRACE_LOCAL });
        return;
      }
      if (!achado.produto.salePrice) {
        setEstado({
          ok: false,
          mensagem: `${achado.produto.sku} não tem preço de venda.`,
          traceId: TRACE_LOCAL,
        });
        return;
      }
      setEstado({ ok: false });
      setLinhas((atual) => {
        // Bipar o mesmo item de novo SOMA na linha existente, em vez de criar
        // outra: é o que o operador espera ao passar três garrafas iguais, e um
        // cupom com três linhas de "1" é mais difícil de conferir com o cliente.
        const existente = atual.findIndex(
          (l) => l.produto.id === achado.produto.id && achado.produto.casasDaUnidade === 0,
        );
        if (existente >= 0) {
          const linha = atual[existente]!;
          const somada = { ...linha, quantity: String(Number(linha.quantity) + 1) };
          setChaveDoUltimo(linha.chave);
          return atual.map((l, i) => (i === existente ? somada : l));
        }
        const chave = proximaChave();
        setChaveDoUltimo(chave);
        return [
          ...atual,
          {
            chave,
            codigo: limpo,
            produto: achado.produto,
            // Unidade fracionável começa em branco: o operador pesa e digita.
            quantity: achado.produto.casasDaUnidade === 0 ? "1" : "",
          },
        ];
      });
      campoDoCodigo.current?.focus();
    });
  }

  function finalizar(): void {
    setEstado({ ok: false });
    iniciar(async () => {
      const resposta = await fecharCupom(sessionId, {
        items: linhas.map((l) => ({
          codigo: l.codigo,
          quantity: l.quantity,
          ...(l.desconto ? { discount: l.desconto } : {}),
        })),
        payments: pagamentos.map((p) => ({ method: p.method, amount: p.amount })),
        ...(comDesconto ? { paymentDiscount: true } : {}),
        ...(cliente ? { customerId: cliente.id } : {}),
        ...(premio > 0 ? { useLoyaltyReward: true } : {}),
        ...(orcamento ? { quoteId: orcamento.id } : {}),
        ...(descontoGeral > 0 ? { discount: deCentavos(descontoGeral) } : {}),
        ...(devolvidos.length > 0
          ? {
              exchange: {
                returned: itensDevolvidos(),
                ...(notasDaTroca.trim() ? { notes: notasDaTroca.trim() } : {}),
              },
            }
          : {}),
      });
      if (!("cupom" in resposta)) {
        setEstado(resposta);
        return;
      }
      setCupom(resposta.cupom);
      setJanela(null);
      setChaveDoUltimo(null);
      setLinhas([]);
      setPagamentos([]);
      setComDesconto(false);
      setCliente(null);
      setUsarPremio(false);
      setDevolvidos([]);
      setNotasDaTroca("");
      setOrcamento(null);
      const sobra = resposta.cupom.troca ? Number(resposta.cupom.troca.sobra) : 0;
      setEstado({
        ok: true,
        mensagem:
          sobra > 0
            ? `Venda ${resposta.cupom.numero} registrada. Sobraram ${dinheiro(resposta.cupom.troca!.sobra, moeda)} da troca como crédito na loja.`
            : `Venda ${resposta.cupom.numero} registrada.`,
      });
    });
  }

  return (
    <div className="flex flex-col gap-3">
      {/* As teclas do balcao, como no sistema que a loja ja usa: a mao que
          segura o leitor nao larga ele para procurar botao com o mouse. */}
      <div role="toolbar" aria-label="Ações do caixa" className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          onClick={abrirReceber}
          disabled={linhas.length === 0}
          aria-keyshortcuts="F2"
        >
          Receber <Tecla>F2</Tecla>
        </Button>
        <Button
          type="button"
          variant="secondary"
          onClick={() => setJanela("cancelar")}
          disabled={linhas.length === 0}
          aria-keyshortcuts="F3"
        >
          Cancelar venda <Tecla>F3</Tecla>
        </Button>
        {espera ? (
          <>
            <Button
              type="button"
              variant="secondary"
              onClick={() => setJanela("guardar")}
              disabled={linhas.length === 0 || devolvidos.length > 0 || orcamento !== null}
              aria-keyshortcuts="F4"
            >
              Colocar em espera <Tecla>F4</Tecla>
            </Button>
            <Button
              type="button"
              variant="secondary"
              onClick={abrirListaDeEspera}
              aria-keyshortcuts="F6"
            >
              Em espera{emEspera.length > 0 ? ` (${emEspera.length})` : ""} <Tecla>F6</Tecla>
            </Button>
          </>
        ) : null}
        {conta ? (
          <Button
            type="button"
            variant="secondary"
            onClick={() => setJanela("troca")}
            aria-keyshortcuts="F7"
          >
            {devolvidos.length > 0 ? `Troca (${devolvidos.length})` : "Troca"} <Tecla>F7</Tecla>
          </Button>
        ) : null}
        {orcamentos ? (
          <Button type="button" variant="secondary" onClick={abrirOrcamentos}>
            Orçamentos
          </Button>
        ) : null}
        {conta?.receber && buscarClientes ? (
          <Button type="button" variant="secondary" onClick={() => setJanela("crediario")}>
            Receber crediário
          </Button>
        ) : null}
        {monitor ? (
          <Button
            type="button"
            variant="secondary"
            onClick={() => setJanela("monitor")}
            aria-keyshortcuts="F8"
          >
            Monitor de vendas <Tecla>F8</Tecla>
          </Button>
        ) : null}
        {gaveta ? (
          <Button
            type="button"
            variant="secondary"
            onClick={() => setJanela("gaveta")}
            aria-keyshortcuts="F9"
          >
            Movimentações <Tecla>F9</Tecla>
          </Button>
        ) : null}
        {fechamento ? (
          <Button
            type="button"
            variant="secondary"
            onClick={() => setJanela("fechar")}
            aria-keyshortcuts="F10"
          >
            Fechar caixa <Tecla>F10</Tecla>
          </Button>
        ) : null}
      </div>

      {/* Com o Receber aberto, quem fala e o aviso de dentro da janela: os dois
          juntos leriam a mesma recusa duas vezes no leitor de tela. */}
      {janela === "receber" ? null : <Aviso estado={estado} />}

      {cupom ? <Cupom cupom={cupom} moeda={moeda} aoFechar={() => setCupom(null)} /> : null}

      {/* A faixa do produto: o ultimo bipado, grande, para o operador conferir
          sem procurar na lista - e o total, que o cliente pergunta. */}
      <section
        aria-label="Último produto e total"
        className="grid gap-3 rounded-xl bg-primary p-4 text-primary-foreground sm:grid-cols-[1fr_auto]"
      >
        <div className="min-w-0">
          <p className="text-xs font-semibold tracking-wide uppercase opacity-80">
            {orcamento ? `Produto · orçamento ${orcamento.numero}` : "Produto"}
          </p>
          <p className="truncate text-2xl font-bold lg:text-3xl">
            {ultimo ? ultimo.produto.name : "Caixa livre"}
          </p>
          {ultimo ? (
            <p className="text-sm opacity-90">
              {quantidadeLegivel(ultimo.quantity || "0")} {ultimo.produto.unitCode} ×{" "}
              {dinheiro(ultimo.produto.salePrice, moeda)}
            </p>
          ) : (
            <p className="text-sm opacity-90">Bipe o primeiro produto.</p>
          )}
        </div>
        <div className="sm:text-right">
          <p className="text-xs font-semibold tracking-wide uppercase opacity-80">Total</p>
          <p className="text-3xl font-bold tabular-nums lg:text-4xl" aria-label="Total da compra">
            {dinheiro(deCentavos(total), moeda)}
          </p>
          {creditoDaTroca > 0 ? (
            <p className="text-sm opacity-90" aria-label="Crédito da troca na faixa">
              Troca: − {dinheiro(deCentavos(abatidoDaTroca), moeda)} · a pagar{" "}
              {dinheiro(deCentavos(aPagar), moeda)}
            </p>
          ) : null}
        </div>
      </section>

      <form
        className="flex items-end gap-3"
        onSubmit={(evento) => {
          evento.preventDefault();
          const campo = campoDoCodigo.current;
          if (!campo) return;
          bipar(campo.value);
          campo.value = "";
        }}
      >
        <div className="min-w-0 flex-1">
          <Field label="Código de barras ou SKU">
            {(controle) => (
              <input
                {...controle}
                ref={campoDoCodigo}
                name="codigo"
                autoComplete="off"
                placeholder="Bipe o produto ou digite o código e tecle Enter"
                // O foco volta para cá depois de cada bipada: no balcão a mão
                // que segura o leitor não é a que aponta o cursor.
                autoFocus
                className="min-h-12 w-full rounded-md border border-border-control bg-surface px-3 font-mono text-lg"
              />
            )}
          </Field>
        </div>
        <Button type="submit" disabled={ocupado}>
          Adicionar
        </Button>
      </form>

      <section aria-label="Itens da venda" className="rounded-xl border border-border bg-surface">
        {linhas.length === 0 ? (
          <p className="p-6 text-center text-sm text-text-muted">Nenhum item nesta venda.</p>
        ) : (
          <ul className="divide-y divide-border">
            {linhas.map((linha, i) => (
              <li
                key={linha.chave}
                className={`flex flex-wrap items-center gap-3 px-3 py-2 ${
                  linha.chave === ultimo?.chave ? "bg-primary-subtle/20" : ""
                }`}
              >
                <span className="w-6 text-right text-sm text-text-muted tabular-nums">{i + 1}</span>
                <span className="min-w-0 flex-1">
                  <span className="block font-medium">{linha.produto.name}</span>
                  <span className="block font-mono text-xs text-text-muted">
                    {linha.produto.sku} · {dinheiro(linha.produto.salePrice, moeda)} /{" "}
                    {linha.produto.unitCode}
                    {linha.desconto
                      ? ` · desconto do orçamento − ${dinheiro(linha.desconto, moeda)}`
                      : ""}
                  </span>
                </span>
                <label className="flex items-center gap-2 text-sm">
                  <span className="text-text-muted">Qtd.</span>
                  <input
                    inputMode="decimal"
                    value={linha.quantity}
                    aria-label={`Quantidade de ${linha.produto.name}`}
                    onChange={(e) =>
                      setLinhas((atual) =>
                        atual.map((l) =>
                          l.chave === linha.chave ? { ...l, quantity: e.target.value } : l,
                        ),
                      )
                    }
                    className="min-h-11 w-20 rounded-md border border-border-control bg-surface px-2 text-right"
                  />
                </label>
                <span className="w-28 text-right font-semibold tabular-nums">
                  {dinheiro(
                    deCentavos(
                      Math.round(
                        centavos(linha.produto.salePrice ?? "0") * (Number(linha.quantity) || 0),
                      ) - centavos(linha.desconto ?? "0"),
                    ),
                    moeda,
                  )}
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  aria-label={`Remover ${linha.produto.name}`}
                  onClick={() => setLinhas((atual) => atual.filter((l) => l.chave !== linha.chave))}
                >
                  <span aria-hidden="true">✕</span>
                </Button>
              </li>
            ))}
          </ul>
        )}
        <div className="flex items-center justify-between border-t border-border px-4 py-2 text-sm text-text-muted">
          <span>{linhas.length === 1 ? "1 item" : `${linhas.length} itens`}</span>
          <span>
            Prévia: o total que vale é o que o servidor calcula com os preços do cadastro.
          </span>
        </div>
      </section>

      <Janela
        titulo="Receber"
        aberta={janela === "receber"}
        aoFechar={() => setJanela(null)}
        largura="max-w-2xl"
      >
        <div className="flex flex-col gap-3">
          <Aviso estado={estado} />
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-text-muted">Como o cliente vai pagar?</p>
            <Button
              type="button"
              variant="secondary"
              onClick={() =>
                setPagamentos((atual) => [
                  ...atual,
                  {
                    chave: proximaChave(),
                    method: "cash",
                    // O que ainda falta: no balcão o caso comum é uma forma só,
                    // e redigitar o total é atrito puro.
                    amount: atual.length === 0 ? deCentavos(aPagar) : deCentavos(falta),
                  },
                ])
              }
            >
              Adicionar forma
            </Button>
          </div>
          <div className="rounded-lg border border-border">
            {buscarClientes && consultarCartao ? (
              <ClienteDoCupom
                cliente={cliente}
                aoEscolher={escolherCliente}
                buscarClientes={buscarClientes}
                consultarCartao={consultarCartao}
                aoErrar={setEstado}
              />
            ) : null}

            {/* Saldo zero com crediario liberado tambem aparece: e o caso de quem
                vai comprar na caderneta pela primeira vez. */}
            {contaDoCliente &&
            (Number(contaDoCliente.saldo) !== 0 ||
              Number(contaDoCliente.crediarioDisponivel) > 0) ? (
              <p className="border-b border-border p-3 text-sm" role="status">
                {contaDoCliente.nome}: {saldoLegivel(contaDoCliente, moeda)}.
                {Number(contaDoCliente.crediarioDisponivel) > 0
                  ? ` Cabe ${dinheiro(contaDoCliente.crediarioDisponivel, moeda)} no crediário.`
                  : ""}
              </p>
            ) : null}

            {cartao?.premioDisponivel && !orcamentoComDesconto ? (
              <label className="flex min-h-11 items-center gap-2 border-b border-border p-3">
                <input
                  type="checkbox"
                  checked={usarPremio}
                  onChange={(e) => {
                    setUsarPremio(e.target.checked);
                    // O valor ja preenchido com o total antigo sai: com o premio,
                    // o total muda, e o Pix pago pelo valor velho seria recusado.
                    setPagamentos((atual) => (atual.length === 1 ? [] : atual));
                  }}
                />
                <span>
                  Usar o prêmio do cartão ({dinheiro(cartao.programa.rewardAmount, moeda)}, numa
                  compra só — o que sobrar se perde)
                </span>
              </label>
            ) : null}

            {cliente && cartao?.programa.isActive ? (
              <p className="border-b border-border p-3 text-sm text-text-muted" role="status">
                {comDesconto
                  ? "Com o desconto de pagamento, esta compra não ganha selo."
                  : selosDaCompra > 0
                    ? `Esta compra dá ${selosDaCompra} selo${selosDaCompra > 1 ? "s" : ""}.`
                    : `Esta compra ainda não dá selo (um a cada ${dinheiro(cartao.programa.stepAmount, moeda)}).`}
              </p>
            ) : null}

            {orcamentoComDesconto ? (
              <p className="border-b border-border p-3 text-sm text-text-muted">
                Orçamento com desconto combinado
                {descontoGeral > 0
                  ? ` (geral: − ${dinheiro(deCentavos(descontoGeral), moeda)})`
                  : ""}
                : o prêmio do cartão e o desconto de pagamento não somam a ele.
              </p>
            ) : null}
            {descontoDePagamento && !orcamentoComDesconto ? (
              <div className="flex flex-col gap-1 border-b border-border p-3">
                <label className="flex min-h-11 items-center gap-2">
                  <input
                    type="checkbox"
                    checked={comDesconto}
                    onChange={(e) => {
                      const ligado = e.target.checked;
                      setComDesconto(ligado);
                      // A forma ja preenchida com o total antigo e corrigida: o
                      // caso comum e uma forma so, e deixar o valor velho faria o
                      // Pix ser pago a mais (e recusado: Pix nao tem troco).
                      setPagamentos((atual) => (atual.length === 1 ? [] : atual));
                    }}
                  />
                  <span>
                    Desconto para {formasDaRegra} ({percentual.toLocaleString("pt-BR")}%)
                  </span>
                </label>
                {formaFora ? (
                  <p className="text-sm text-danger" role="alert">
                    Com o desconto, o cliente paga só em {formasDaRegra}. Troque{" "}
                    {ROTULO_DA_FORMA[formaFora.method] ?? formaFora.method} ou tire o desconto.
                  </p>
                ) : null}
              </div>
            ) : null}

            {pagamentos.length === 0 ? (
              <p className="p-4 text-sm text-text-muted">
                {aPagar <= 0 ? "Nada a pagar." : "Informe como o cliente pagou."}
              </p>
            ) : (
              <ul className="divide-y divide-border">
                {pagamentos.map((pagamento) => (
                  <li key={pagamento.chave} className="flex flex-wrap items-center gap-3 p-3">
                    <label className="flex min-w-0 flex-1 items-center gap-2 text-sm">
                      <span className="sr-only">Forma de pagamento</span>
                      <select
                        value={pagamento.method}
                        onChange={(e) =>
                          setPagamentos((atual) =>
                            atual.map((p) =>
                              p.chave === pagamento.chave ? { ...p, method: e.target.value } : p,
                            ),
                          )
                        }
                        className="min-h-11 w-full min-w-0 rounded-md border border-border-control bg-surface px-3 sm:w-56"
                      >
                        {(formasOferecidas.includes(pagamento.method)
                          ? formasOferecidas
                          : [...formasOferecidas, pagamento.method]
                        ).map((valor) => (
                          <option key={valor} value={valor}>
                            {ROTULO_DA_FORMA[valor] ?? valor}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="flex items-center gap-2 text-sm">
                      <span className="text-text-muted">Valor</span>
                      <input
                        inputMode="decimal"
                        value={pagamento.amount}
                        aria-label="Valor pago"
                        onChange={(e) =>
                          setPagamentos((atual) =>
                            atual.map((p) =>
                              p.chave === pagamento.chave ? { ...p, amount: e.target.value } : p,
                            ),
                          )
                        }
                        className="min-h-11 w-32 rounded-md border border-border-control bg-surface px-2 text-right"
                      />
                    </label>
                    <Button
                      type="button"
                      variant="ghost"
                      onClick={() =>
                        setPagamentos((atual) => atual.filter((p) => p.chave !== pagamento.chave))
                      }
                    >
                      Remover
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-4 rounded-lg bg-background p-3">
            <dl className="flex flex-wrap gap-6">
              {premio > 0 ? (
                <div>
                  <dt className="text-sm text-text-muted">Prêmio do cartão</dt>
                  <dd className="text-2xl" aria-label="Prêmio do cartão">
                    − {dinheiro(deCentavos(premio), moeda)}
                  </dd>
                </div>
              ) : null}
              {desconto > 0 ? (
                <div>
                  <dt className="text-sm text-text-muted">Desconto de pagamento</dt>
                  <dd className="text-2xl" aria-label="Desconto de pagamento">
                    − {dinheiro(deCentavos(desconto), moeda)}
                  </dd>
                </div>
              ) : null}
              {abatidoDaTroca > 0 ? (
                <div>
                  <dt className="text-sm text-text-muted">Crédito da troca</dt>
                  <dd className="text-2xl" aria-label="Crédito da troca">
                    − {dinheiro(deCentavos(abatidoDaTroca), moeda)}
                  </dd>
                </div>
              ) : null}
              <div>
                <dt className="text-sm text-text-muted">
                  {abatidoDaTroca > 0 ? "A pagar" : "Total"}
                </dt>
                <dd className="text-2xl">{dinheiro(deCentavos(aPagar), moeda)}</dd>
              </div>
              <div>
                <dt className="text-sm text-text-muted">{falta > 0 ? "Falta" : "Troco"}</dt>
                {/* Rotulo proprio, e nao so o `dt`: "Troco" aparece tres vezes na
                tela - aqui, no cupom da venda anterior e no texto do
                fechamento -, e quem usa leitor de tela precisa saber QUAL
                numero esta ouvindo. O teste de navegador usa o mesmo rotulo. */}
                <dd
                  className="text-2xl"
                  aria-label={falta > 0 ? "Falta pagar" : "Troco a devolver"}
                >
                  {dinheiro(deCentavos(falta > 0 ? falta : troco), moeda)}
                </dd>
              </div>
            </dl>
            {/* Bloqueado enquanto FALTA pagar, e não só quando não há pagamento.
            O servidor cria a venda ANTES de conferir o pagamento — é a ordem
            certa, porque dinheiro na gaveta sem venda seria pior —, então um
            valor digitado a menos vira venda concluída, estoque baixado e
            título em aberto, sem pagamento nenhum. A API recusa de todo jeito;
            o que a tela evita é o operador chegar lá. */}
            <Button
              type="button"
              onClick={finalizar}
              // Sem forma de pagamento so quando o premio ou a troca cobrem tudo.
              disabled={
                ocupado ||
                linhas.length === 0 ||
                (pagamentos.length === 0 && aPagar > 0) ||
                falta > 0
              }
            >
              {ocupado ? "Registrando…" : falta > 0 ? "Pagamento incompleto" : "Finalizar venda"}
            </Button>
          </div>
        </div>
      </Janela>

      <Janela
        titulo="Cancelar a venda?"
        aberta={janela === "cancelar"}
        aoFechar={() => setJanela(null)}
      >
        <p>
          {linhas.length === 1
            ? "O item sai do cupom."
            : `Os ${linhas.length} itens saem do cupom.`}{" "}
          Nada foi registrado ainda: a venda só existe depois de receber.
        </p>
        <div className="mt-4 flex flex-wrap justify-end gap-2">
          <Button type="button" variant="secondary" onClick={() => setJanela(null)}>
            Continuar vendendo
          </Button>
          <Button type="button" variant="danger" onClick={cancelarVenda}>
            Cancelar a venda
          </Button>
        </div>
      </Janela>

      {espera ? (
        <>
          <Janela
            titulo="Colocar em espera"
            aberta={janela === "guardar"}
            aoFechar={() => setJanela(null)}
          >
            <ConfirmarEspera
              itens={linhas.length}
              cliente={cliente?.nome ?? null}
              ocupado={ocupado}
              aoConfirmar={colocarEmEspera}
              aoVoltar={() => setJanela(null)}
            />
          </Janela>
          <Janela
            titulo="Vendas em espera"
            aberta={janela === "espera"}
            aoFechar={() => setJanela(null)}
            largura="max-w-2xl"
          >
            <ListaDeEspera
              vendas={emEspera}
              carregando={carregandoEspera}
              mensagem={erroDaEspera}
              bloqueio={
                linhas.length > 0
                  ? "Há uma venda na tela. Finalize ou coloque em espera antes de retomar outra."
                  : null
              }
              ocupado={ocupado}
              aoRetomar={retomar}
            />
          </Janela>
        </>
      ) : null}
      {conta ? (
        <Janela
          titulo="Troca de mercadoria"
          aberta={janela === "troca"}
          aoFechar={() => setJanela(null)}
          largura="max-w-3xl"
        >
          <JanelaDeTroca
            cliente={
              buscarClientes && consultarCartao ? (
                <ClienteDoCupom
                  cliente={cliente}
                  aoEscolher={escolherCliente}
                  buscarClientes={buscarClientes}
                  consultarCartao={consultarCartao}
                  aoErrar={setEstado}
                />
              ) : (
                <p className="p-3 text-sm text-text-muted">
                  Sem acesso ao cadastro de clientes: a troca só abate numa venda.
                </p>
              )
            }
            devolvidos={devolvidos}
            aoMudarDevolvidos={(mudar) => setDevolvidos((atual) => mudar(atual))}
            notas={notasDaTroca}
            aoMudarNotas={setNotasDaTroca}
            levados={linhas.map((l) => ({
              chave: l.chave,
              nome: l.produto.name,
              quantity: l.quantity,
              unitCode: l.produto.unitCode,
            }))}
            totalLevadoEmCentavos={total}
            consultarProduto={consultarProduto}
            aoBiparLevado={bipar}
            aoReceber={abrirReceber}
            aoGuardarCredito={guardarCredito}
            aoDesfazer={() => {
              setDevolvidos([]);
              setNotasDaTroca("");
              setJanela(null);
            }}
            temCliente={cliente !== null}
            ocupado={ocupado}
            moeda={moeda}
          />
        </Janela>
      ) : null}
      {orcamentos ? (
        <Janela
          titulo="Puxar orçamento"
          aberta={janela === "orcamentos"}
          aoFechar={() => setJanela(null)}
          largura="max-w-2xl"
        >
          <ListaDeOrcamentos
            orcamentos={listaDeOrcamentos.orcamentos}
            total={listaDeOrcamentos.total}
            carregando={carregandoOrcamentos}
            mensagem={erroDosOrcamentos}
            bloqueio={
              linhas.length > 0
                ? "Há uma venda na tela. Finalize ou coloque em espera antes de puxar um orçamento."
                : null
            }
            ocupado={ocupado}
            moeda={moeda}
            aoPuxar={puxar}
          />
        </Janela>
      ) : null}
      {conta?.receber && buscarClientes ? (
        <Janela
          titulo="Receber crediário"
          aberta={janela === "crediario"}
          aoFechar={() => setJanela(null)}
          largura="max-w-xl"
        >
          <ReceberCrediarioNoCaixa
            sessionId={sessionId}
            moeda={moeda}
            buscarClientes={buscarClientes}
            consultar={conta.consultar}
            receber={conta.receber}
            aoConcluir={(mensagem) => {
              setJanela(null);
              setEstado({ ok: true, mensagem });
            }}
          />
        </Janela>
      ) : null}
      {monitor ? (
        <Janela
          titulo="Monitor de vendas"
          aberta={janela === "monitor"}
          aoFechar={() => setJanela(null)}
          largura="max-w-4xl"
        >
          {monitor}
        </Janela>
      ) : null}
      {gaveta ? (
        <Janela
          titulo="Movimentações do caixa"
          aberta={janela === "gaveta"}
          aoFechar={() => setJanela(null)}
        >
          {gaveta}
        </Janela>
      ) : null}
      {fechamento ? (
        <Janela
          titulo="Fechar o caixa"
          aberta={janela === "fechar"}
          aoFechar={() => setJanela(null)}
          largura="max-w-2xl"
        >
          {fechamento}
        </Janela>
      ) : null}
    </div>
  );
}

/** O rotulo da tecla, discreto, ao lado do nome da acao. */
function Tecla({ children }: { readonly children: ReactNode }) {
  return (
    <kbd className="rounded border border-current/40 px-1 font-mono text-xs opacity-80">
      {children}
    </kbd>
  );
}

/** O cupom da última venda, para conferir com o cliente e entregar o troco. */
function Cupom({
  cupom,
  moeda,
  aoFechar,
}: {
  readonly cupom: CupomRegistrado;
  readonly moeda: string;
  readonly aoFechar: () => void;
}) {
  return (
    <section
      className="cupom-para-impressao rounded-lg border border-success bg-surface p-4"
      aria-label={`Venda ${cupom.numero}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg">Venda {cupom.numero}</h2>
        <div className="nao-imprimir flex gap-2">
          {/* A impressao e do NAVEGADOR, e nao um driver dentro do sistema: o
              balcao usa impressora termica ligada ao sistema operacional, e o
              dialogo de impressao ja sabe conversar com ela. Um driver proprio
              aqui seria uma pilha inteira para reimplementar o que o sistema
              operacional resolve - e que quebraria a cada modelo novo. */}
          <Button type="button" variant="secondary" onClick={() => window.print()}>
            Imprimir
          </Button>
          <Button type="button" variant="ghost" onClick={aoFechar}>
            Fechar
          </Button>
        </div>
      </div>
      <ul className="mt-2 divide-y divide-border text-sm">
        {cupom.items.map((item, i) => (
          <li key={`${item.description}-${i}`} className="flex justify-between gap-3 py-1.5">
            <span>
              {quantidadeLegivel(item.quantity)} {item.unitCode} · {item.description}
            </span>
            <span className="font-medium">{dinheiro(item.total, moeda)}</span>
          </li>
        ))}
      </ul>
      <dl className="mt-3 flex flex-wrap gap-6">
        {cupom.premio && Number(cupom.premio) > 0 ? (
          <div>
            <dt className="text-sm text-text-muted">Prêmio do cartão</dt>
            <dd className="text-xl">− {dinheiro(cupom.premio, moeda)}</dd>
          </div>
        ) : null}
        {cupom.descontoDePagamento && Number(cupom.descontoDePagamento) > 0 ? (
          <div>
            <dt className="text-sm text-text-muted">Desconto de pagamento</dt>
            <dd className="text-xl">− {dinheiro(cupom.descontoDePagamento, moeda)}</dd>
          </div>
        ) : null}
        {cupom.troca ? (
          <div>
            <dt className="text-sm text-text-muted">Crédito da troca</dt>
            <dd className="text-xl">− {dinheiro(cupom.troca.aplicado, moeda)}</dd>
          </div>
        ) : null}
        <div>
          <dt className="text-sm text-text-muted">Total</dt>
          <dd className="text-xl">{dinheiro(cupom.total, moeda)}</dd>
        </div>
        <div>
          <dt className="text-sm text-text-muted">Troco</dt>
          <dd className="text-xl">{dinheiro(cupom.troco, moeda)}</dd>
        </div>
      </dl>
    </section>
  );
}
