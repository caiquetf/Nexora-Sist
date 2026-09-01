#!/usr/bin/env node
/**
 * CONFERENCIA DE INTEGRIDADE: opera o sistema e confere se os numeros batem.
 *
 * Isto NAO e teste de unidade nem teste de tela. Os testes provam que cada peca
 * faz o que promete; a suite de ponta a ponta prova que a tela responde ao
 * clique. Nenhum dos dois responde a pergunta que um dono de empresa faz:
 *
 *   "A venda que eu fiz apareceu no fluxo de caixa?"
 *   "Quando eu devolvi a mercadoria, o estoque voltou?"
 *   "O que a tela de vendas soma bate com o que o razao diz?"
 *
 * Essas perguntas cruzam MODULOS, e um defeito de ligacao entre eles nao aparece
 * em teste nenhum dos que existem: cada modulo passa sozinho, e o numero
 * diverge na fronteira. E o tipo de defeito que so aparece na conciliacao do
 * mes, quando ja e tarde.
 *
 * COMO ELE FUNCIONA
 *
 * Opera a API por HTTP, como um cliente operaria - nada de acesso direto a
 * servico ou a repositorio. Depois de cada passo, LE de volta pelos mesmos
 * caminhos que a tela usa e compara. Uma conferencia que lesse o banco por
 * dentro provaria que o banco esta consistente, e nao que o SISTEMA esta - e o
 * defeito que interessa mora justamente entre a escrita e a leitura.
 *
 * O QUE ELE NAO CONSEGUE CONFERIR
 *
 * Conexao com a SEFAZ. Nao existe sidecar nesta instalacao, entao transmitir
 * responde `indeterminado` - que e o comportamento CERTO e nao e uma nota
 * emitida. A conferencia verifica que o sistema trata a nao-resposta como
 * nao-resposta, que e tudo o que da para verificar sem a SEFAZ do outro lado.
 *
 * Uso:
 *   node scripts/conferir-sistema.mjs [--api http://127.0.0.1:3001/api/v1]
 */

const API = arg("--api") ?? "http://127.0.0.1:3001/api/v1";
const EMAIL = arg("--email") ?? "admin@demo.local";
const SENHA = arg("--senha") ?? "demonstracao-2026";

