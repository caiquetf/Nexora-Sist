import type { Metadata, Viewport } from "next";
import { headers } from "next/headers";
import type { ReactNode } from "react";
import { jetBrainsMono, plusJakarta } from "./fonts/fonts";
import { SCRIPT_DE_TEMA } from "../shell/tema";
import { CABECALHO_DO_NONCE } from "../lib/politica";
import "./globals.css";

export const metadata: Metadata = {
  title: "NEXORA ERP",
  description: "Plataforma ERP modular",
};

// A interface e mobile-first de verdade (ARCHITECTURE.md 7): o mesmo ERP roda
// em desktop, tablet e celular, e a viewport e parte disso.
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  // Sem `maximumScale`: limitar o zoom impede quem enxerga pouco de ampliar a
  // tela, e num ERP usado o dia inteiro isso exclui gente do proprio trabalho.
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f8fafc" },
    { media: "(prefers-color-scheme: dark)", color: "#0b1120" },
  ],
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  // O nonce desta requisicao, criado no middleware. Sem ele a politica de
  // conteudo bloqueia o script do tema - que e exatamente o que ela deve fazer
  // com qualquer script inline que nao foi o servidor que escreveu.
  //
  // Ler o cabecalho torna toda tela dinamica, e e o preco: uma pagina gerada
  // na construcao nao tem nonce, e os scripts dela seriam bloqueados.
  const nonce = (await headers()).get(CABECALHO_DO_NONCE) ?? undefined;
  return (
    <html lang="pt-BR" className={`${plusJakarta.variable} ${jetBrainsMono.variable}`}>
      <head>
        {/* Antes da primeira pintura: sem isto, quem escolheu o tema escuro ve a
            tela clara por um instante a cada navegação. E o único script inline
            do projeto, e não ha alternativa - qualquer coisa que espere o React
            chega tarde demais. O conteudo e constante do codigo, sem nada que
            venha de fora. */}
        {/* eslint-disable-next-line no-restricted-syntax -- o script do tema, acima */}
        <script nonce={nonce} dangerouslySetInnerHTML={{ __html: SCRIPT_DE_TEMA }} />
      </head>
      <body>{children}</body>
    </html>
  );
}
