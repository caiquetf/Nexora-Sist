import type { MetadataRoute } from "next";

/**
 * O manifesto que faz o "Adicionar a tela inicial" do celular abrir o NEXORA
 * como aplicativo: icone proprio, sem a barra do navegador.
 *
 * Nada e instalado no celular - ele continua vendo as telas do notebook pelo
 * Tailscale, e a versao nova aparece nele assim que o notebook atualiza. Por
 * isso nao ha service worker: guardar telas no aparelho mostraria estoque e
 * caixa de ontem como se fossem de agora.
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "NEXORA",
    short_name: "NEXORA",
    description: "Caixa, estoque e vendas da loja",
    start_url: "/",
    scope: "/",
    display: "standalone",
    orientation: "portrait",
    background_color: "#0b1120",
    theme_color: "#0b1120",
    lang: "pt-BR",
    icons: [
      { src: "/icones/icone-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icones/icone-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icones/icone-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
