#!/usr/bin/env node
/**
 * Dado de demonstracao, para ter o que olhar no primeiro minuto.
 *
 * Fala com a API por HTTP, e nao com o banco direto. De proposito: assim o dado
 * semeado passa pelas MESMAS validacoes, pelos mesmos guards de permissao e
 * pelas mesmas regras de licenca que o dado digitado na tela. Um seed que
 * escreve direto no banco produz um sistema que so funciona com o dado que ele
 * mesmo criou - e o primeiro cadastro feito a mao encontra uma regra que o seed
 * nunca exercitou.
 *
 * RECUSA rodar em producao. Nao e cerimonia: este script cria empresa, usuario
 * e movimento de estoque, e um "seed de demonstracao" disparado por engano num
 * servidor de cliente e dado falso misturado ao dado real, sem forma de separar
 * um do outro depois.
 *
 *   node scripts/semear-demo.mjs
 *   API_URL=http://localhost:3001 node scripts/semear-demo.mjs
 */

const API = (process.env.API_URL ?? "http://localhost:3001").replace(/\/$/, "");
const BASE = `${API}/api/v1`;

const EMPRESA = {
  legalName: "Comercio Demonstracao LTDA",
  tradeName: "Loja Demo",
  document: "11222333000181",
};
const DONO = {
  name: process.env.DEMO_NOME ?? "Administrador",
  email: process.env.DEMO_EMAIL ?? "admin@demo.local",
  password: process.env.DEMO_SENHA ?? "demonstracao-2026",
};

let token = null;

async function api(caminho, { metodo = "GET", corpo } = {}) {
  const resposta = await fetch(`${BASE}${caminho}`, {
    method: metodo,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    ...(corpo === undefined ? {} : { body: JSON.stringify(corpo) }),
  });

  const texto = await resposta.text();
  const dados = texto ? JSON.parse(texto) : null;

  if (!resposta.ok) {
    // A frase da API e o conserto; escondê-la atras de "erro ao semear" faria
    // quem roda isto abrir o codigo para descobrir o que ja estava escrito.
    const detalhe = dados?.details?.length
      ? ` (${dados.details.map((d) => `${d.field}: ${d.message}`).join("; ")})`
      : "";
    throw new Error(
      `${metodo} ${caminho} -> ${resposta.status} ${dados?.message ?? texto}${detalhe}`,
    );
  }
  return dados;
}

function passo(texto) {
  process.stdout.write(`  ${texto}\n`);
}

