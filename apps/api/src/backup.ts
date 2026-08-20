/**
 * Backup, verificacao e restauracao, como processo proprio.
 *
 *   node dist/backup.js criar     --destino /backups/nexora-2026-08-19.nxbk
 *   node dist/backup.js verificar --arquivo /backups/nexora-2026-08-19.nxbk
 *   node dist/backup.js provar    --arquivo /backups/nexora-2026-08-19.nxbk
 *   node dist/backup.js restaurar --arquivo /backups/nexora-2026-08-19.nxbk
 *
 * Processo separado da API, como as migrations, e pelo mesmo motivo: as tres
 * operacoes precisam de privilegio que a aplicacao nao tem e nao deve ter. A
 * API conecta pelo papel restrito; o backup le tudo, e a restauracao desliga
 * gatilho, o que exige superusuario.
 *
 * Isso torna a restauracao uma operacao ADMINISTRATIVA por construcao: nao ha
 * rota, nao ha botao, nao ha caminho pela interface. Uma operacao capaz de
 * substituir a base inteira nao pode estar a um clique de distancia de quem
 * entrou com a senha de um operador.
 *
 * `verificar` confere o arquivo. `provar` vai alem: restaura de verdade num
 * banco temporario e confere a integridade do que voltou. Backup configurado
 * nao e backup valido, e a diferenca so aparece no dia em que ele e preciso.
 */
import {
  createDatabase,
  createPool,
  criarBackup,
  readInstallation,
  lerMetadados,
  migracoesAplicadas,
  restaurarBackup,
  runAllMigrations,
  resolveModules,
  verificarBackup,
  verificarRestaurando,
  type MigracaoAplicada,
} from "@nexora/core";
import { mkdir, mkdtemp, readdir, rm, stat } from "node:fs/promises";
import { dirname, join } from "node:path";
import { aposentar, nomeDeArquivo, numeroDeAmbiente, proximaExecucao } from "./backup/agendamento";
import { migrationSources } from "./config/paths";
import { ENGINE_VERSION, INSTALLED_MODULES } from "./modules/installed";

type Comando = "criar" | "verificar" | "provar" | "restaurar" | "info" | "agendar";

interface Argumentos {
  readonly comando: Comando;
  readonly valores: Readonly<Record<string, string>>;
}

const USO = `Uso:
  node dist/backup.js criar     --destino <arquivo>
  node dist/backup.js info      --arquivo <arquivo>
  node dist/backup.js verificar --arquivo <arquivo>
  node dist/backup.js provar    --arquivo <arquivo>
  node dist/backup.js restaurar --arquivo <arquivo> [--temporario <caminho>]
  node dist/backup.js agendar   --pasta <diretorio>

Ambiente:
  BACKUP_DATABASE_URL      Conexao de origem (criar) ou destino (restaurar).
  BACKUP_MAINTENANCE_URL   Conexao com direito de criar banco (provar).
  BACKUP_PASSPHRASE        Senha do arquivo. Sem ela, nada acontece.
  NEXORA_INSTALLATION      Codigo da instalacao, gravado no cabecalho.
  BACKUP_HOUR              Hora do backup agendado, no fuso do servidor (2).
  BACKUP_KEEP              Quantos arquivos manter (7).`;

function lerArgumentos(argv: readonly string[]): Argumentos {
  const [comando, ...resto] = argv;
  if (
    comando !== "criar" &&
    comando !== "verificar" &&
    comando !== "provar" &&
    comando !== "restaurar" &&
    comando !== "info" &&
    comando !== "agendar"
  ) {
    throw new Error(USO);
  }

  const valores: Record<string, string> = {};
  for (let i = 0; i < resto.length; i += 2) {
    const chave = resto[i];
    const valor = resto[i + 1];
    if (!chave?.startsWith("--") || valor === undefined) throw new Error(USO);
    valores[chave.slice(2)] = valor;
  }
  return { comando, valores };
}

function exigir(nome: string, valor: string | undefined): string {
  if (!valor || valor.length === 0) throw new Error(`${nome} e obrigatorio.\n\n${USO}`);
  return valor;
}

/**
 * A senha vem do ambiente, nunca de argumento.
 *
 * `ps` de qualquer usuario da maquina mostra a linha de comando de todos os
 * processos. Uma senha ali estaria visivel durante todo o backup - e o backup
 * agendado roda todo dia.
 */
function senha(): string {
  const valor = process.env.BACKUP_PASSPHRASE;
  if (!valor || valor.length < 12) {
    throw new Error(
      "BACKUP_PASSPHRASE ausente ou curta demais (mínimo 12 caracteres).\n" +
        "Ela NÃO é recuperável: não existe chave mestra, nem no fabricante. " +
        "Guarde-a fora do servidor - um backup cifrado com uma senha que so " +
        "existe na máquina que ele deveria salvar não protege de nada.",
    );
  }
  return valor;
}

