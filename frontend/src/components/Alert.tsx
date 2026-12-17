import type { ReactNode } from "react";

/**
 * Inline form-level message. `role="alert"` makes it announced as soon as it
 * appears, which is why the error copy is set only after a failed attempt.
 */
export function Alert({
  children,
  tone = "error",
}: {
  readonly children: ReactNode;
  readonly tone?: "error" | "info";
}) {
  return (
    <div className={`alert alert--${tone}`} role="alert">
      <span className="alert__glyph" aria-hidden="true">
        {tone === "error" ? "!" : "i"}
      </span>
      <p className="alert__text">{children}</p>
    </div>
  );
}
