import type { ButtonHTMLAttributes, ReactNode } from "react";

/**
 * The button primitive for auth and profile screens.
 *
 * `loading` disables the control (so a form cannot be submitted twice) and
 * exposes `aria-busy`, while the spinner is decorative and hidden from
 * assistive technology — the label stays the accessible name.
 */
export type ButtonVariant = "primary" | "ghost" | "quiet" | "danger";

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  readonly variant?: ButtonVariant;
  readonly loading?: boolean;
  readonly loadingLabel?: string;
  readonly icon?: ReactNode;
}

export function Button({
  variant = "primary",
  loading = false,
  loadingLabel,
  icon,
  children,
  className,
  disabled,
  type = "button",
  ...rest
}: ButtonProps) {
  const classes = ["btn", `btn--${variant}`, loading ? "is-loading" : "", className ?? ""]
    .filter(Boolean)
    .join(" ");

  return (
    <button
      {...rest}
      type={type}
      className={classes}
      disabled={disabled === true || loading}
      aria-busy={loading || undefined}
    >
      {loading ? (
        <>
          <span className="btn__spinner" aria-hidden="true" />
          <span className="btn__label">{loadingLabel ?? children}</span>
        </>
      ) : (
        <>
          <span className="btn__label">{children}</span>
          {icon ? <span className="btn__icon">{icon}</span> : null}
        </>
      )}
    </button>
  );
}
