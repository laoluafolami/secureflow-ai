/**
 * SARIF 2.1.0 output for evaluated findings (Phase 7).
 *
 * Pure and Deno-free: the action writes this to a file the workflow can
 * upload to GitHub code scanning. Messages are the already-redacted
 * finding messages; nothing else leaves the runner.
 */
import type { EvaluableFinding } from "./evaluator.ts";

type SarifLevel = "error" | "warning" | "note";

const LEVEL_BY_SEVERITY: Record<string, SarifLevel> = {
  critical: "error",
  high: "error",
  medium: "warning",
  low: "note",
  unknown: "note",
};

export function findingsToSarif(
  findings: readonly EvaluableFinding[],
  toolVersion = "0.1.0",
): Record<string, unknown> {
  const rules = new Map<string, Record<string, unknown>>();
  const results: Record<string, unknown>[] = [];

  for (const finding of findings) {
    const ruleId = `${finding.scanner_id}:${finding.rule_id}`;
    if (!rules.has(ruleId)) {
      rules.set(ruleId, {
        id: ruleId,
        name: finding.rule_id,
        shortDescription: {
          text: `${finding.category} (${finding.scanner_id})`,
        },
        fullDescription: { text: finding.rule_id },
      });
    }
    const physical: Record<string, unknown> = {
      artifactLocation: { uri: finding.path ?? "" },
    };
    if (typeof finding.path !== "string" || finding.path.length === 0) {
      delete physical.artifactLocation;
    }
    results.push({
      ruleId,
      level: LEVEL_BY_SEVERITY[finding.severity] ?? "note",
      message: {
        text: finding.message ?? `${finding.category}: ${finding.rule_id}`,
      },
      locations: [{ physicalLocation: physical }],
    });
  }

  return {
    $schema: "https://json.schemastore.org/sarif-2.1.0.json",
    version: "2.1.0",
    runs: [{
      tool: {
        driver: {
          name: "SecureFlow",
          version: toolVersion,
          informationUri: "",
          rules: [...rules.values()],
        },
      },
      results,
    }],
  };
}
