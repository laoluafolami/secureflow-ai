import { z } from "zod";

/**
 * Authentication input schemas (plan T6).
 *
 * These validate before a request is made, so obviously invalid input never
 * reaches Supabase Auth. The server still performs its own checks — these are
 * a UX layer, not a security control.
 */

export const authEmailSchema = z
  .string()
  .trim()
  .min(1, "Enter your email address.")
  .max(254, "Email address is too long.")
  .pipe(z.email("Enter a valid email address."));

/**
 * Sign-in never enforces password composition: an existing account may have
 * been created under a different rule, and rejecting it here would lock the
 * user out without ever asking the server.
 */
export const signInSchema = z.object({
  email: authEmailSchema,
  password: z.string().min(1, "Enter your password."),
});

/** Supabase hashes at most 72 bytes; longer input is silently truncated. */
export const AUTH_PASSWORD_MIN_LENGTH = 8;
export const AUTH_PASSWORD_MAX_LENGTH = 72;

export const signUpSchema = z
  .object({
    email: authEmailSchema,
    password: z
      .string()
      .min(
        AUTH_PASSWORD_MIN_LENGTH,
        `Use at least ${AUTH_PASSWORD_MIN_LENGTH} characters.`,
      )
      .max(
        AUTH_PASSWORD_MAX_LENGTH,
        `Use ${AUTH_PASSWORD_MAX_LENGTH} characters or fewer.`,
      ),
    confirmPassword: z.string().min(1, "Re-enter your password."),
  })
  .refine((value) => value.password === value.confirmPassword, {
    path: ["confirmPassword"],
    message: "Passwords do not match.",
  });

export type SignInInput = z.infer<typeof signInSchema>;
export type SignUpInput = z.infer<typeof signUpSchema>;
