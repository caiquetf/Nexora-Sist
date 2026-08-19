/**
 * Marca PROVISORIA.
 *
 * O simbolo definitivo sera criado a parte (BRAND_SYSTEM.md 7): um `N`
 * geometrico construido sobre nexo, conexao e movimento. Nao inventar um agora e
 * decisao registrada - um `N` generico feito no meio do desenvolvimento vira a
 * identidade do produto por inercia, e trocar depois custa mais do que parece.
 *
 * Ate la, este arquivo e o UNICO lugar que desenha a marca. A definitiva entra
 * aqui e nada mais precisa mudar.
 */
export function Marca({ compacta = false }: { readonly compacta?: boolean }) {
  return (
    <span className="inline-flex items-center gap-2">
      <span
        aria-hidden="true"
        className="grid size-8 shrink-0 place-items-center rounded-md bg-primary font-bold text-primary-foreground"
      >
        N
      </span>
      {compacta ? null : <span className="text-lg font-extrabold tracking-tight">NEXORA</span>}
      <span className="sr-only">NEXORA</span>
    </span>
  );
}
