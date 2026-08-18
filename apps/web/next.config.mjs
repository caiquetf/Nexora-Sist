/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // O container roda o servidor Next standalone, sem node_modules completo.
  output: "standalone",
  // Nunca expor sourcemap de producao: reconstroi o original a partir do bundle
  // (SECURITY.md 7.2).
  productionBrowserSourceMaps: false,
  poweredByHeader: false,
};

export default nextConfig;
