import type { FalhaDeLista } from "../lib/listas";

/**
 * O aviso de que parte da tela nao carregou.
 *
 * Existe para que a falha de uma lista auxiliar nunca seja mostrada como lista
 * VAZIA: "nenhum deposito" e uma afirmacao sobre o cadastro, e a pessoa age
 * com base nela. O `traceId` de cada falha vai junto, para o chamado.
 */
export function ListasIncompletas({ falhas }: { readonly falhas: readonly FalhaDeLista[] }) {
  if (falhas.length === 0) return null;
  return (
    <div
      role="status"
      className="rounded-lg border border-warning bg-warning p-3 text-sm text-warning-foreground"
    >
      <p>
        Parte desta tela não carregou. O que falta não está vazio — só não foi possível trazê-lo:
      </p>
      <ul className="mt-1 list-disc pl-5">
        {falhas.map((f) => (
          <li key={f.lista}>
            {maiuscula(f.lista)}: {f.erro.message}
            {f.erro.traceId ? (
              <span className="text-xs"> (referência: {f.erro.traceId})</span>
            ) : null}
          </li>
        ))}
      </ul>
    </div>
  );
}

function maiuscula(texto: string): string {
  return texto.charAt(0).toUpperCase() + texto.slice(1);
}