/** As migrations do disco, na ordem resolvida entre modulos. */
function origensDeMigration() {
  const { order } = resolveModules({ manifests: INSTALLED_MODULES, engineVersion: ENGINE_VERSION });
  return migrationSources(order.map((m) => m.id));
}

/**
 * Tira um backup e verifica o que acabou de escrever.
 *
 * A verificacao logo apos a escrita custa uma leitura e responde a pergunta que
 * ninguem faz na hora certa: o disco onde este arquivo caiu esta bom? Um
 * backup gravado num disco com defeito parece perfeito ate alguem tentar
 * usa-lo - e ai ja passaram semanas.
 */
async function tirarEVerificar(databaseUrl: string, destino: string): Promise<void> {
  const pool = createPool(databaseUrl, 1);
  try {
    const db = createDatabase(pool);
    // O codigo da instalacao vem do BANCO, que e onde ele nasce - e nao de uma
    // variavel de ambiente que alguem precisa lembrar de definir. A versao
    // anterior lia `NEXORA_INSTALLATION`, que o instalador nunca escrevia:
    // todo cabecalho dizia "desconhecida", justamente o campo que existe para
    // responder "de qual instalacao e este arquivo?".
    const identidade = await readInstallation(db);
    const resultado = await criarBackup({
      databaseUrl,
      destino,
      senha: senha(),
      instalacao: identidade?.code ?? process.env.NEXORA_INSTALLATION ?? "desconhecida",
      versaoApp: ENGINE_VERSION,
      migrations: await migracoesAplicadas(db),
    });
    console.log(`Backup criado: ${resultado.arquivo} (${resultado.bytes} bytes).`);
  } finally {
    await pool.end();
  }

  const conferencia = await verificarBackup(destino, senha());
  if (!conferencia.ok) {
    throw new Error(`O arquivo recém-criado NÃO passou na verificação: ${conferencia.motivo}.`);
  }
  console.log("Verificado logo após a escrita.");
}

/**
 * Backup automatico, num laco que dorme.
 *
 * Sem `cron` e sem dependencia de agendador: o processo vive no mesmo compose
 * dos demais, reinicia com eles e nao depende de configuracao no sistema
 * operacional do cliente - que e onde o agendamento costuma se perder numa
 * migracao de servidor.
 *
 * Uma falha nao derruba o laco. Disco cheio hoje nao pode significar nenhum
 * backup amanha, quando o disco tiver sido liberado.
 */
async function agendar(databaseUrl: string, pasta: string): Promise<void> {
  const hora = numeroDeAmbiente("BACKUP_HOUR", process.env.BACKUP_HOUR, 2, { min: 0, max: 23 });
  const guardar = numeroDeAmbiente("BACKUP_KEEP", process.env.BACKUP_KEEP, 7, {
    min: 1,
    max: 3650,
  });
  await mkdir(pasta, { recursive: true });
  console.log(`Backup automatico as ${hora}h, mantendo ${guardar} arquivos em ${pasta}.`);

  for (;;) {
    const agora = new Date();
    const alvo = proximaExecucao(agora, hora);
    await dormir(alvo.getTime() - agora.getTime());

    try {
      await tirarEVerificar(databaseUrl, join(pasta, nomeDeArquivo(new Date())));
      await limparAntigos(pasta, guardar);
    } catch (erro) {
      // Segue de pe: a proxima janela e daqui a um dia, e desistir agora
      // significaria descobrir a ausencia do backup so quando ele fizesse
      // falta.
      console.error(
        `Backup automatico falhou: ${erro instanceof Error ? erro.message : String(erro)}`,
      );
    }
  }
}

async function limparAntigos(pasta: string, guardar: number): Promise<void> {
  const nomes = (await readdir(pasta)).filter((n) => n.endsWith(".nxbk"));
  const arquivos = await Promise.all(
    nomes.map(async (nome) => ({ nome, criadoEm: (await stat(join(pasta, nome))).mtime })),
  );
  for (const antigo of aposentar(arquivos, guardar)) {
    await rm(join(pasta, antigo.nome), { force: true });
    console.log(`Backup antigo removido: ${antigo.nome}`);
  }
}

function dormir(ms: number): Promise<void> {
  return new Promise((ok) => setTimeout(ok, Math.max(0, ms)));
}

