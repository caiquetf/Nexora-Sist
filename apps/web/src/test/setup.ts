import { cleanup } from "@testing-library/react";
import { afterEach } from "vitest";
import "@testing-library/jest-dom/vitest";

/**
 * Limpeza entre casos.
 *
 * A biblioteca so registra isto sozinha quando o Vitest roda com `globals`, e
 * este projeto nao usa - importar `describe` e `it` explicitamente deixa claro de
 * onde vem cada coisa. Sem a limpeza, o componente do caso anterior continua no
 * documento e a busca por papel encontra dois botoes onde deveria haver um.
 */
afterEach(cleanup);
