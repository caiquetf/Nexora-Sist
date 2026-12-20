/**
 * Ponto de entrada de cada servico Node no Windows.
 *
 *   node servico.mjs <api|telas|backup|migrate> --instalacao <dir> --dados <dir>
 *
 * O WinSW chama este arquivo, e nao o `main.js` direto, para que os segredos
 * fiquem num lugar so - o arquivo de configuracao protegido em ProgramData - e
 * nao espalhados pelo XML de cada servico.
 *
 * Roda o alvo NO MESMO PROCESSO (import), e nao como processo filho: assim o
 * WinSW enxerga o processo real, a parada chega nele e o codigo de saida e o
 * dele. Um processo intermediario poderia morrer deixando o filho orfao,
 * segurando a porta, e o servico seguinte nao subiria.
 */
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { alvoDoServico, ambienteDoServico, caminhos, conferirConfig, lerConfig } from "./comum.mjs";

export function lerArgumentos(argv) {
  const [servico, ...resto] = argv;
  const opcoes = {};
  for (let i = 0; i < resto.length; i += 2) {
    const chave = resto[i];
    const valor = resto[i + 1];
    if (!chave?.startsWith("--") || valor === undefined) {
      throw new Error(`argumento invalido: ${chave ?? "(vazio)"}`);
    }
    opcoes[chave.slice(2)] = valor;
  }
  if (!servico) throw new Error("diga qual servico: api, telas, backup ou migrate");
  if (!opcoes.instalacao || !opcoes.dados)
    throw new Error("--instalacao e --dados sao obrigatorios");
  return { servico, instalacao: opcoes.instalacao, dados: opcoes.dados };
}

async function main() {
  const { servico, instalacao, dados } = lerArgumentos(process.argv.slice(2));
  const c = caminhos(instalacao, dados);
  const config = lerConfig(readFileSync(c.arquivoConfig, "utf8"));
  conferirConfig(config);

  const ambiente = ambienteDoServico(servico, config, c, process.env);
  const alvo = alvoDoServico(servico, c);

  // O ambiente do processo e SUBSTITUIDO, nao somado (ver ambienteDoServico).
  for (const chave of Object.keys(process.env)) delete process.env[chave];
  Object.assign(process.env, ambiente);

  // `paths.ts` da API tambem procura relativo ao diretorio de trabalho, e o
  // backup e o migrate leem o proprio package.json para saber a versao.
  process.chdir(alvo.pasta);
  process.argv = [process.argv[0], alvo.arquivo, ...alvo.argumentos];

  await import(pathToFileURL(alvo.arquivo).href);
}

// Importado pelos testes, nao executa.
if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main().catch((erro) => {
    console.error(`[nexora] o servico nao subiu: ${erro instanceof Error ? erro.message : erro}`);
    process.exit(1);
  });
}