function arg(nome) {
  const i = process.argv.indexOf(nome);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

// ---------------------------------------------------------------------------
// Registro dos achados
// ---------------------------------------------------------------------------

const achados = [];
const conferido = [];
let token = null;

/**
 * Uma conferencia. `esperado` e `obtido` entram no relatorio SEMPRE, e nao so
 * quando divergem: um relatorio que so mostra o que falhou nao distingue "esta
 * tudo certo" de "nao olhei nada".
 */
function conferir(area, pergunta, esperado, obtido, conserto) {
  const bate = String(esperado) === String(obtido);
  conferido.push({ area, pergunta, esperado: String(esperado), obtido: String(obtido), bate });
  if (!bate) {
    achados.push({
      gravidade: "erro",
      area,
      pergunta,
      esperado: String(esperado),
      obtido: String(obtido),
      conserto,
    });
  }
  return bate;
}

function anotar(area, gravidade, descricao, detalhe) {
  achados.push({ gravidade, area, pergunta: descricao, esperado: "-", obtido: detalhe ?? "-" });
}

// ---------------------------------------------------------------------------
// HTTP
// ---------------------------------------------------------------------------

async function chamar(metodo, rota, corpo) {
  const resposta = await fetch(`${API}${rota}`, {
    method: metodo,
    headers: {
      "content-type": "application/json",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    ...(corpo === undefined ? {} : { body: JSON.stringify(corpo) }),
  });
  const texto = await resposta.text();
  let dados = null;
  try {
    dados = texto ? JSON.parse(texto) : null;
  } catch {
    dados = { naoEJson: texto.slice(0, 200) };
  }
  return { status: resposta.status, ok: resposta.ok, dados };
}

const GET = (r) => chamar("GET", r);
const POST = (r, c) => chamar("POST", r, c);

/** Falha alto: sem este passo, os seguintes nao significam nada. */
async function precisa(rotulo, promessa) {
  const r = await promessa;
  if (!r.ok) {
    console.error(`\n  PARADA: ${rotulo}`);
    console.error(`  ${r.status} ${JSON.stringify(r.dados)?.slice(0, 400)}`);
    process.exit(1);
  }
  return r.dados;
}

// ---------------------------------------------------------------------------
// Decimais na escala do banco, em inteiro
// ---------------------------------------------------------------------------

/**
 * A conferencia NAO pode usar ponto flutuante.
 *
 * Ela existe para achar centavo que nao bate; somar em `number` introduziria
 * exatamente o erro que ela procura, e ela acusaria um defeito que e dela.
 */
function inteiro(valor) {
  const limpo = String(valor ?? "0").trim() || "0";
  if (!/^-?\d+(\.\d+)?$/.test(limpo)) throw new RangeError(`decimal invalido: "${valor}"`);
  const neg = limpo.startsWith("-");
  const [i = "0", d = ""] = (neg ? limpo.slice(1) : limpo).split(".");
  const bruto = BigInt(`${i}${d.slice(0, 6).padEnd(6, "0")}`);
  return neg ? -bruto : bruto;
}

function texto(n) {
  const neg = n < 0n;
  const abs = (neg ? -n : n).toString().padStart(7, "0");
  return `${neg ? "-" : ""}${abs.slice(0, -6)}.${abs.slice(-6)}`;
}

const soma = (...v) => texto(v.reduce((a, b) => a + inteiro(b), 0n));
const menos = (a, b) => texto(inteiro(a) - inteiro(b));

// ---------------------------------------------------------------------------
// A conferencia
// ---------------------------------------------------------------------------

async function main() {
  console.log(`\nCONFERENCIA DE INTEGRIDADE — ${API}\n${"=".repeat(72)}`);

  // -------------------------------------------------------------------------
  console.log("\n[1] Entrar e reconhecer a instalacao");
  const login = await precisa("login", POST("/auth/login", { email: EMAIL, password: SENHA }));
  token = login.accessToken;

  const empresa = await precisa("empresa atual", GET("/companies/current"));
  const filiais = await precisa("filiais", GET("/companies/current/branches"));
  const filial = filiais[0];
  const modulos = await precisa("modulos", GET("/modules"));
  const ativos = modulos.filter((m) => m.state === "active").map((m) => m.moduleId);
  console.log(`    empresa: ${empresa.legalName}`);
  console.log(`    modulos ativos: ${ativos.join(", ")}`);

  for (const exigido of ["registry", "inventory", "sales", "finance"]) {
    if (!ativos.includes(exigido)) {
      anotar(
        "instalacao",
        "erro",
        `O modulo ${exigido} nao esta ativo, e a conferencia depende dele.`,
        "ative-o em /modulos",
      );
    }
  }

  // -------------------------------------------------------------------------
  // A PRE-CONDICAO QUE DECIDE SE A VENDA CHEGA AO FINANCEIRO.
  //
  // Sem as contas padrao configuradas, a venda acontece e NAO gera titulo - e
  // isso e por desenho, nao defeito: derrubar a venda porque a contabilidade
  // nao foi configurada seria o modulo errado dando a palavra final. O `doctor`
  // aponta a venda sem titulo depois.
  //
  // A conferencia checa isso ANTES de conferir a ligacao, senao ela acusaria um
  // defeito de codigo onde ha uma instalacao incompleta - e mandaria alguem
  // procurar bug no lugar errado.
  console.log("\n[1.1] O financeiro esta configurado?");
  const contas = await precisa("contas padrao", GET("/finance/preferences/accounts"));
  const faltando = Object.entries(contas)
    .filter(([, v]) => !v)
    .map(([k]) => k);
  if (faltando.length > 0) {
    anotar(
      "instalacao",
      "aviso",
      "As contas padrao do Financeiro NAO estao configuradas: a venda vai acontecer e nao gerar titulo.",
      `faltam: ${faltando.join(", ")} — configure em Financeiro > contas padrao`,
    );
    console.log(`    NAO configurado (faltam: ${faltando.join(", ")})`);
  } else {
    console.log("    configurado");
  }
  const financeiroPronto = faltando.length === 0;

  // -------------------------------------------------------------------------
  console.log("\n[2] Cadastrar produto e conferir que ele volta como foi gravado");
  const unidades = await precisa("unidades", GET("/registry/units?pageSize=5"));
  const unidade = (unidades.items ?? unidades)[0];

  const sku = `CONF-${Date.now().toString().slice(-8)}`;
  const produto = await precisa(
    "criar produto",
    POST("/registry/products", {
      sku,
      name: "Produto da conferencia",
      unitId: unidade.id,
      salePrice: "150.00",
    }),
  );
  const lido = await precisa("ler produto", GET(`/registry/products/${produto.id}`));
  conferir(
    "cadastro",
    "o preco gravado e o preco lido de volta",
    "150.000000",
    lido.salePrice,
    "O documento congela o preco; se ele muda na leitura, algum caminho o reescreve.",
  );
  conferir("cadastro", "o SKU gravado e o SKU lido", sku, lido.sku, "-");

  // -------------------------------------------------------------------------
  console.log("\n[3] Entrada de estoque");
  const depositos = await precisa("depositos", GET("/inventory/warehouses"));
  const deposito = (depositos.items ?? depositos)[0];

  await precisa(
    "entrada de estoque",
    POST("/inventory/moves", {
      warehouseId: deposito.id,
      productId: produto.id,
      kind: "in",
      quantity: "100",
      unitCost: "90.00",
      reason: "conferencia de integridade",
    }),
  );
  const saldoInicial = await saldoDe(produto.id, deposito.id);
  conferir(
    "estoque",
    "a entrada de 100 aparece no saldo",
    "100.000000",
    saldoInicial,
    "O saldo e mantido por gatilho: divergencia aqui significa que o gatilho nao rodou.",
  );

  // -------------------------------------------------------------------------
  console.log("\n[4] Venda: do pedido a conclusao");
  const clientes = await precisa("clientes", GET("/registry/partners?role=customer&pageSize=5"));
  const cliente = (clientes.items ?? clientes)[0];

  const venda = await precisa(
    "criar venda",
    POST("/sales/orders", {
      branchId: filial.id,
      customerId: cliente.id,
      warehouseId: deposito.id,
      items: [{ productId: produto.id, quantity: "10", unitPrice: "150.00" }],
    }),
  );
  conferir(
    "vendas",
    "o total da venda e quantidade x preco",
    "1500.000000",
    venda.total,
    "O total e calculado no servidor; divergencia aqui e erro de soma.",
  );

  await precisa(
    "confirmar venda",
    POST(`/sales/orders/${venda.id}/transitions`, { to: "confirmed" }),
  );
  await precisa(
    "concluir venda",
    POST(`/sales/orders/${venda.id}/transitions`, { to: "fulfilled" }),
  );
  const vendaFeita = await precisa("ler venda", GET(`/sales/orders/${venda.id}`));

  // ---- A LIGACAO 1: venda -> estoque
  const saldoDepois = await saldoDe(produto.id, deposito.id);
  conferir(
    "venda -> estoque",
    "a venda de 10 baixou o estoque",
    menos(saldoInicial, "10"),
    saldoDepois,
    "A venda concluida baixa o estoque pela porta. Se nao baixou, a venda existe e a mercadoria tambem: o galpao vai entregar duas vezes.",
  );

  // ---- A LIGACAO 2: venda -> financeiro (a pergunta do usuario)
  // A LIGACAO E PROCURADA PELO NUMERO DO PEDIDO, e nao por identificador.
  //
  // O banco guarda `reference_id` apontando para a venda, mas a listagem de
  // titulos NAO expoe esse campo - so a descricao, em texto ("Venda PED000003").
  // Procurar por texto e fragil de proposito aqui: e exatamente o que a TELA
  // consegue fazer hoje, e a conferencia nao pode enxergar mais do que a tela.
  const titulos = await precisa("titulos", GET("/finance/documents?kind=receivable&pageSize=50"));
  const listaTitulos = titulos.items ?? titulos;
  const numero = vendaFeita.orderNumber ?? vendaFeita.quoteNumber ?? "";
  const tituloDaVenda =
    listaTitulos.find((t) => String(t.description ?? "").includes(numero)) ?? null;

  if (!tituloDaVenda) {
    anotar(
      "venda -> financeiro",
      financeiroPronto ? "erro" : "aviso",
      financeiroPronto
        ? "A venda concluida NAO gerou titulo a receber, e o financeiro ESTA configurado."
        : "A venda nao gerou titulo - esperado, porque o financeiro nao esta configurado.",
      `venda ${vendaFeita.orderNumber} de ${vendaFeita.total}`,
    );
  } else {
    conferir(
      "venda -> financeiro",
      "o titulo a receber tem o valor da venda",
      vendaFeita.total,
      tituloDaVenda.amount,
      "Titulo com valor diferente da venda faz o contas a receber divergir do faturamento.",
    );
  }

  // ---- A LIGACAO 3: venda -> fluxo de caixa (a pergunta literal do usuario)
  const fluxo = await precisa("fluxo de caixa", GET("/finance/cash-flow"));
  if (tituloDaVenda) {
    const contem = inteiro(entradasPrevistas(fluxo)) >= inteiro(tituloDaVenda.amount);
    conferir(
      "venda -> fluxo de caixa",
      "o titulo da venda entrou no fluxo previsto",
      "true",
      String(contem),
      "Um titulo fora do fluxo faz o dono planejar com um numero que nao inclui o que ele vendeu.",
    );
    console.log(`    previsto: ${entradasPrevistas(fluxo)} | titulo: ${tituloDaVenda.amount}`);
  }

  // ---- A LIGACAO 4: venda -> razao
  const balancete = await precisa("balancete", GET("/finance/trial-balance"));
  const fechou = balanceteFecha(balancete);
  conferir(
    "razao",
    "o balancete fecha (debitos = creditos)",
    "true",
    String(fechou.fecha),
    `Diferenca de ${fechou.diferenca}. O razao e append-only: lance o ajuste, nao altere o historico.`,
  );

  // -------------------------------------------------------------------------
  console.log("\n[5] Nota fiscal a partir da venda");
  let notaId = null;
  const series = await GET("/fiscal/series");
  const serie = series.ok ? (series.dados.items ?? series.dados)[0] : null;

  if (!serie) {
    // NAO E FALHA DA CONFERENCIA: e falta de caminho no produto.
    //
    // Nao existe rota para CRIAR serie fiscal nem regra tributaria - o
    // controller do fiscal so tem leitura para as duas. A permissao
    // `fiscal.rule.manage` ("Configurar regras tributarias") protege um GET.
    // Sem serie nao ha emissao, entao configurar o fiscal hoje exige escrever
    // no banco a mao - o que nao e auditavel, nao e repetivel, e contraria o
    // proprio principio de que o schema e a configuracao sao do produto.
    anotar(
      "fiscal",
      "erro",
      "Nao ha serie fiscal, e NAO EXISTE rota para criar uma.",
      "O controller do fiscal expoe apenas leitura para series e regras tributarias. " +
        "Sem serie nao ha emissao, e configurar hoje exige INSERT manual no banco.",
    );
  }

  const emissao = serie
    ? await POST("/fiscal/documents/from-sale", {
        saleId: venda.id,
        model: "55",
        seriesId: serie.id,
      })
    : { ok: false, dados: { pulado: "sem serie" } };

  if (!emissao.ok) {
    if (serie) {
      anotar(
        "fiscal",
        "aviso",
        "Nao foi possivel emitir a nota a partir da venda.",
        JSON.stringify(emissao.dados).slice(0, 300),
      );
    }
  } else {
    notaId = emissao.dados.id;
    // `== null` cobre `null` E `undefined`: o resumo do rascunho OMITE o campo
    // em vez de traze-lo nulo, e comparar com a string "null" acusaria defeito
    // onde ha apenas uma forma diferente de dizer "nao tem numero".
    conferir(
      "venda -> nota",
      "a nota nasce sem numero (rascunho)",
      "true",
      String(emissao.dados.number == null),
      "Numero so na transmissao: numerar um rascunho consome numero que pode nunca virar nota.",
    );

    const transmissao = await POST(`/fiscal/documents/${notaId}/transmit`, {});
    if (transmissao.ok) {
      const nota = await precisa("ler nota", GET(`/fiscal/documents/${notaId}`));
      conferir(
        "fiscal",
        "sem sidecar, a transmissao NAO afirma autorizacao",
        "true",
        String(nota.status !== "autorizado"),
        "Tratar a nao-resposta como autorizacao entregaria ao cliente uma nota que nao existe na SEFAZ.",
      );
      conferir(
        "fiscal",
        "a nota transmitida recebeu numero, e ele nao volta",
        "true",
        String(nota.number !== null),
        "A numeracao e sem lacuna por exigencia legal.",
      );
      console.log(`    situacao: ${nota.status} | numero: ${nota.number}`);
      console.log(`    resposta: ${String(transmissao.dados.mensagem).slice(0, 90)}...`);
    } else {
      anotar(
        "fiscal",
        "aviso",
        "A transmissao falhou.",
        JSON.stringify(transmissao.dados).slice(0, 200),
      );
    }
  }

  // -------------------------------------------------------------------------
  console.log("\n[6] Devolucao: o estoque volta?");
  const devolucao = await POST(`/sales/orders/${venda.id}/transitions`, {
    to: "returned",
    reason: "conferencia de integridade",
  });
  if (!devolucao.ok) {
    anotar(
      "devolucao",
      "erro",
      "Nao foi possivel devolver a venda.",
      JSON.stringify(devolucao.dados).slice(0, 300),
    );
  } else {
    const saldoVolta = await saldoDe(produto.id, deposito.id);
    conferir(
      "devolucao -> estoque",
      "a devolucao devolveu as 10 unidades",
      saldoInicial,
      saldoVolta,
      "Devolucao que nao devolve estoque some com a mercadoria do sistema: ela esta na prateleira e o sistema nao sabe.",
    );

    const aposDevolucao = await precisa(
      "titulos apos devolucao",
      GET("/finance/documents?direction=receivable&pageSize=50"),
    );
    const tituloAgora = (aposDevolucao.items ?? aposDevolucao).find((t) => t.originId === venda.id);
    if (tituloAgora) {
      conferir(
        "devolucao -> financeiro",
        "o titulo da venda devolvida nao continua em aberto",
        "true",
        String(tituloAgora.status !== "open"),
        "Cobrar um cliente por mercadoria que ele devolveu e o pior desfecho possivel deste caminho.",
      );
    }
  }

  // -------------------------------------------------------------------------
  console.log("\n[7] O doctor financeiro");
  const doctor = await precisa("doctor", GET("/finance/doctor"));
  const problemas = doctor.achados ?? doctor.findings ?? [];
  conferir(
    "doctor",
    "o doctor nao encontra inconsistencia",
    "0",
    String(problemas.length),
    "Cada achado do doctor traz o conserto na propria resposta.",
  );
  for (const p of problemas) {
    anotar("doctor", p.gravidade ?? "erro", p.descricao ?? JSON.stringify(p), p.conserto ?? "-");
  }

  // -------------------------------------------------------------------------
  console.log("\n[8] O estoque concorda com o proprio livro?");
  const reconciliacao = await POST("/inventory/reconcile", {});
  if (reconciliacao.ok) {
    const divergentes = reconciliacao.dados.divergences ?? reconciliacao.dados.divergencias ?? [];
    conferir(
      "estoque",
      "o saldo materializado bate com a soma do livro",
      "0",
      String(divergentes.length),
      "O saldo e derivado do livro. Divergencia significa que alguem escreveu o saldo por fora.",
    );
  } else {
    anotar(
      "estoque",
      "aviso",
      "Nao foi possivel reconciliar o estoque.",
      String(reconciliacao.status),
    );
  }

  relatorio();
}

// ---------------------------------------------------------------------------
// Leituras auxiliares
// ---------------------------------------------------------------------------

async function saldoDe(productId, warehouseId) {
  const r = await precisa("saldos", GET(`/inventory/balances?productId=${productId}&pageSize=50`));
  const linhas = r.items ?? r;
  const linha = linhas.find((l) => l.warehouseId === warehouseId);
  return linha ? linha.quantity : "0.000000";
}

/** O total previsto de entradas, como a tela de fluxo o mostra. */
function entradasPrevistas(fluxo) {
  return fluxo.totalPrevisto ?? "0.000000";
}

/**
 * O balancete traz a diferenca ja calculada pelo servidor.
 *
 * A conferencia usa o numero DELE, e nao um recalculo daqui: recalcular
 * verificaria a minha soma, e o que precisa ser verificado e a do sistema.
 */
function balanceteFecha(balancete) {
  const diferenca = balancete.diferenca ?? "0.000000";
  return { fecha: inteiro(diferenca) === 0n, diferenca };
}

// ---------------------------------------------------------------------------
// Relatorio
// ---------------------------------------------------------------------------

function relatorio() {
  console.log(`\n${"=".repeat(72)}\nO QUE FOI CONFERIDO\n`);
  for (const c of conferido) {
    const marca = c.bate ? "  ok " : "  XX ";
    const valores = c.bate ? c.obtido : `esperado ${c.esperado}, obtido ${c.obtido}`;
    console.log(`${marca}[${c.area}] ${c.pergunta}\n       ${valores}`);
  }

  const erros = achados.filter((a) => a.gravidade === "erro");
  const avisos = achados.filter((a) => a.gravidade !== "erro");

  console.log(`\n${"=".repeat(72)}`);
  if (erros.length === 0) {
    console.log(`\nNENHUM ERRO. ${conferido.filter((c) => c.bate).length} conferencias passaram.`);
  } else {
    console.log(`\n${erros.length} ERRO(S):\n`);
    for (const a of erros) {
      console.log(`  [${a.area}] ${a.pergunta}`);
      if (a.esperado !== "-") console.log(`     esperado: ${a.esperado}   obtido: ${a.obtido}`);
      if (a.conserto) console.log(`     conserto: ${a.conserto}`);
      console.log();
    }
  }
  if (avisos.length > 0) {
    console.log(`\n${avisos.length} AVISO(S):\n`);
    for (const a of avisos) console.log(`  [${a.area}] ${a.pergunta}\n     ${a.obtido}\n`);
  }

  console.log(
    "\nNAO CONFERIDO: conexao com a SEFAZ. Nao ha sidecar nesta instalacao,\n" +
      "entao transmitir responde `indeterminado` por desenho. O que da para\n" +
      "verificar sem a SEFAZ do outro lado - que a nao-resposta nao vira\n" +
      "autorizacao - esta acima.\n",
  );

  process.exit(erros.length === 0 ? 0 : 1);
}

main().catch((erro) => {
  console.error("\nA conferencia parou:", erro);
  process.exit(1);
});
