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

  // ---------------------------------------------------------------------
  // Cadastros
  // ---------------------------------------------------------------------
  const unidade = await api("/registry/units", {
    metodo: "POST",
    corpo: { code: "UN", name: "Unidade", decimals: 0 },
  });
  const quilo = await api("/registry/units", {
    metodo: "POST",
    corpo: { code: "KG", name: "Quilograma", decimals: 3 },
  });
  passo("unidades: UN e KG");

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

O deposito ja tem saldo, entao da para vender no PDV e no modulo de Vendas
imediatamente. Para comecar de novo do zero, recrie o banco e rode isto outra
vez.
`);
}

main().catch((erro) => {
  console.error(`\nFalhou: ${erro.message}\n`);
  process.exitCode = 1;
});
