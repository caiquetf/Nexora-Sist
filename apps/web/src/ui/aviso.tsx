import { TRACE_LOCAL, type EstadoDeFormulario } from "../lib/formulario";

/**
 * O que o formulario respondeu.
 *
 * Aparece ANTES dos campos porque quem usa leitor de tela precisa encontrar o
 * problema sem varrer o formulario inteiro atras do campo marcado. `role` muda
 * conforme o desfecho: `alert` interrompe a leitura para anunciar a recusa,
 * `status` espera a pausa - sucesso nao e urgente.
 */
export function Aviso({ estado }: { readonly estado: EstadoDeFormulario }) {
  if (!estado.mensagem) return null;

  const mostrarReferencia = !estado.ok && estado.traceId && estado.traceId !== TRACE_LOCAL;

  return (
    <p
      role={estado.ok ? "status" : "alert"}
      className={`rounded-md border bg-surface p-3 text-sm ${
        estado.ok ? "border-success" : "border-danger"
      }`}
    >
      {estado.mensagem}
      {/* A referencia so aparece quando veio da API: "validacao-local" nao
          existe em log nenhum, e mandar a pessoa cita-la no chamado faria o
          suporte procurar o que nunca foi registrado. */}
      {mostrarReferencia ? (
        <span className="block text-xs text-text-muted">Referência: {estado.traceId}</span>
      ) : null}
    </p>
  );
}
