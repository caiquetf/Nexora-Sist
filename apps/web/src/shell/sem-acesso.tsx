/**
 * Tela que carregou, mas nao tem o que mostrar.
 *
 * Permissao negada, licenca em estado que impede a operacao, API fora do ar: em
 * todos, a moldura do sistema continua de pe e a pessoa continua navegando. Uma
 * pagina de erro que substitui o sistema inteiro deixa quem esta trabalhando sem
 * saida a nao ser recomecar.
 *
 * A mensagem vem de quem chama porque as tres situacoes pedem frases diferentes:
 * "peca acesso a quem administra" nao ajuda quem so viu a rede cair.
 */
export function SemAcesso({
  titulo,
  mensagem,
  traceId,
}: {
  readonly titulo: string;
  readonly mensagem: string;
  readonly traceId?: string;
}) {
  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-2xl">{titulo}</h1>
      <div className="rounded-lg border border-border bg-surface p-6">
        <p>{mensagem}</p>
        {/* O traceId correlaciona com o log tecnico quando a pessoa abre chamado,
            e nao expoe detalhe interno nenhum (SECURITY.md 4). */}
        {traceId ? <p className="mt-2 text-xs text-text-muted">Referencia: {traceId}</p> : null}
      </div>
    </div>
  );
}