async function main() {
  // ---------------------------------------------------------------------
  // As duas recusas
  // ---------------------------------------------------------------------
  if (process.env.NODE_ENV === "production") {
    throw new Error(
      "Este script cria dado de demonstracao e NAO roda em producao. " +
        "Dado falso misturado ao dado real nao tem como ser separado depois.",
    );
  }

  const saude = await api("/health").catch(() => null);
  if (!saude) {
    throw new Error(
      `A API nao respondeu em ${BASE}/health. Suba-a antes (docker compose up, ou pnpm dev).`,
    );
  }

  console.log(`\nSemeando demonstracao em ${API}\n`);

  // ---------------------------------------------------------------------
  // Instalacao
  // ---------------------------------------------------------------------
  const estado = await api("/bootstrap/status");
  if (estado.pending) {
    await api("/bootstrap", {
      metodo: "POST",
      corpo: { company: EMPRESA, owner: DONO, branchName: "Matriz" },
    });
    passo(`empresa "${EMPRESA.tradeName}" e usuario ${DONO.email} criados`);
  } else {
    passo("instalacao ja existia - seguindo com o usuario informado");
  }

  const sessao = await api("/auth/login", {
    metodo: "POST",
    corpo: { email: DONO.email, password: DONO.password },
  });
  if (!sessao.accessToken) {
    throw new Error(
      "O login devolveu mais de uma empresa. Informe DEMO_EMAIL de um usuario de uma empresa so.",
    );
  }
  token = sessao.accessToken;

  const filiais = await api("/companies/current/branches");
  const matriz = filiais[0];
  passo(`filial: ${matriz.name} (${matriz.code})`);

  // O EMITENTE: sem ele nao ha emissao.
  //
  // A chave de acesso da NF-e carrega UF, CNPJ, modelo, serie e numero. Sem UF
  // e CNPJ na filial ela nao se monta, e a emissao recusa - com a frase certa,
  // mas recusa. Preencher aqui e o que separa "o modulo fiscal existe" de "da
  // para emitir uma nota de teste".
  //
  // Dados de FICCAO, de proposito: CNPJ e IE que nao pertencem a ninguem, e o
  // ambiente da serie e homologacao. Uma demonstracao com documento real de
  // empresa real seria dado de terceiro num banco de teste.
  await api(`/companies/current/branches/${matriz.id}`, {
    metodo: "PATCH",
    corpo: {
      document: "11222333000181",
      stateRegistration: "1234567890",
      street: "Rua da Demonstracao",
      number: "100",
      district: "Centro",
      city: "Sao Paulo",
      state: "SP",
      cityCode: "3550308",
      zipCode: "01001000",
      cnae: "4711302",
    },
  }).catch((erro) => {
    passo(`emitente nao preenchido: ${erro.message}`);
    return null;
  });
  passo("emitente da matriz preenchido (dados de ficcao, para homologacao)");

  // ---------------------------------------------------------------------
  // Cadastros
  // ---------------------------------------------------------------------
  // A empresa ja nasce com as unidades comuns (registry:0009): usa as dela.
  const unidades = await api("/registry/units");
  const unidade = unidades.find((u) => u.code === "UN");
  const quilo = unidades.find((u) => u.code === "KG");
  if (!unidade || !quilo) throw new Error("a empresa nasceu sem as unidades padrao UN e KG");
  passo("unidades: UN e KG, das que a empresa ja traz");

  const bebidas = await api("/registry/categories", {
    metodo: "POST",
    corpo: { name: "Bebidas" },
  });
  const mercearia = await api("/registry/categories", {
    metodo: "POST",
    corpo: { name: "Mercearia" },
  });
  passo("categorias: Bebidas e Mercearia");

  const catalogo = [
    {
      sku: "REF-350",
      name: "Refrigerante lata 350ml",
      categoryId: bebidas.id,
      unitId: unidade.id,
      costPrice: "2.10",
      salePrice: "3.50",
      ncm: "22021000",
      saldo: "120",
    },
    {
      sku: "AGU-500",
      name: "Agua mineral 500ml",
      categoryId: bebidas.id,
      unitId: unidade.id,
      costPrice: "0.90",
      salePrice: "2.00",
      ncm: "22011000",
      saldo: "200",
    },
    {
      sku: "CAF-500",
      name: "Cafe torrado e moido 500g",
      categoryId: mercearia.id,
      unitId: unidade.id,
      costPrice: "12.40",
      salePrice: "19.90",
      ncm: "09012100",
      saldo: "60",
    },
    {
      sku: "ARR-5KG",
      name: "Arroz tipo 1 - 5kg",
      categoryId: mercearia.id,
      unitId: unidade.id,
      costPrice: "18.00",
      salePrice: "26.90",
      ncm: "10063021",
      saldo: "45",
    },
    {
      sku: "BAN-KG",
      name: "Banana prata",
      categoryId: mercearia.id,
      unitId: quilo.id,
      costPrice: "3.20",
      salePrice: "6.90",
      ncm: "08039010",
      saldo: "38.500",
    },
  ];

  const produtos = [];
  for (const item of catalogo) {
    const { saldo, ...corpo } = item;
    const criado = await api("/registry/products", { metodo: "POST", corpo });
    produtos.push({ ...criado, saldo });
  }
  passo(`${produtos.length} produtos`);

  const parceiros = [
    {
      roles: ["customer"],
      personType: "individual",
      legalName: "Maria Oliveira",
      document: "39053344705",
      email: "maria@exemplo.com.br",
      icmsTaxpayer: "not_contributor",
    },
    {
      roles: ["customer"],
      personType: "company",
      legalName: "Padaria do Bairro LTDA",
      tradeName: "Padaria do Bairro",
      document: "11444777000161",
      icmsTaxpayer: "contributor",
    },
    {
      roles: ["supplier"],
      personType: "company",
      legalName: "Distribuidora Central S/A",
      tradeName: "Distribuidora Central",
      document: "11222333000181",
      icmsTaxpayer: "contributor",
    },
  ];
  for (const p of parceiros) await api("/registry/partners", { metodo: "POST", corpo: p });
  passo(`${parceiros.length} parceiros (2 clientes, 1 fornecedor)`);

  // ---------------------------------------------------------------------
  // Estoque
  // ---------------------------------------------------------------------
  const deposito = await api("/inventory/warehouses", {
    metodo: "POST",
    corpo: { branchId: matriz.id, code: "PRINC", name: "Deposito principal", isDefault: true },
  });
  passo(`deposito: ${deposito.name}`);

  for (const produto of produtos) {
    await api("/inventory/moves", {
      metodo: "POST",
      corpo: {
        warehouseId: deposito.id,
        productId: produto.id,
        kind: "in",
        quantity: produto.saldo,
        unitCost: produto.costPrice,
        origin: "manual",
        notes: "Saldo inicial da demonstracao",
      },
    });
  }
  passo("saldo inicial lancado para todos os produtos");

  // ---------------------------------------------------------------------
  // Financeiro: o plano de contas e as contas padrao
  // ---------------------------------------------------------------------
  //
  // ISTO NAO E ENFEITE DA DEMONSTRACAO. Sem as contas padrao configuradas, a
  // venda acontece e NAO gera titulo - por desenho, porque derrubar a venda
  // porque a contabilidade nao foi configurada seria o modulo errado dando a
  // palavra final. O `doctor` aponta a venda sem titulo depois.
  //
  // O efeito para quem instala e testa: ele vende, e o faturamento nao aparece
  // no Financeiro. O sistema esta certo e a experiencia e pessima - a pessoa
  // procura defeito onde ha instalacao incompleta. Uma conferencia de
  // integridade encontrou exatamente isso.
  //
  // O plano abaixo e o MINIMO que faz a venda chegar ao caixa. Nao pretende ser
  // um plano contabil de verdade: o do cliente vem do contador dele, e as
  // contas padrao sao reapontadas na tela do Financeiro.
  const PLANO = [
    { code: "1.1.1", name: "Caixa e bancos", kind: "asset", papel: "caixa" },
    { code: "1.1.2", name: "Clientes", kind: "asset", papel: "clientes" },
    { code: "1.1.3", name: "Estoque", kind: "asset", papel: "estoque" },
    { code: "2.1.1", name: "Fornecedores", kind: "liability", papel: "fornecedores" },
    { code: "3.1.1", name: "Receita de vendas", kind: "revenue", papel: "receitaDeVendas" },
  ];

  const contas = {};
  for (const conta of PLANO) {
    const criada = await api("/finance/accounts", {
      metodo: "POST",
      corpo: { code: conta.code, name: conta.name, kind: conta.kind },
    }).catch((erro) => {
      passo(`conta ${conta.code} nao criada: ${erro.message}`);
      return null;
    });
    if (criada) contas[conta.papel] = criada.id;
  }

  if (Object.keys(contas).length === PLANO.length) {
    await api("/finance/preferences/accounts", { metodo: "POST", corpo: contas });
    passo("plano de contas e contas padrao configurados: a venda chega ao Financeiro");
  } else {
    passo("AVISO: contas padrao incompletas - a venda nao vai gerar titulo");
  }

  // ---------------------------------------------------------------------
  // Fiscal: a serie
  // ---------------------------------------------------------------------
  //
  // Sem serie nao ha emissao. Ela nasce em HOMOLOGACAO (`2`): uma serie que
  // nascesse em producao emitiria nota com valor fiscal no primeiro teste de
  // quem esta conhecendo o sistema.
  const serie = await api("/fiscal/series", {
    metodo: "POST",
    corpo: { branchId: matriz.id, model: "55", series: 1, environment: "2" },
  }).catch((erro) => {
    passo(`serie fiscal nao criada: ${erro.message}`);
    return null;
  });
  if (serie) passo("serie fiscal 1 (modelo 55) em HOMOLOGACAO - sem valor fiscal");

  // A REGRA TRIBUTARIA NAO E SEMEADA, e isso e decisao e nao esquecimento.
  //
  // Aliquota de ICMS e decisao do contador do cliente. Semear "18% para tudo"
  // criaria o numero plausivel-e-errado que atravessa a conferencia sem ninguem
  // olhar e sobrevive ate a producao - e imposto errado numa nota autorizada e
  // cobrado depois, com multa.
  //
  // O sistema ja recusa emitir sem regra, com a frase que diz o que fazer. Essa
  // recusa e o comportamento certo, e esconde-la seria trocar um aprendizado de
  // trinta segundos por um risco fiscal.
  passo("regra tributaria NAO semeada de proposito - ver o aviso no fim");

  // ---------------------------------------------------------------------
  // PDV
  // ---------------------------------------------------------------------
  const terminal = await api("/pos/terminals", {
    metodo: "POST",
    corpo: { branchId: matriz.id, code: "CX1", name: "Caixa 1", warehouseId: deposito.id },
  }).catch((erro) => {
    // O PDV pode nao estar ativo nesta empresa, e isso nao invalida o resto do
    // que ja foi semeado.
    passo(`terminal de PDV nao criado: ${erro.message}`);
    return null;
  });
  // A rota devolve so o `id`; o nome e o que MANDAMOS, e nao o que ela
  // respondeu. Imprimir `terminal.name` sairia como "undefined".
  if (terminal) passo("terminal de PDV: Caixa 1 (CX1)");

  console.log(`
Pronto. Entre em http://localhost:3000

  usuario  ${DONO.email}
  senha    ${DONO.password}

Para emitir uma nota de teste, falta UMA coisa: a regra tributaria. Ela nao e
semeada de proposito - a aliquota e decisao do seu contador, e um numero
plausivel semeado aqui sobreviveria ate a producao. Cadastre em
Fiscal > Regras tributarias, ou pela API:

  POST /api/v1/fiscal/tax-rules
  {"icmsSituation":"00","icmsRate":"0.18","pisRate":"0.0165","cofinsRate":"0.076"}

A serie nasce em HOMOLOGACAO: as notas emitidas nao tem valor fiscal.

O deposito ja tem saldo, entao da para vender no PDV e no modulo de Vendas
imediatamente. Para comecar de novo do zero, recrie o banco e rode isto outra
vez.
`);
}

main().catch((erro) => {
  console.error(`\nFalhou: ${erro.message}\n`);
  process.exitCode = 1;
});
