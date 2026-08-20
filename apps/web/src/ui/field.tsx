import { useId, type InputHTMLAttributes, type ReactNode } from "react";
import { cn } from "./cn";

/**
 * Campo de formulario com rotulo, dica e erro.
 *
 * O componente existe para que a LIGACAO entre as tres partes nao dependa de
 * ninguem lembrar: o rotulo aponta para o campo, a dica e o erro sao anunciados
 * por `aria-describedby`, e o erro marca `aria-invalid`. Um campo com erro
 * apenas pintado de vermelho nao existe para quem usa leitor de tela - e nem
 * para quem nao distingue vermelho, que e cerca de um homem em doze.
 */

/**
 * O que o controle precisa receber para ficar ligado ao rotulo, a dica e ao erro.
 *
 * Sai daqui, e nao de quem usa: `useId` gera o identificador, e um `select` que
 * inventasse o proprio ficaria com rotulo apontando para lugar nenhum.
 */
export interface ControleDoCampo {
  readonly id: string;
  readonly required?: boolean | undefined;
  readonly "aria-invalid"?: true | undefined;
  readonly "aria-describedby"?: string | undefined;
}

export interface FieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "id" | "children"> {
  readonly label: string;
  readonly hint?: string;
  readonly error?: string;
  /** Campo monoespacado: codigo, documento, identificador. */
  readonly mono?: boolean;
  readonly trailing?: ReactNode;
  /**
   * Controle proprio - `select`, `textarea`, grupo de opcoes - no lugar do
   * `input` padrao. Existe para que a ligacao com rotulo, dica e erro nao se
   * perca justamente nos campos que fogem do comum, que sao os que mais erram.
   */
  readonly children?: (controle: ControleDoCampo) => ReactNode;
}

export function Field({
  label,
  hint,
  error,
  mono = false,
  trailing,
  className,
  required,
  children,
  ...props
}: FieldProps) {
  const id = useId();
  const dicaId = `${id}-hint`;
  const erroId = `${id}-error`;

  const descrito = [hint ? dicaId : null, error ? erroId : null].filter(Boolean).join(" ");

  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-medium text-text">
        {label}
        {required ? (
          <>
            {" "}
            <span aria-hidden="true" className="text-danger">
              *
            </span>
            <span className="sr-only">(obrigatório)</span>
          </>
        ) : null}
      </label>

      <div className="relative flex items-center">
        {children ? (
          children({
            id,
            required,
            "aria-invalid": error ? true : undefined,
            "aria-describedby": descrito || undefined,
          })
        ) : (
          <input
            id={id}
            required={required}
            aria-invalid={error ? true : undefined}
            aria-describedby={descrito || undefined}
            className={cn(
              "min-h-11 w-full rounded-md border bg-surface px-3 text-base text-text",
              "placeholder:text-text-muted",
              "disabled:cursor-not-allowed disabled:opacity-60",
              mono && "font-mono",
              error ? "border-danger" : "border-border-control",
              // Ternario, e nao `&&`: `trailing` e ReactNode, e um `0` legitimo
              // viraria a classe "0" em vez de nada.
              trailing ? "pr-11" : null,
              className,
            )}
            {...props}
          />
        )}
        {trailing ? <span className="absolute right-2 flex items-center">{trailing}</span> : null}
      </div>

      {hint ? (
        <p id={dicaId} className="text-sm text-text-muted">
          {hint}
        </p>
      ) : null}

      {error ? (
        // `role="alert"`: o erro aparece DEPOIS de uma acao da pessoa, e precisa
        // ser anunciado quando aparece - nao apenas quando alguem navegar ate o
        // campo por acaso.
        <p id={erroId} role="alert" className="text-sm font-medium text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}
