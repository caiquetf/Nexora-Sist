import localFont from "next/font/local";

/**
 * Tipografia do NEXORA, AUTO-HOSPEDADA.
 *
 * As fontes vem do Google Fonts, mas os arquivos moram aqui dentro - e essa e
 * uma decisao de produto, nao de desempenho:
 *
 * 1. O NEXORA e ON-PREMISE. Ha cliente com rede fechada, sem saida para a
 *    internet, e isso e cenario contratado (LICENSING.md 5). Carregar de
 *    `fonts.googleapis.com` faria a interface cair para a fonte do sistema
 *    justamente na instalacao mais exigente - e sem erro visivel, so "ficou
 *    diferente".
 * 2. PRIVACIDADE do cliente. Cada tela aberta viraria uma requisicao do
 *    navegador dele para um terceiro, com IP e referenciador. Num ERP que
 *    guarda dado de negocio, isso e conversa que o comprador tem direito de
 *    nao precisar ter.
 *
 * Ambas sao variaveis (um arquivo cobre todos os pesos) e o subconjunto latino
 * cobre a acentuacao portuguesa. Somam menos de 60 KB.
 *
 * Licenca: SIL Open Font License 1.1 nas duas, registrada em
 * THIRD_PARTY_LICENSES.md. A OFL exige que a licenca acompanhe os arquivos.
 */

export const plusJakarta = localFont({
  src: [{ path: "./plus-jakarta-sans-latin.woff2", weight: "400 800", style: "normal" }],
  variable: "--font-plus-jakarta",
  display: "swap",
  // Sem isto, o texto some ate a fonte carregar. Num ERP a primeira tela e um
  // formulario de login: melhor ver o rotulo na fonte do sistema por 100ms do
  // que ver um retangulo vazio.
  fallback: ["system-ui", "-apple-system", "Segoe UI", "sans-serif"],
});

export const jetBrainsMono = localFont({
  src: [{ path: "./jetbrains-mono-latin.woff2", weight: "400 500", style: "normal" }],
  variable: "--font-jetbrains-mono",
  display: "swap",
  fallback: ["ui-monospace", "SFMono-Regular", "monospace"],
});
