import { expect, test, type Locator, type Page } from "@playwright/test";
import { entrar, garantirDeposito, garantirUnidade } from "./apoio";

/**
 * O turno de caixa pela tela, do fundo de troco ao fechamento.
 *
 * Existe alem dos testes de componente e do E2E de API porque o balcao e a tela
 * mais dependente do navegador do produto inteiro: o cupom mora no ESTADO da
 * pagina, o codigo bipado vira produto por uma ida ao servidor, e o total que o
 * operador confere com o cliente e desenhado aqui. Nada abaixo do navegador
 * prova que essas tres coisas se encontram.
 *
 * O caminho tambem e a prova de que os CINCO modulos conversam so por portas: o
 * produto vem de Cadastros, a mercadoria sai de Estoque, a venda nasce em
 * Vendas e o titulo e baixado no Financeiro - sem que o PDV importe nenhum dos
 * quatro.
 */

/**
 * Atalho apertado logo depois de abrir a pagina.
 *
 * A tela chega pronta do servidor, mas o atalho so passa a ouvir quando o
 * JavaScript assume a pagina - e numa maquina carregada a tecla apertada nesse
 * intervalo se perde. Uma pessoa nunca aperta F9 nos primeiros milissegundos;
 * o teste sim. Tenta de novo ate a janela abrir, e falha se ela nunca abrir.
 */
async function atalho(page: Page, tecla: string, janela: Locator): Promise<void> {
  await expect(async () => {
    await page.keyboard.press(tecla);
    await expect(janela).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 15_000 });
}

async function criarConsumidor(page: Page, nome: string): Promise<void> {
  await page.goto("/parceiros/novo");
  await page.getByLabel("Tipo de pessoa").selectOption("foreign");
  await page.getByLabel("Razão social").fill(nome);
  await page.getByRole("button", { name: "Cadastrar" }).click();
  await expect(page.getByRole("heading", { name: nome })).toBeVisible();
}