async function main(): Promise<void> {
  const { comando, valores } = lerArgumentos(process.argv.slice(2));

  if (comando === "info") {
    const meta = await lerMetadados(exigir("--arquivo", valores.arquivo));
    if (!meta.ok) {
      console.error(`Arquivo recusado: ${meta.motivo}${meta.detalhe ? ` (${meta.detalhe})` : ""}`);
      process.exitCode = 1;
      return;
    }
    // Nao pede senha: a pergunta "de quando e este arquivo" tem de ter resposta
    // para quem esta escolhendo entre trinta deles numa pasta.
    console.log(`Criado em:    ${meta.cabecalho.criadoEm}`);
    console.log(`Instalacao:   ${meta.cabecalho.instalacao}`);
    console.log(`Versao:       ${meta.cabecalho.versaoApp}`);
    console.log(`Migrations:   ${meta.cabecalho.migrations.length}`);
    return;
  }

  if (comando === "verificar") {
    const resultado = await verificarBackup(exigir("--arquivo", valores.arquivo), senha());
    if (!resultado.ok) {
      console.error(
        `Backup REPROVADO: ${resultado.motivo}${resultado.detalhe ? ` (${resultado.detalhe})` : ""}`,
      );
      process.exitCode = 1;
      return;
    }
    console.log(
      `Backup integro. ${resultado.bytesDeDados} bytes de dados, de ${resultado.cabecalho.criadoEm}.`,
    );
    return;
  }

  if (comando === "provar") {
    const manutencao = exigir("BACKUP_MAINTENANCE_URL", process.env.BACKUP_MAINTENANCE_URL);
    const sources = origensDeMigration();
    const resultado = await verificarRestaurando({
      arquivo: exigir("--arquivo", valores.arquivo),
      senha: senha(),
      manutencaoUrl: manutencao,
      prepararSchema: async (destino, migrations: readonly MigracaoAplicada[]) => {
        // Aplica ate o estado do backup. As migrations mais novas do que ele
        // ficam de fora aqui: os dados pertencem ao schema antigo, e migration
        // que transforma dado precisa rodar DEPOIS de eles chegarem.
        await runAllMigrations(destino, sources, { ate: migrations.map((m) => m.name) });
      },
    });

    if (!resultado.ok) {
      console.error(`Backup REPROVADO na restauração: ${resultado.motivo} - ${resultado.detalhe}`);
      process.exitCode = 1;
      return;
    }
    console.log(`Backup PROVADO: restaurou ${resultado.totalDeLinhas} linhas em banco temporario.`);
    for (const t of resultado.tabelas.filter((t) => t.linhas > 0)) {
      console.log(`  ${t.tabela}: ${t.linhas}`);
    }
    return;
  }

  const databaseUrl = exigir("BACKUP_DATABASE_URL", process.env.BACKUP_DATABASE_URL);

  if (comando === "agendar") {
    await agendar(databaseUrl, exigir("--pasta", valores.pasta));
    return;
  }

  if (comando === "criar") {
    await tirarEVerificar(databaseUrl, exigir("--destino", valores.destino));
    return;
  }

  // restaurar
  const arquivo = exigir("--arquivo", valores.arquivo);
  const sources = origensDeMigration();
  const pool = createPool(databaseUrl, 2);

  // O temporario e o dump EM CLARO da base inteira. O padrao antigo era
  // `<arquivo>.claro`, ao lado do backup: caminho previsivel, na pasta que o
  // compose compartilha entre servicos. Agora nasce numa pasta so dele, criada
  // com nome sorteado e permissao 700.
  //
  // Ao LADO do backup, e nao em `/tmp`, de proposito: o dump em claro de uma
  // base de anos e maior que o backup cifrado, e a camada de escrita do
  // contentor nao tem esse espaco - a restauracao morreria com o disco cheio
  // justamente na instalacao que mais depende dela. A pasta de backup tem.
  const pasta = valores.temporario
    ? null
    : await mkdtemp(join(dirname(arquivo), ".nexora-restauracao-"));
  const temporario = pasta ? join(pasta, "dados.dump") : exigir("--temporario", valores.temporario);

  try {
    const destino = createDatabase(pool);
    const resultado = await restaurarBackup({
      databaseUrl,
      arquivo,
      senha: senha(),
      temporario,
      prepararSchema: async (migrations) => {
        await runAllMigrations(destino, sources, { ate: migrations.map((m) => m.name) });
      },
      // As migrations mais novas do que o backup, agora que os dados existem.
      // E o que torna possivel restaurar um backup antigo num sistema novo.
      concluirSchema: async () => {
        await runAllMigrations(destino, sources);
      },
    });
    console.log(
      `Restaurado o backup de ${resultado.cabecalho.criadoEm} ` +
        `(instalação ${resultado.cabecalho.instalacao}, versão ${resultado.cabecalho.versaoApp}).`,
    );
  } finally {
    await pool.end();
    if (pasta) await rm(pasta, { recursive: true, force: true });
  }
}

main().catch((erro: unknown) => {
  console.error(erro instanceof Error ? erro.message : String(erro));
  process.exit(1);
});
