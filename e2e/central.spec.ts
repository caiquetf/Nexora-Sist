import { verify } from "node:crypto";
import { expect, test } from "@playwright/test";
import { entrar } from "./apoio";
import { PEM_PRIVADO_DE_TESTE, PEM_PUBLICO_DE_TESTE } from "./chave-de-teste";

/**
 * A Central de Licencas pela tela: plano, cliente, computador, licenca e
 * pagamento - e a assinatura feita DENTRO do navegador.
 *
 * E o unico teste que prova a promessa central do desenho: o servidor monta a
 * licenca, o navegador a assina com a chave escolhida no disco, e a chave
 * nunca atravessa a rede. Nenhum teste abaixo do navegador alcanca o WebCrypto.
 */

const CODIGO = "NXR-2XCW-5X10-2FDC";

test("vender, emitir a licenca assinada no navegador e receber", async ({ page }) => {
  // Tudo o que sai do navegador, para provar que a chave nao sai.
  const enviados: string[] = [];
  page.on("request", (r) => {
    const corpo = r.postData();
    if (corpo) enviados.push(corpo);
  });

  await entrar(page);

  await page.goto("/central/planos");
  await page.getByLabel("Nome do plano").fill("Loja completa mensal");
  await page.getByLabel("Preço (R$)").fill("99,90");
  await page.getByRole("button", { name: "Cadastrar plano" }).click();
  await expect(page.getByText("Plano cadastrado.")).toBeVisible();

  await page.goto("/central/clientes?novo=1");
  await page.getByLabel("Nome / razão social").fill("Nova Luz no Horizonte");
  await page.getByLabel("CNPJ ou CPF").fill("28.877.451/0001-20");
  await page.getByRole("button", { name: "Cadastrar cliente" }).click();
  await expect(page.getByRole("heading", { name: "Nova Luz no Horizonte" })).toBeVisible();

  // Como o cliente digitaria, com minusculas e espacos: nao e erro.
  await page.getByLabel("Código da instalação").fill(" nxr-2xcw-5x10-2fdc ");
  await page.getByLabel("Apelido").fill("Notebook da loja");
  await page.getByLabel("Plano").selectOption({ label: "Loja completa mensal — R$ 99,90" });
  await page.getByRole("button", { name: "Cadastrar instalação" }).click();
  await page.getByRole("link", { name: CODIGO }).click();
  await expect(page.getByRole("heading", { name: new RegExp(CODIGO) })).toBeVisible();
  await expect(page.getByText("Sem licença").first()).toBeVisible();

  // A chave PUBLICA escolhida por engano e recusada com a frase certa.
  await page.getByRole("button", { name: "Preparar licença" }).click();
  await expect(page.getByText("Confira antes de assinar")).toBeVisible();
  await expect(page.getByText("Nova Luz no Horizonte (28.877.451/0001-20)")).toBeVisible();
  const arquivo = page.getByLabel("Arquivo da chave de licença");
  await arquivo.setInputFiles({
    name: "chave-publica.pem",
    mimeType: "application/x-pem-file",
    buffer: Buffer.from(PEM_PUBLICO_DE_TESTE),
  });
  await expect(page.getByText(/Este arquivo é a chave PÚBLICA/)).toBeVisible();

  await arquivo.setInputFiles({
    name: "chave-privada-NAO-COMPARTILHE.pem",
    mimeType: "application/x-pem-file",
    buffer: Buffer.from(PEM_PRIVADO_DE_TESTE),
  });
  await expect(page.getByText("Chave carregada")).toBeVisible();
  await page.getByRole("button", { name: "Assinar e emitir" }).click();
  await expect(page.getByText("Licença emitida e registrada")).toBeVisible();

  // O texto entregue e uma licenca VALIDA para a chave publica de teste.
  const envelope = await page.getByLabel("Texto da licença").inputValue();
  const [segmento, assinatura] = envelope.split(".");
  expect(
    verify(
      null,
      Buffer.from(segmento!, "utf8"),
      PEM_PUBLICO_DE_TESTE,
      Buffer.from(assinatura!, "base64url"),
    ),
  ).toBe(true);
  const conteudo = JSON.parse(Buffer.from(segmento!, "base64url").toString("utf8"));
  expect(conteudo.installation_id).toBe(CODIGO);
  expect(conteudo.customer.name).toBe("Nova Luz no Horizonte");

  // A chave nunca saiu do navegador: nenhum pedido levou o miolo dela.
  const miolo = PEM_PRIVADO_DE_TESTE.split("\n")[1]!;
  expect(enviados.some((corpo) => corpo.includes(miolo))).toBe(false);

  await page.reload();
  await expect(page.getByText("Em dia").first()).toBeVisible();
  await expect(page.getByText("(a mais recente)")).toBeVisible();

  // A cobranca nasce com o preco do plano, e a baixa vira "Paga".
  await page.getByText("Nova cobrança").click();
  await page.getByRole("button", { name: "Lançar cobrança" }).click();
  await expect(page.getByText("Cobrança lançada.")).toBeVisible();
  await page.reload();
  await page.getByRole("button", { name: "Recebi" }).click();
  await page.getByRole("button", { name: "Confirmar pagamento" }).click();
  await expect(page.getByText("Paga", { exact: true })).toBeVisible();

  await page.goto("/central");
  const recebido = page.locator("div").filter({ hasText: /^Recebido no mês/ });
  await expect(recebido).toContainText("R$ 99,90");
});
