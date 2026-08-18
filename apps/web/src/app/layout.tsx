import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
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
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="pt-BR">
      <body>{children}</body>
    </html>
  );
}
