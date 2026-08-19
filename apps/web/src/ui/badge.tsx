import type { ReactNode } from "react";
import { cn } from "./cn";

/**
 * Etiqueta de estado.
 *
 * Cor NUNCA sozinha. Todo distintivo carrega texto, porque cor e o unico canal
 * que parte das pessoas nao recebe - e num ERP o estado ("pago", "vencido",
 * "cancelado") costuma ser a informacao mais importante da linha.
 */

export type BadgeTone = "neutral" | "success" | "warning" | "danger" | "info" | "accent";

const TONS: Record<BadgeTone, string> = {
  neutral: "bg-background text-text-muted border-border",
  success: "bg-success text-success-foreground border-transparent",
  warning: "bg-warning text-warning-foreground border-transparent",
  danger: "bg-danger text-danger-foreground border-transparent",
  info: "bg-info text-info-foreground border-transparent",
  accent: "bg-accent text-accent-foreground border-transparent",
};

export function Badge({
  tone = "neutral",
  children,
  className,
}: {
  readonly tone?: BadgeTone;
  readonly children: ReactNode;
  readonly className?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium whitespace-nowrap",
        TONS[tone],
        className,
      )}
    >
      {children}
    </span>
  );
}
