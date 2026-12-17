import { useId, useState, type InputHTMLAttributes } from "react";

import { IconEye, IconEyeOff } from "./icons";

/**
 * Labelled input with inline validation feedback.
 *
 * The error is rendered under the control and linked with `aria-describedby`,
 * and `aria-invalid` is set whenever one exists, so the state is announced
 * without relying on colour.
 */
export interface FieldProps
  extends Omit<InputHTMLAttributes<HTMLInputElement>, "id" | "className"> {
  readonly id?: string;
  readonly label: string;
  readonly error?: string | null | undefined;
  readonly hint?: string;
}

export function Field({ id, label, error, hint, type = "text", ...rest }: FieldProps) {
  const generatedId = useId();
  const fieldId = id ?? `field-${generatedId}`;
  const errorId = `${fieldId}-error`;
  const hintId = `${fieldId}-hint`;
  const [revealed, setRevealed] = useState(false);
  const isPassword = type === "password";
  const describedBy = [error ? errorId : null, hint ? hintId : null]
    .filter(Boolean)
    .join(" ");

  return (
    <div className={`field${error ? " field--invalid" : ""}`}>
      <label className="field__label" htmlFor={fieldId}>
        {label}
      </label>
      <div className="field__control">
        <input
          {...rest}
          id={fieldId}
          type={isPassword && revealed ? "text" : type}
          className="field__input"
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy.length > 0 ? describedBy : undefined}
        />
        {isPassword ? (
          <button
            type="button"
            className="field__reveal"
            onClick={() => setRevealed((value) => !value)}
            aria-label={revealed ? "Hide password" : "Show password"}
            aria-pressed={revealed}
          >
            {revealed ? <IconEyeOff /> : <IconEye />}
          </button>
        ) : null}
        <span className="field__underline" aria-hidden="true" />
      </div>
      {hint ? (
        <p className="field__hint" id={hintId}>
          {hint}
        </p>
      ) : null}
      {error ? (
        <p className="field__error" id={errorId} role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
