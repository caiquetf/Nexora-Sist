import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { jetBrainsMono, plusJakarta } from "./fonts/fonts";
import { SCRIPT_DE_TEMA } from "../shell/tema";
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

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="pt-BR" className={`${plusJakarta.variable} ${jetBrainsMono.variable}`}>
      <head>
        {/* Antes da primeira pintura: sem isto, quem escolheu o tema escuro ve a
            tela clara por um instante a cada navegacao. E o unico script inline
            do projeto, e nao ha alternativa - qualquer coisa que espere o React
            chega tarde demais. */}
        <script dangerouslySetInnerHTML={{ __html: SCRIPT_DE_TEMA }} />
      </head>
      <body>{children}</body>
    </html>
  );
}
