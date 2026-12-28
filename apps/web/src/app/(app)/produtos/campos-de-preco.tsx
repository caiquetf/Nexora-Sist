"use client";

import { useState } from "react";
import { Field } from "../../../ui";
import { custoDaCompra, markupDe, vendaPeloMarkup } from "./precos";

interface Props {
  readonly purchasePrice: string | null | undefined;
  readonly costExtraPercent: string | null | undefined;
  readonly costPrice: string | null | undefined;
  readonly salePrice: string | null | undefined;
  readonly erros: Readonly<Record<string, string | undefined>> | undefined;
}

/** "59.000000" do banco como a pessoa digitaria: "59.00". */
function casas(valor: string | null | undefined, n: number): string {
  if (!valor) return "";
  const [inteiro, fracao = ""] = valor.split(".");
  const cortada = fracao.replace(/0+$/, "");
  return `${inteiro}.${cortada.padEnd(n, "0").slice(0, Math.max(n, cortada.length))}`;
}

/**
 * Compra, custo financeiro, custo, markup e venda - a linha de precos do Venda
 * Plus, na mesma ordem.
 *
 * Com preco de compra, o custo e calculado e fica so para leitura: quem manda
 * nele e o gatilho do banco (registry:0010), e um campo editavel aqui seria um
 * numero que a pessoa digita e o banco troca. Sem compra, o custo e digitado,
 * como antes.
 *
 * O markup nao vai para o servidor (o campo nao tem `name`): e a razao entre
 * venda e custo. Digitar o markup muda o PRECO; mudar o custo muda o MARKUP e
 * deixa o preco onde estava - o preco e o que o cliente ve na etiqueta, e
 * mudar o custo nao pode remarcar a loja sem ninguem pedir.
 */
export function CamposDePreco({
  purchasePrice,
  costExtraPercent,
  costPrice,
  salePrice,
  erros,
}: Props) {
  const [compra, setCompra] = useState(casas(purchasePrice, 2));
  const [percentual, setPercentual] = useState(casas(costExtraPercent, 2));
  const [custoDigitado, setCustoDigitado] = useState(casas(costPrice, 2));
  const [venda, setVenda] = useState(casas(salePrice, 2));

  const temCompra = compra.trim() !== "";
  const custo = temCompra ? custoDaCompra(compra, percentual) : custoDigitado;
  const [markup, setMarkup] = useState(markupDe(custo, venda));

  const novoCusto = (c: string) => setMarkup(markupDe(c, venda));

  return (
    <div className="grid gap-4 sm:grid-cols-5">
      {/* Ponto, e nao virgula: o valor viaja como decimal exato ate o banco,
          e converter formato aqui abriria espaco para "1.234,56" virar
          1,234. A dica diz isso antes de a pessoa digitar. */}
      <Field
        label="Preço de compra"
        name="purchasePrice"
        inputMode="decimal"
        value={compra}
        onChange={(e) => {
          setCompra(e.target.value);
          novoCusto(
            e.target.value.trim() === ""
              ? custoDigitado
              : custoDaCompra(e.target.value, percentual),
          );
        }}
        hint="O que paga ao fornecedor"
        error={erros?.purchasePrice}
      />
      <Field
        label="Custo financeiro (%)"
        name="costExtraPercent"
        inputMode="decimal"
        value={percentual}
        disabled={!temCompra}
        onChange={(e) => {
          setPercentual(e.target.value);
          novoCusto(custoDaCompra(compra, e.target.value));
        }}
        hint="Frete, imposto, taxa"
        error={erros?.costExtraPercent}
      />
      <Field
        label="Preço de custo"
        name="costPrice"
        inputMode="decimal"
        value={custo}
        readOnly={temCompra}
        onChange={(e) => {
          setCustoDigitado(e.target.value);
          novoCusto(e.target.value);
        }}
        hint={temCompra ? "Compra + custo financeiro" : "Use ponto: 19.90"}
        error={erros?.costPrice}
      />
      <Field
        label="Markup (%)"
        inputMode="decimal"
        value={markup}
        onChange={(e) => {
          setMarkup(e.target.value);
          const sugerida = vendaPeloMarkup(custo, e.target.value);
          if (sugerida) setVenda(sugerida);
        }}
        hint="Muda o preço de venda"
      />
      <Field
        label="Preço de venda"
        name="salePrice"
        inputMode="decimal"
        value={venda}
        onChange={(e) => {
          setVenda(e.target.value);
          setMarkup(markupDe(custo, e.target.value));
        }}
        hint="Use ponto: 19.90"
        error={erros?.salePrice}
      />
    </div>
  );
}
