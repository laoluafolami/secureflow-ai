/** A per-field error map suitable for rendering under inputs. */
export type FieldErrors = Readonly<Record<string, string>>;

interface Issue {
  readonly path: readonly PropertyKey[];
  readonly message: string;
}

/**
 * Converts Zod issues into one message per field, keeping the first error for
 * each path. Nested paths are joined with dots; root-level issues are ignored
 * here because callers surface those as a form-level message.
 */
export function zodFieldErrors(issues: readonly Issue[]): FieldErrors {
  const errors: Record<string, string> = {};

  for (const issue of issues) {
    if (issue.path.length === 0) {
      continue;
    }
    const key = issue.path.map(String).join(".");
    if (errors[key] === undefined) {
      errors[key] = issue.message;
    }
  }

  return errors;
}
