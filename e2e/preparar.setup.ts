import { test as preparar, expect } from "@playwright/test";
import { API } from "./playwright.config";
import { EMPRESA, PROPRIETARIO, limparBanco } from "./dados";

/**
 * Deixa a instalacao no estado inicial: banco vazio e uma instalacao feita.
 *
 * Roda antes de todo o resto, pelo mecanismo de dependencia entre projetos do
 * Playwright - e nao num `globalSetup`, porque precisa da API JA de pe para
 * chamar o bootstrap, e o `globalSetup` roda antes dos servidores.
 *
 * A instalacao acontece pela API, e nao pela tela: a tela de instalacao tem o
 * proprio teste, e usa-la aqui faria todo o resto da suite depender dela.
 */
preparar("instalacao inicial", async ({ request }) => {
  await limparBanco();

  const status = await request.get(`${API}/bootstrap/status`);
  expect(status.ok()).toBe(true);
  expect((await status.json()).pending).toBe(true);

  const resposta = await request.post(`${API}/bootstrap`, {
    data: { company: EMPRESA, owner: PROPRIETARIO, branchName: "Matriz" },
  });
  expect(resposta.status(), await resposta.text()).toBe(201);

  // A janela se fecha para sempre no instante em que o primeiro usuario existe.
  const depois = await request.get(`${API}/bootstrap/status`);
  expect((await depois.json()).pending).toBe(false);

  // TODOS os modulos de negocio LIGADOS. As telas de um modulo so existem para
  // a empresa que o ativou - e o criterio de 360px precisa alcancar as telas
  // que as fases de negocio acrescentaram, nao so as do nucleo.
  const entrada = await request.post(`${API}/auth/login`, {
    data: { email: PROPRIETARIO.email, password: PROPRIETARIO.password },
  });
  expect(entrada.status(), await entrada.text()).toBe(200);
  const { accessToken } = await entrada.json();

  for (const moduleId of [
    "registry",
    "inventory",
    "sales",
    "finance",
    "purchases",
    "pos",
    "central",
  ]) {
    const ativacao = await request.post(`${API}/modules/${moduleId}/activate`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    expect(ativacao.status(), await ativacao.text()).toBeLessThan(300);
  }
});
