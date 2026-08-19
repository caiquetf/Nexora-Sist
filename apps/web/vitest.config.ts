import { defineConfig } from "vitest/config";

/**
 * Sem `@vitejs/plugin-react`: ele existe para Fast Refresh, que teste nao usa, e
 * a versao dele conflita com o Vite que o Vitest traz. O JSX e transformado pelo
 * esbuild com o runtime automatico, configurado abaixo.
 */
export default defineConfig({
  esbuild: { jsx: "automatic" },
  test: {
    include: ["src/**/*.test.{ts,tsx}"],
    // `jsdom` para componente; os casos que so leem arquivo (tokens) funcionam
    // igual nele.
    environment: "jsdom",
    setupFiles: ["./src/test/setup.ts"],
    coverage: {
      provider: "v8",
      reporter: ["text-summary", "lcov"],
      include: ["src/**/*.{ts,tsx}"],
      exclude: ["src/**/*.test.{ts,tsx}", "src/test/**", "src/app/fonts/**"],
      thresholds: { lines: 70, functions: 70, branches: 70, statements: 70 },
    },
  },
});