async function criarProdutoComSaldo(page: Page, sku: string, nome: string): Promise<void> {
  await page.goto("/produtos/novo");
  await page.getByLabel("Código (SKU)").fill(sku);
  await page.getByLabel("Nome").first().fill(nome);
  await page.getByLabel("Preço de venda").fill("3.50");
  await page.getByRole("button", { name: "Cadastrar" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Produto salvo." })).toBeVisible();

  await page.goto("/estoque");
  const lancamento = page.locator("form").filter({ hasText: "Lançar movimento" });
  await lancamento.getByLabel(/^Produto/).fill(sku);
  await lancamento.getByLabel(/^Depósito/).selectOption({ index: 1 });
  await lancamento.getByLabel(/^Quantidade/).fill("50");
  await lancamento.getByRole("button", { name: "Lançar" }).click();
  await expect(page.getByRole("status")).toContainText("Saldo agora");
}

async function saldoNaLista(page: Page, sku: string): Promise<string> {
  await page.goto("/estoque");
  const filtro = page.locator("form").filter({ hasText: "Ver" }).first();
  await filtro.getByLabel(/^Depósito/).selectOption({ index: 1 });
  await filtro.getByRole("button", { name: "Ver" }).click();
  const linha = page.getByRole("table").getByRole("row").filter({ hasText: sku });
  await expect(linha).toBeVisible();
  return (await linha.textContent()) ?? "";
}

test("o turno pela tela: abre, bipa, cobra, sangra e fecha conferindo", async ({ page }) => {
  const marca = Date.now().toString().slice(-6);
  const sku = `PDV${marca}`;
  const consumidor = `Consumidor ${marca}`;

  await entrar(page);
  await garantirUnidade(page);
  await garantirDeposito(page);
  await criarConsumidor(page, consumidor);
  await criarProdutoComSaldo(page, sku, `Água mineral ${marca}`);

  // O TERMINAL e o CONSUMIDOR PADRAO: sem os dois, o balcao nao vende - e a
  // tela diz qual dos dois falta, em vez de recusar sem explicar.
  await page.goto("/pdv/terminais");
  const terminal = page.locator("form").filter({ hasText: "Cadastrar terminal" });
  await terminal.getByLabel(/^Código/).fill(`CX${marca}`);
  await terminal.getByLabel(/^Nome/).fill(`Caixa ${marca}`);
  await terminal.getByLabel(/^Depósito/).selectOption({ index: 1 });
  await terminal.getByRole("button", { name: "Cadastrar" }).click();
  await expect(terminal.getByRole("status")).toContainText("Terminal cadastrado");

  const preferencia = page.locator("form").filter({ hasText: "Consumidor padrão" });
  await preferencia.getByLabel(/^Cliente/).selectOption({ label: consumidor });
  await preferencia.getByRole("button", { name: "Salvar" }).click();
  // Escopado ao formulario: a pagina tem DOIS avisos - o do terminal recem
  // cadastrado continua na tela -, e `getByRole` sem escopo pega o primeiro.
  await expect(preferencia.getByRole("status")).toContainText("Consumidor padrão definido");

  // ABRIR o turno, com o fundo de troco contado.
  await page.goto("/pdv");
  await page.getByLabel(/Fundo de troco/).fill("100.00");
  await page.getByRole("button", { name: "Abrir caixa" }).click();
  await expect(page.getByRole("heading", { name: /^Caixa CX/ })).toBeVisible();
  await expect(page.getByText("R$ 100,00").first()).toBeVisible();

  // BIPAR. O codigo vira produto por consulta EXATA no servidor - a mesma que a
  // venda usa -, e a linha aparece com descricao e preco.
  await page.getByLabel(/Código de barras/).fill(sku);
  await page.getByLabel(/Código de barras/).press("Enter");
  // O nome aparece na faixa do ultimo produto e na lista; confere na lista.
  await expect(
    page.getByRole("region", { name: "Itens da venda" }).getByText(`Água mineral ${marca}`),
  ).toBeVisible();

  // Duas garrafas: 2 x 3,50 = 7,00.
  await page.getByLabel(`Quantidade de Água mineral ${marca}`).fill("2");

  // EM ESPERA: o cliente lembrou da vela. F4 guarda a venda e libera o caixa;
  // F6 lista e retoma, com os itens e as quantidades de volta.
  await page.keyboard.press("F4");
  const guardar = page.getByRole("dialog", { name: "Colocar em espera" });
  await guardar.getByLabel(/Nome para lembrar/).fill("cliente da vela");
  await guardar.getByRole("button", { name: "Colocar em espera" }).click();
  await expect(page.getByText("Nenhum item nesta venda.")).toBeVisible();
  await expect(page.getByRole("button", { name: /Em espera \(1\)/ })).toBeVisible();

  await page.keyboard.press("F6");
  const lista = page.getByRole("dialog", { name: "Vendas em espera" });
  await lista.getByRole("button", { name: "Retomar cliente da vela" }).click();
  await expect(page.getByLabel(`Quantidade de Água mineral ${marca}`)).toHaveValue("2");

  // COBRAR em dinheiro, com troco.
  // F2 abre o Receber com o total ja na primeira forma; o cliente deu 10.
  await page.keyboard.press("F2");
  const receber = page.getByRole("dialog", { name: "Receber" });
  await expect(receber.getByLabel("Valor pago")).toHaveValue("7.00");
  await receber.getByLabel("Valor pago").fill("10.00");
  await expect(page.getByLabel("Troco a devolver")).toHaveText("R$ 3,00");

  await page.getByRole("button", { name: "Finalizar venda" }).click();
  const cupom = page.getByRole("region", { name: /^Venda PED/ });
  await expect(cupom).toBeVisible();
  // O troco do CUPOM vem da API, e nao da previa: se os dois discordassem, o
  // operador entregaria o troco errado com o cliente na frente.
  await expect(cupom).toContainText("R$ 3,00");
  await expect(cupom).toContainText("R$ 7,00");

  // MONITOR (F8): a venda aparece uma vez, e o dinheiro entra LIQUIDO do troco.
  await page.keyboard.press("F8");
  const monitor = page.getByRole("dialog", { name: "Monitor de vendas" });
  await expect(monitor.getByRole("region", { name: "Vendas do caixa" })).toContainText(/PED/);
  await expect(
    monitor.getByRole("region", { name: "Entradas por forma de pagamento" }),
  ).toContainText(/Dinheiro\s*R\$\s*7,00/);
  await page.keyboard.press("Escape");

  // A mercadoria SAIU do deposito: 50 - 2 = 48.
  expect(await saldoNaLista(page, sku)).toContain("48");

  // SANGRIA.
  await page.goto("/pdv");
  // A gaveta abre numa janela (F9): nao divide a tela com a venda.
  const gaveta = page.getByRole("dialog", { name: "Movimentações do caixa" });
  await atalho(page, "F9", gaveta);
  await gaveta.getByLabel(/^Tipo/).selectOption("withdrawal");
  await gaveta.getByLabel(/^Valor/).fill("50.00");
  await gaveta.getByLabel(/^Motivo/).fill("Envio ao cofre");
  await gaveta.getByRole("button", { name: "Registrar" }).click();
  await expect(page.getByRole("status")).toContainText("Sangria registrada");

  // FECHAR. Esperado: 100 + 10 - 3 - 50 = 57. Contou 55: falta de 2.
  await page.goto("/pdv");
  const fechamento = page.getByRole("dialog", { name: "Fechar o caixa" });
  await atalho(page, "F10", fechamento);
  await expect(fechamento).toContainText("R$ 57,00");
  await fechamento.getByLabel(/Valor contado/).fill("55.00");
  await fechamento.getByLabel(/Justificativa/).fill("Falta de 2,00 sem explicação");
  // Fechar leva para a FICHA do turno: a conferencia GRAVADA e o que o operador
  // precisa ver, e ficar em `/pdv` mostraria o formulario de abertura no lugar.
  await fechamento.getByRole("button", { name: "Fechar caixa" }).click();
  await expect(page.getByRole("heading", { name: /^Caixa CX/ })).toBeVisible();
  await expect(page.getByText("Fechado", { exact: true })).toBeVisible();
  await expect(page.getByLabel("Diferença apurada")).toHaveText("-R$ 2,00");
  await expect(page.getByText("Falta de 2,00 sem explicação")).toBeVisible();
  // Cartao e pix NAO entram na conferencia, e a tela diz isso: contá-los faria
  // toda sessao fechar com sobra do valor exato das vendas eletronicas.
  await expect(page.getByText(/não entram na conferência/)).toBeVisible();
});

test("o código que não existe não vira linha no cupom", async ({ page }) => {
  await entrar(page);
  await page.goto("/pdv");

  // Um turno ja aberto pelo teste anterior seria dependencia de ordem; este
  // caso so precisa da tela do balcao, entao abre o proprio.
  const abertura = page.getByRole("button", { name: "Abrir caixa" });
  if (await abertura.isVisible()) {
    await page.getByLabel(/Fundo de troco/).fill("0");
    await abertura.click();
  }

  await page.getByLabel(/Código de barras/).fill("0000000000000");
  await page.getByLabel(/Código de barras/).press("Enter");

  // Recusa VISIVEL, e nao linha em branco: afirmar que o produto nao existe
  // quando ele existe seria pior, e por isso a consulta e exata no banco.
  // `p[role=alert]`, e nao `getByRole("alert")`: o anunciador de rota do Next e
  // um `div[role=alert]` vazio que existe em toda pagina, e casaria junto.
  await expect(page.locator('p[role="alert"]')).toContainText(/Nenhum produto com o código/);
  await expect(page.getByText("Bipe o primeiro produto")).toBeVisible();
});

test("o desconto de Pix configurado na tela chega ao caixa e ao cupom", async ({ page }) => {
  const marca = Date.now().toString().slice(-6);
  const sku = `PIX${marca}`;
  const consumidor = `Consumidor Pix ${marca}`;

  await entrar(page);
  await garantirUnidade(page);
  await garantirDeposito(page);
  await criarConsumidor(page, consumidor);
  await criarProdutoComSaldo(page, sku, `Vela votiva ${marca}`);

  // A REGRA da loja, em Administracao > Descontos.
  await page.goto("/configuracoes/descontos");
  const regra = page.locator("form").filter({ hasText: "Vale para" });
  await regra.getByLabel(/^Desconto \(%\)/).fill("10");
  await regra.getByLabel("Dinheiro").check();
  await regra.getByLabel("Pix").check();
  await regra.getByRole("button", { name: "Salvar" }).click();
  await expect(page.getByRole("status")).toContainText("Desconto de pagamento gravado");

  await page.goto("/pdv/terminais");
  const terminal = page.locator("form").filter({ hasText: "Cadastrar terminal" });
  await terminal.getByLabel(/^Código/).fill(`PX${marca}`);
  await terminal.getByLabel(/^Nome/).fill(`Caixa Pix ${marca}`);
  await terminal.getByLabel(/^Depósito/).selectOption({ index: 1 });
  await terminal.getByRole("button", { name: "Cadastrar" }).click();
  await expect(terminal.getByRole("status")).toContainText("Terminal cadastrado");
  const preferencia = page.locator("form").filter({ hasText: "Consumidor padrão" });
  await preferencia.getByLabel(/^Cliente/).selectOption({ label: consumidor });
  await preferencia.getByRole("button", { name: "Salvar" }).click();
  await expect(preferencia.getByRole("status")).toContainText("Consumidor padrão definido");

  // Com mais de um terminal na empresa, o caixa e escolhido pela URL.
  await page.goto("/pdv");
  await page.getByRole("link", { name: new RegExp(`Caixa Pix ${marca}`) }).click();
  await page.getByLabel(/Fundo de troco/).fill("0");
  await page.getByRole("button", { name: "Abrir caixa" }).click();
  await expect(page.getByRole("heading", { name: new RegExp(`Caixa Pix ${marca}`) })).toBeVisible();

  await page.getByLabel(/Código de barras/).fill(sku);
  await page.getByLabel(/Código de barras/).press("Enter");
  await expect(
    page.getByRole("region", { name: "Itens da venda" }).getByText(`Vela votiva ${marca}`),
  ).toBeVisible();
  await page.getByLabel(`Quantidade de Vela votiva ${marca}`).fill("2");

  // 2 x 3,50 = 7,00; no Pix, 6,30.
  // O desconto e escolhido no Receber (F2), junto com a forma de pagamento.
  await page.keyboard.press("F2");
  await page.getByLabel(/Desconto para Dinheiro ou Pix \(10%\)/).check();
  await expect(page.getByLabel("Desconto de pagamento")).toContainText("0,70");
  await page.getByRole("button", { name: "Adicionar forma" }).click();
  await page.getByLabel("Forma de pagamento").selectOption("pix");
  await expect(page.getByLabel("Valor pago")).toHaveValue("6.30");
  await page.getByRole("button", { name: "Finalizar venda" }).click();

  const cupom = page.getByRole("region", { name: /^Venda PED/ });
  await expect(cupom).toBeVisible();
  // O total do cupom vem da API: se a previa da tela divergisse, a venda seria
  // recusada antes de gravar, e o cupom nao apareceria.
  await expect(cupom).toContainText("R$ 6,30");
  await expect(cupom).toContainText("R$ 0,70");

  // A regra volta a zero: as outras suites deste banco nao a esperam.
  await page.goto("/configuracoes/descontos");
  await regra.getByLabel(/^Desconto \(%\)/).fill("0");
  await regra.getByRole("button", { name: "Salvar" }).click();
  await expect(page.getByRole("status")).toContainText("Desconto de pagamento gravado");
});

test("cartao fidelidade: a compra da selo ao cliente, e o premio sai numa compra so", async ({
  page,
}) => {
  const marca = Date.now().toString().slice(-6);
  const sku = `FID${marca}`;
  const fiel = `Cliente Fiel ${marca}`;

  await entrar(page);
  await garantirUnidade(page);
  await garantirDeposito(page);
  await criarConsumidor(page, `Consumidor Fid ${marca}`);
  await criarConsumidor(page, fiel);
  await criarProdutoComSaldo(page, sku, `Vela de sete dias ${marca}`);

  // Regra pequena para caber no teste: um selo a cada R$ 50, dois selos valem R$ 5.
  await page.goto("/vendas/fidelidade");
  await page.getByLabel("Cartão fidelidade ligado").check();
  await page.getByLabel("Um selo a cada (R$)").fill("50");
  await page.getByLabel("Selos para o prêmio").fill("2");
  await page.getByLabel("Valor do prêmio (R$)").fill("5");
  await page.getByRole("button", { name: "Salvar" }).click();
  await expect(page.getByRole("status")).toContainText("Regra do cartão gravada");

  await page.goto("/pdv/terminais");
  const terminal = page.locator("form").filter({ hasText: "Cadastrar terminal" });
  await terminal.getByLabel(/^Código/).fill(`FD${marca}`);
  await terminal.getByLabel(/^Nome/).fill(`Caixa Fiel ${marca}`);
  await terminal.getByLabel(/^Depósito/).selectOption({ index: 1 });
  await terminal.getByRole("button", { name: "Cadastrar" }).click();
  await expect(terminal.getByRole("status")).toContainText("Terminal cadastrado");
  const preferencia = page.locator("form").filter({ hasText: "Consumidor padrão" });
  await preferencia.getByLabel(/^Cliente/).selectOption({ label: `Consumidor Fid ${marca}` });
  await preferencia.getByRole("button", { name: "Salvar" }).click();
  await expect(preferencia.getByRole("status")).toContainText("Consumidor padrão definido");

  await page.goto("/pdv");
  await page.getByRole("link", { name: new RegExp(`Caixa Fiel ${marca}`) }).click();
  await page.getByLabel(/Fundo de troco/).fill("0");
  await page.getByRole("button", { name: "Abrir caixa" }).click();
  await expect(
    page.getByRole("heading", { name: new RegExp(`Caixa Fiel ${marca}`) }),
  ).toBeVisible();

  async function identificar(): Promise<void> {
    await page.getByLabel("Cliente (cartão fidelidade)").fill(fiel);
    await page.getByLabel("Cliente (cartão fidelidade)").press("Enter");
    await page.getByRole("button", { name: fiel }).click();
  }

  // Primeira compra: 30 x 3,50 = 105,00 -> dois selos (os R$ 5 nao sobram).
  // O cliente se identifica no Receber (F2), como no balcao: depois dos itens.
  await page.getByLabel(/Código de barras/).fill(sku);
  await page.getByLabel(/Código de barras/).press("Enter");
  await page.getByLabel(`Quantidade de Vela de sete dias ${marca}`).fill("30");
  await page.keyboard.press("F2");
  await identificar();
  await expect(page.getByLabel("Selos do cartão")).toContainText("0 de 2 selos");
  await expect(page.getByText("Esta compra dá 2 selos.")).toBeVisible();
  await page.getByRole("button", { name: "Adicionar forma" }).click();
  await page.getByLabel("Forma de pagamento").selectOption("cash");
  await page.getByRole("button", { name: "Finalizar venda" }).click();
  await expect(page.getByRole("region", { name: /^Venda PED/ })).toContainText("R$ 105,00");
  await page.getByRole("button", { name: "Fechar", exact: true }).click();

  // Segunda compra: o cartao cheio; o premio abate R$ 5 de 7,00.
  await page.getByLabel(/Código de barras/).fill(sku);
  await page.getByLabel(/Código de barras/).press("Enter");
  await page.getByLabel(`Quantidade de Vela de sete dias ${marca}`).fill("2");
  await page.keyboard.press("F2");
  await identificar();
  await expect(page.getByLabel("Selos do cartão")).toContainText("2 de 2 selos");
  await expect(page.getByText("prêmio disponível")).toBeVisible();
  await page.getByLabel(/Usar o prêmio do cartão/).check();
  await page.getByRole("button", { name: "Adicionar forma" }).click();
  await page.getByLabel("Forma de pagamento").selectOption("cash");
  await expect(page.getByLabel("Valor pago")).toHaveValue("2.00");
  await page.getByRole("button", { name: "Finalizar venda" }).click();
  await expect(page.getByRole("region", { name: /^Venda PED/ })).toContainText("R$ 2,00");

  // O cartao ficou vazio: o premio nao se usa aos poucos.
  await page.goto("/vendas/fidelidade");
  await expect(page.getByText(fiel)).toHaveCount(0);

  // A regra volta a desligada: as outras suites deste banco nao a esperam.
  await page.getByLabel("Cartão fidelidade ligado").uncheck();
  await page.getByRole("button", { name: "Salvar" }).click();
  await expect(page.getByRole("status")).toContainText("Regra do cartão gravada");
});

test("troca e conta do cliente: o que voltou vira crédito, o crédito paga, e o crediário recebe", async ({
  page,
}) => {
  const marca = Date.now().toString().slice(-6);
  const sku = `TRC${marca}`;
  const cliente = `Cliente Troca ${marca}`;
  const produto = `Vela branca ${marca}`;

  await entrar(page);
  await garantirUnidade(page);
  await garantirDeposito(page);
  await criarConsumidor(page, `Consumidor Trc ${marca}`);
  await criarConsumidor(page, cliente);
  await criarProdutoComSaldo(page, sku, produto);

  await page.goto("/pdv/terminais");
  const terminal = page.locator("form").filter({ hasText: "Cadastrar terminal" });
  await terminal.getByLabel(/^Código/).fill(`TR${marca}`);
  await terminal.getByLabel(/^Nome/).fill(`Caixa Troca ${marca}`);
  await terminal.getByLabel(/^Depósito/).selectOption({ index: 1 });
  await terminal.getByRole("button", { name: "Cadastrar" }).click();
  await expect(terminal.getByRole("status")).toContainText("Terminal cadastrado");
  const preferencia = page.locator("form").filter({ hasText: "Consumidor padrão" });
  await preferencia.getByLabel(/^Cliente/).selectOption({ label: `Consumidor Trc ${marca}` });
  await preferencia.getByRole("button", { name: "Salvar" }).click();
  await expect(preferencia.getByRole("status")).toContainText("Consumidor padrão definido");

  await page.goto("/pdv");
  await page.getByRole("link", { name: new RegExp(`Caixa Troca ${marca}`) }).click();
  await page.getByLabel(/Fundo de troco/).fill("0");
  await page.getByRole("button", { name: "Abrir caixa" }).click();
  await expect(
    page.getByRole("heading", { name: new RegExp(`Caixa Troca ${marca}`) }),
  ).toBeVisible();

  async function identificar(): Promise<void> {
    await page.getByLabel("Cliente (cartão fidelidade)").fill(cliente);
    await page.getByLabel("Cliente (cartão fidelidade)").press("Enter");
    await page.getByRole("button", { name: cliente }).click();
  }

  // TROCA SEM LEVAR NADA (F7): o cliente devolve duas velas (2 x 3,50) e o
  // valor vira credito na loja dele.
  await page.keyboard.press("F7");
  const troca = page.getByRole("dialog", { name: "Troca de mercadoria" });
  await identificar();
  await troca.getByLabel("Código do produto devolvido").fill(sku);
  await troca.getByLabel("Código do produto devolvido").press("Enter");
  await troca.getByLabel(`Quantidade devolvida de ${produto}`).fill("2");
  await expect(troca.getByLabel("Resumo da troca")).toContainText("R$ 7,00");
  await troca.getByRole("button", { name: "Guardar como crédito na loja" }).click();
  await expect(page.getByRole("status")).toContainText("R$ 7,00 de crédito na loja");

  // O CREDITO PAGA: tres velas (10,50), 7,00 no credito e 3,50 em dinheiro.
  await page.getByLabel(/Código de barras/).fill(sku);
  await page.getByLabel(/Código de barras/).press("Enter");
  await page.getByLabel(`Quantidade de ${produto}`).fill("3");
  await page.keyboard.press("F2");
  const receber = page.getByRole("dialog", { name: "Receber" });
  await identificar();
  await expect(receber).toContainText("R$ 7,00 de crédito na loja");
  await receber.getByRole("button", { name: "Adicionar forma" }).click();
  await receber.getByLabel("Forma de pagamento").selectOption("store_credit");
  await receber.getByLabel("Valor pago").fill("7.00");
  await receber.getByRole("button", { name: "Adicionar forma" }).click();
  await expect(receber.getByLabel("Valor pago").nth(1)).toHaveValue("3.50");
  await receber.getByRole("button", { name: "Finalizar venda" }).click();
  await expect(page.getByRole("region", { name: /^Venda PED/ })).toContainText("R$ 10,50");
  await page.getByRole("button", { name: "Fechar", exact: true }).click();

  // LIBERAR O CREDIARIO: quem administra define o limite na conta do cliente.
  await page.goto("/pdv/contas");
  await page.getByRole("link", { name: cliente }).click();
  await expect(page.getByText("sem crédito e sem dívida")).toBeVisible();
  await page.getByLabel("Pode dever até (R$)").fill("20");
  await page.getByRole("button", { name: "Salvar limite" }).click();
  await expect(page.getByRole("status")).toContainText("Limite do crediário salvo");

  // COMPRA NO CREDIARIO: duas velas (7,00) na caderneta.
  await page.goto("/pdv");
  await page.getByRole("link", { name: new RegExp(`Caixa Troca ${marca}`) }).click();
  await page.getByLabel(/Código de barras/).fill(sku);
  await page.getByLabel(/Código de barras/).press("Enter");
  await page.getByLabel(`Quantidade de ${produto}`).fill("2");
  await page.keyboard.press("F2");
  await identificar();
  await expect(receber).toContainText("Cabe R$ 20,00 no crediário");
  await receber.getByRole("button", { name: "Adicionar forma" }).click();
  await receber.getByLabel("Forma de pagamento").selectOption("account");
  await receber.getByRole("button", { name: "Finalizar venda" }).click();
  await expect(page.getByRole("region", { name: /^Venda PED/ })).toContainText("R$ 7,00");
  await page.getByRole("button", { name: "Fechar", exact: true }).click();

  // RECEBER O CREDIARIO em dinheiro: entra na gaveta.
  await page.getByRole("button", { name: "Receber crediário" }).click();
  const crediario = page.getByRole("dialog", { name: "Receber crediário" });
  await crediario.getByLabel(/Nome, CPF ou telefone/).fill(cliente);
  await crediario.getByRole("button", { name: "Buscar" }).click();
  await crediario.getByRole("button", { name: cliente }).click();
  await expect(crediario).toContainText("deve R$ 7,00 no crediário");
  await expect(crediario.getByLabel("Valor recebido")).toHaveValue("7.00");
  await crediario.getByRole("button", { name: "Receber" }).click();
  await expect(page.getByRole("status")).toContainText("sem crédito e sem dívida");

  // A GAVETA conta os 3,50 da venda e os 7,00 do crediario.
  await page.keyboard.press("F10");
  await expect(page.getByRole("dialog", { name: "Fechar o caixa" })).toContainText("R$ 10,50");
  await page.keyboard.press("Escape");

  // O ESTOQUE: 50 + 2 (voltaram na troca) - 3 - 2 = 47.
  expect(await saldoNaLista(page, sku)).toContain("47");
});

test("orçamento rápido: monta com nome e telefone, sai na folha e é puxado no caixa", async ({
  page,
}) => {
  const marca = Date.now().toString().slice(-6);
  const sku = `ORC${marca}`;
  const produto = `Terço de madeira ${marca}`;
  const cliente = `Cliente Zap ${marca}`;

  await entrar(page);
  await garantirUnidade(page);
  await garantirDeposito(page);
  await criarConsumidor(page, `Consumidor Orc ${marca}`);
  await criarProdutoComSaldo(page, sku, produto);

  // O ORCAMENTO RAPIDO: cliente novo so com nome e telefone, tres tercos.
  await page.goto("/vendas/orcamento-rapido");
  await page.getByLabel("Nome", { exact: true }).fill(cliente);
  await page.getByLabel("Telefone (WhatsApp)").fill("(11) 98765-4321");
  await page.getByLabel("Código do produto").fill(sku);
  await page.getByLabel("Código do produto").press("Enter");
  await page.getByLabel(`Quantidade de ${produto}`).fill("3");
  await expect(page.getByLabel("Total do orçamento")).toContainText("R$ 10,50");
  await page.getByRole("button", { name: "Gerar orçamento" }).click();

  // A FOLHA: loja, cliente, itens, validade e o envio pelo WhatsApp.
  const folha = page.getByRole("article", { name: /^Orçamento / });
  await expect(folha).toContainText(cliente);
  await expect(folha).toContainText(produto);
  await expect(folha).toContainText("Válido até");
  await expect(folha).toContainText("R$ 10,50");
  await expect(page.getByRole("link", { name: "Enviar pelo WhatsApp" })).toHaveAttribute(
    "href",
    /^https:\/\/wa\.me\/5511987654321\?text=/,
  );
  const numero = ((await folha.getAttribute("aria-label")) ?? "").replace("Orçamento ", "");
  expect(numero).toMatch(/\d/);

  // O CAIXA puxa o orcamento: itens e cliente voltam sem redigitar.
  await page.goto("/pdv/terminais");
  const terminal = page.locator("form").filter({ hasText: "Cadastrar terminal" });
  await terminal.getByLabel(/^Código/).fill(`OR${marca}`);
  await terminal.getByLabel(/^Nome/).fill(`Caixa Orc ${marca}`);
  await terminal.getByLabel(/^Depósito/).selectOption({ index: 1 });
  await terminal.getByRole("button", { name: "Cadastrar" }).click();
  await expect(terminal.getByRole("status")).toContainText("Terminal cadastrado");
  const preferencia = page.locator("form").filter({ hasText: "Consumidor padrão" });
  await preferencia.getByLabel(/^Cliente/).selectOption({ label: `Consumidor Orc ${marca}` });
  await preferencia.getByRole("button", { name: "Salvar" }).click();
  await expect(preferencia.getByRole("status")).toContainText("Consumidor padrão definido");

  await page.goto("/pdv");
  await page.getByRole("link", { name: new RegExp(`Caixa Orc ${marca}`) }).click();
  await page.getByLabel(/Fundo de troco/).fill("0");
  await page.getByRole("button", { name: "Abrir caixa" }).click();
  await page.getByRole("button", { name: "Orçamentos" }).click();
  const janela = page.getByRole("dialog", { name: "Puxar orçamento" });
  await janela.getByRole("button", { name: `Puxar ${numero}` }).click();
  await expect(page.getByLabel(`Quantidade de ${produto}`)).toHaveValue("3");
  await expect(page.getByRole("status")).toContainText(`Orçamento ${numero} na tela`);

  await page.keyboard.press("F2");
  const receber = page.getByRole("dialog", { name: "Receber" });
  await expect(receber).toContainText(cliente);
  await receber.getByLabel("Forma de pagamento").selectOption("debit");
  await receber.getByRole("button", { name: "Finalizar venda" }).click();
  await expect(page.getByRole("region", { name: /^Venda PED/ })).toContainText("R$ 10,50");
  await page.getByRole("button", { name: "Fechar", exact: true }).click();

  // O orcamento virou venda: nao aparece mais para puxar de novo.
  await page.getByRole("button", { name: "Orçamentos" }).click();
  await expect(janela).not.toContainText("Carregando");
  await expect(janela.getByRole("button", { name: `Puxar ${numero}` })).toHaveCount(0);
});
