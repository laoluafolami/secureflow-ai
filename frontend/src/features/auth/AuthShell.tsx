import type { ReactNode } from "react";

import { BrandMark, IconScan, IconShield } from "../../components/icons";
import { ThemeToggle } from "../../components/ThemeToggle";
import { AuthShield } from "./AuthShield";

/**
 * The authentication layout (plan T6).
 *
 * An asymmetric two-column composition: a permanently deep-ink "signal" panel
 * carries the brand story and the pipeline visual, while the form column
 * follows the active light/dark theme. On narrow screens the panel becomes a
 * compact masthead so the form is never pushed below the fold.
 *
 * All motion here is decorative and disabled by `prefers-reduced-motion`.
 */

interface PipelineStep {
  readonly index: string;
  readonly title: string;
  readonly detail: string;
}

const PIPELINE: readonly PipelineStep[] = [
  { index: "01", title: "Collect", detail: "GitHub Actions runner" },
  { index: "02", title: "Analyse", detail: "Gitleaks · Semgrep · Trivy · Checkov" },
  { index: "03", title: "Signal", detail: "Normalised findings, nothing raw" },
];

export function AuthShell({ children }: { readonly children: ReactNode }) {
  return (
    <div className="auth-shell">
      <aside className="auth-brand" aria-label="SecureFlow AI">
        <div className="auth-brand__atmosphere" aria-hidden="true">
          <span className="auth-brand__aurora auth-brand__aurora--mint" />
          <span className="auth-brand__aurora auth-brand__aurora--violet" />
          <span className="auth-brand__grid" />
          <span className="auth-brand__scanline" />
          <AuthShield />
        </div>

        <div className="auth-brand__content">
          <div className="auth-brand__lockup">
            <span className="auth-brand__mark">
              <BrandMark size={34} />
            </span>
            <span className="auth-brand__wordmark">
              <strong>SecureFlow</strong>
              <span>AI</span>
            </span>
            <span className="auth-brand__tag">DevSecOps</span>
          </div>

          <div className="auth-brand__statement">
            <p className="auth-brand__eyebrow">
              <span className="auth-brand__pulse" aria-hidden="true" />
              Scanning runs where your code lives
            </p>
            <h1>
              Security that travels
              <span className="auth-brand__statement-accent"> with every commit.</span>
            </h1>
            <p className="auth-brand__lede">
              Your repositories stay in GitHub. Scanners execute inside your own
              pipeline, and only structured findings ever reach this workspace.
            </p>
          </div>

          <ol className="pipeline" aria-label="How a scan reaches the workspace">
            {PIPELINE.map((step) => (
              <li className="pipeline__step" key={step.index}>
                <span className="pipeline__node" aria-hidden="true" />
                <span className="pipeline__index">{step.index}</span>
                <span className="pipeline__body">
                  <strong>{step.title}</strong>
                  <span>{step.detail}</span>
                </span>
              </li>
            ))}
          </ol>

          <div className="auth-brand__assurances">
            <span className="assurance">
              <IconShield /> Row Level Security
            </span>
            <span className="assurance">
              <IconScan /> Least-privilege tokens
            </span>
          </div>
        </div>

        <div className="auth-brand__corner auth-brand__corner--tl" aria-hidden="true" />
        <div className="auth-brand__corner auth-brand__corner--br" aria-hidden="true" />
      </aside>

      <section className="auth-panel">
        <div className="auth-panel__topbar">
          <span className="auth-panel__secure">
            <span className="auth-panel__secure-dot" aria-hidden="true" />
            Encrypted session
          </span>
          <ThemeToggle />
        </div>
        {children}
      </section>
    </div>
  );
}
