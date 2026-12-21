"use client";

import { useRef, useState, useTransition } from "react";
import { Aviso, Button, Field } from "../../../ui";
import { TRACE_LOCAL, type EstadoDeFormulario } from "../../../lib/formulario";
import {
  descontoDaLinhaEmCentavos,
  dinheiro,
  quantidadeLegivel,
  FORMAS_EM_ESPECIE,
  ROTULO_DA_FORMA,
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
  },
) => Promise<{ ok: true; cupom: CupomRegistrado } | EstadoDeFormulario>;

interface LinhaDoCupom {
  readonly chave: string;
  readonly codigo: string;
  readonly produto: ProdutoNoBalcao;
  readonly quantity: string;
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
  const total = bruto - premio - desconto;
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
  const pago = pagamentos.reduce((soma, p) => soma + centavos(p.amount), 0);
  const emDinheiro = pagamentos
    .filter((p) => FORMAS_EM_ESPECIE.includes(p.method))
    .reduce((soma, p) => soma + centavos(p.amount), 0);
  const falta = Math.max(0, total - pago);
  // O troco só sai do dinheiro: cartão e pix não devolvem troco, e aceitá-lo
  // aqui produziria uma sangria silenciosa que não aparece em movimento nenhum.
  const troco = Math.max(0, Math.min(pago - total, emDinheiro));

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
          return atual.map((l, i) => (i === existente ? somada : l));
        }
        return [
          ...atual,
          {
            chave: proximaChave(),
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
        items: linhas.map((l) => ({ codigo: l.codigo, quantity: l.quantity })),
        payments: pagamentos.map((p) => ({ method: p.method, amount: p.amount })),
        ...(comDesconto ? { paymentDiscount: true } : {}),
        ...(cliente ? { customerId: cliente.id } : {}),
        ...(premio > 0 ? { useLoyaltyReward: true } : {}),
      });
      if (!("cupom" in resposta)) {
        setEstado(resposta);
        return;
      }
      setCupom(resposta.cupom);
      setLinhas([]);
      setPagamentos([]);
      setComDesconto(false);
      setCliente(null);
      setUsarPremio(false);
      setEstado({ ok: true, mensagem: `Venda ${resposta.cupom.numero} registrada.` });
    });
  }

  return (
    <div className="flex flex-col gap-4">
      <Aviso estado={estado} />

      {cupom ? <Cupom cupom={cupom} moeda={moeda} aoFechar={() => setCupom(null)} /> : null}

      <form
        className="flex flex-wrap items-end gap-3 rounded-lg border border-border bg-surface p-3"
        onSubmit={(evento) => {
          evento.preventDefault();
          const campo = campoDoCodigo.current;
          if (!campo) return;
          bipar(campo.value);
          campo.value = "";
        }}
      >
        <div className="min-w-0 flex-1">
          <Field
            label="Código de barras ou SKU"
            hint="Bipe o produto, ou digite o código e tecle Enter."
          >
            {(controle) => (
              <input
                {...controle}
                ref={campoDoCodigo}
                name="codigo"
                autoComplete="off"
                // O foco volta para cá depois de cada bipada: no balcão a mão
                // que segura o leitor não é a que aponta o cursor.
                autoFocus
                className="min-h-11 w-full rounded-md border border-border-control bg-surface px-3 font-mono"
              />
            )}
          </Field>
        </div>
        <Button type="submit" disabled={ocupado}>
          Adicionar
        </Button>
      </form>

      <section className="rounded-lg border border-border bg-surface">
        <h2 className="border-b border-border p-3 text-lg">Cupom</h2>
        {linhas.length === 0 ? (
          <p className="p-4 text-sm text-text-muted">Nenhum item. Bipe o primeiro produto.</p>
        ) : (
          <ul className="divide-y divide-border">
            {linhas.map((linha) => (
              <li key={linha.chave} className="flex flex-wrap items-center gap-3 p-3">
                <span className="min-w-0 flex-1">
                  <span className="block font-medium">{linha.produto.name}</span>
                  <span className="block font-mono text-xs text-text-muted">
                    {linha.produto.sku} · {dinheiro(linha.produto.salePrice, moeda)} /{" "}
                    {linha.produto.unitCode}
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
                    className="min-h-11 w-24 rounded-md border border-border-control bg-surface px-2 text-right"
                  />
                </label>
                <span className="w-28 text-right font-medium">
                  {dinheiro(
                    deCentavos(
                      Math.round(
                        centavos(linha.produto.salePrice ?? "0") * (Number(linha.quantity) || 0),
                      ),
                    ),
                    moeda,
                  )}
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => setLinhas((atual) => atual.filter((l) => l.chave !== linha.chave))}
                >
                  Remover
                </Button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="rounded-lg border border-border bg-surface">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border p-3">
          <h2 className="text-lg">Pagamento</h2>
          <Button
            type="button"
            variant="secondary"
            onClick={() =>
              setPagamentos((atual) => [
                ...atual,
                {
                  chave: proximaChave(),
                  method: "cash",
                  // A primeira linha já vem com o que falta: no balcão o caso
                  // comum é uma forma só, e redigitar o total é atrito puro.
                  amount: atual.length === 0 ? deCentavos(total) : "",
                },
              ])
            }
            disabled={linhas.length === 0}
          >
            Adicionar forma
          </Button>
        </div>

        {buscarClientes && consultarCartao ? (
          <ClienteDoCupom
            cliente={cliente}
            aoEscolher={(escolhido) => {
              setCliente(escolhido);
              setUsarPremio(false);
              setPagamentos([]);
            }}
            buscarClientes={buscarClientes}
            consultarCartao={consultarCartao}
            aoErrar={setEstado}
          />
        ) : null}

        {cartao?.premioDisponivel ? (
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
              Usar o prêmio do cartão ({dinheiro(cartao.programa.rewardAmount, moeda)}, numa compra
              só — o que sobrar se perde)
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

        {descontoDePagamento ? (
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
          <p className="p-4 text-sm text-text-muted">Informe como o cliente pagou.</p>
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
                    {Object.entries(ROTULO_DA_FORMA).map(([valor, rotulo]) => (
                      <option key={valor} value={valor}>
                        {rotulo}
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
      </section>

      <section className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-border bg-surface p-4">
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
          <div>
            <dt className="text-sm text-text-muted">Total</dt>
            <dd className="text-2xl">{dinheiro(deCentavos(total), moeda)}</dd>
          </div>
          <div>
            <dt className="text-sm text-text-muted">{falta > 0 ? "Falta" : "Troco"}</dt>
            {/* Rotulo proprio, e nao so o `dt`: "Troco" aparece tres vezes na
                tela - aqui, no cupom da venda anterior e no texto do
                fechamento -, e quem usa leitor de tela precisa saber QUAL
                numero esta ouvindo. O teste de navegador usa o mesmo rotulo. */}
            <dd className="text-2xl" aria-label={falta > 0 ? "Falta pagar" : "Troco a devolver"}>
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
          // Sem forma de pagamento so quando o premio cobre a compra inteira.
          disabled={
            ocupado || linhas.length === 0 || (pagamentos.length === 0 && total > 0) || falta > 0
          }
        >
          {ocupado ? "Registrando…" : falta > 0 ? "Pagamento incompleto" : "Finalizar venda"}
        </Button>
      </section>

      <p className="text-xs text-text-muted">
        Os valores acima são uma prévia. O preço de cada item e o total vêm do catálogo no servidor,
        e é a conta dele que fica registrada na venda.
      </p>
    </div>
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
