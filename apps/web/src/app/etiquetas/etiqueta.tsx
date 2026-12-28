import { FOLHA, letraQueCabe } from "./folha";
import { modulosEan13 } from "./ean13";

export type ModeloDeEtiqueta = "produto" | "roupa";

export interface DadosDaEtiqueta {
  readonly loja: string;
  /** EAN-13 ja conferido (`paraEan13`). */
  readonly codigo: string;
  readonly preco: string;
  readonly nome: string;
  /** So na etiqueta de roupa: "Tam. 15", ao lado do preco. */
  readonly tamanho: string | null;
}

/** Largura util: a etiqueta menos 1,5 mm de respiro de cada lado. */
const UTIL_MM = FOLHA.etiquetaLarguraMm - 3;
/** 0,33 mm por modulo e o tamanho nominal do EAN-13: 95 modulos = 31,35 mm. */
const MODULO_MM = 0.33;

/**
 * Uma etiqueta, no desenho das que a loja ja usa: o nome da loja em cima, o
 * numero sobre as barras, o preco embaixo a esquerda - e, na de roupa, o
 * tamanho a direita do preco -, e o nome abreviado na ultima linha.
 *
 * Em milimetros e pontos, e nao em pixels: e papel, e o que manda e a regua.
 */
export function Etiqueta({
  dados,
  modelo,
}: {
  readonly dados: DadosDaEtiqueta;
  readonly modelo: ModeloDeEtiqueta;
}) {
  const modulos = modulosEan13(dados.codigo);
  const barras: { x: number; w: number }[] = [];
  for (let i = 0; i < modulos.length; i += 1) {
    if (modulos[i] !== "1") continue;
    const ultima = barras[barras.length - 1];
    if (ultima && ultima.x + ultima.w === i) ultima.w += 1;
    else barras.push({ x: i, w: 1 });
  }
  const loja = dados.loja.toUpperCase();
  const nome = dados.nome.toUpperCase();

  return (
    <div
      className="etiqueta"
      style={{
        width: `${FOLHA.etiquetaLarguraMm}mm`,
        height: `${FOLHA.etiquetaAlturaMm}mm`,
        padding: "1mm 1.5mm",
        boxSizing: "border-box",
        fontFamily: "Arial, Helvetica, sans-serif",
        color: "#000",
        display: "flex",
        flexDirection: "column",
        justifyContent: "space-between",
        overflow: "hidden",
        lineHeight: 1.05,
      }}
    >
      <div
        style={{
          fontWeight: 700,
          fontSize: `${letraQueCabe(loja, UTIL_MM, 7)}pt`,
          whiteSpace: "nowrap",
          textAlign: "center",
        }}
      >
        {loja}
      </div>
      <div style={{ display: "flex", flexDirection: "column", alignItems: "center" }}>
        <div style={{ fontSize: "6.5pt", letterSpacing: "0.4pt" }}>{dados.codigo}</div>
        <svg
          role="img"
          aria-label={`Código de barras ${dados.codigo}`}
          viewBox={`0 0 ${modulos.length} 10`}
          preserveAspectRatio="none"
          shapeRendering="crispEdges"
          style={{ width: `${modulos.length * MODULO_MM}mm`, height: "6mm", display: "block" }}
        >
          {barras.map((b) => (
            <rect key={b.x} x={b.x} y={0} width={b.w} height={10} fill="#000" />
          ))}
        </svg>
      </div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
        <span style={{ fontWeight: 700, fontSize: "8pt" }}>{dados.preco}</span>
        {modelo === "roupa" && dados.tamanho ? (
          <span style={{ fontSize: "7pt" }}>Tam. {dados.tamanho}</span>
        ) : null}
      </div>
      <div style={{ fontSize: `${letraQueCabe(nome, UTIL_MM, 7)}pt`, whiteSpace: "nowrap" }}>
        {nome}
      </div>
    </div>
  );
}
