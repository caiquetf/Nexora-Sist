import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from "react";
import { cn } from "./cn";

/**
 * Botao.
 *
 * Tres decisoes que valem para todos os componentes daqui:
 *
 * 1. `type="button"` por PADRAO. O padrao do HTML e `submit`, e um botao
 *    auxiliar dentro de um formulario - "adicionar linha", "buscar" - envia o
 *    formulario inteiro sem que ninguem tenha pedido. E o defeito mais comum de
 *    formulario, e some quando o padrao e invertido aqui.
 * 2. Altura minima de alvo tocavel. O NEXORA roda no Android, e abaixo de 44px o
 *    dedo erra.
 * 3. Estado ocupado ANUNCIADO, e nao apenas desenhado. Um leitor de tela precisa
 *    saber que a acao esta em andamento; giro sem `aria-busy` e decoracao.
 */

export type ButtonVariant = "primary" | "secondary" | "danger" | "ghost";
export type ButtonSize = "sm" | "md";

const VARIANTES: Record<ButtonVariant, string> = {
  primary: "bg-primary text-primary-foreground hover:bg-primary-hover",
  secondary: "bg-surface text-text border border-border-control hover:bg-background",
  danger: "bg-danger text-danger-foreground hover:brightness-95",
  ghost: "bg-transparent text-text hover:bg-background",
};

const TAMANHOS: Record<ButtonSize, string> = {
  // `min-h` e nao `h`: o botao cresce se o rotulo quebrar em duas linhas, que
  // acontece em 360px com texto em portugues.
  sm: "min-h-9 px-3 text-sm gap-1.5",
  md: "min-h-11 px-4 text-base gap-2",
};

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  readonly variant?: ButtonVariant;
  readonly size?: ButtonSize;
  /** Desabilita e anuncia a acao em andamento. */
  readonly busy?: boolean;
  readonly icon?: ReactNode;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = "primary", size = "md", busy = false, icon, className, children, ...props },
  ref,
) {
  return (
    <button
      ref={ref}
      // Ver decisao 1 acima. Continua sobrescrevivel por quem realmente envia.
      type={props.type ?? "button"}
      disabled={props.disabled ?? busy}
      aria-busy={busy || undefined}
      className={cn(
        "inline-flex items-center justify-center rounded-md font-semibold",
        "transition-colors duration-150",
        "disabled:cursor-not-allowed disabled:opacity-50",
        VARIANTES[variant],
        TAMANHOS[size],
        className,
      )}
      {...props}
    >
      {busy ? <Spinner /> : icon}
      {children}
    </button>
  );
});

/**
 * Indicador de espera.
 *
 * `aria-hidden`: quem anuncia o estado e o `aria-busy` do botao. Sem isso, o
 * leitor de tela leria o giro como um elemento a parte, sem dizer o que ele
 * significa.
 */
function Spinner() {
  return (
    <span
      aria-hidden="true"
      className="size-4 animate-spin rounded-full border-2 border-current border-t-transparent"
    />
  );
}
