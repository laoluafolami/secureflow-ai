import {
  assistConfigFromEnv,
  type AssistFinding,
  buildLocalAnswer,
  buildProviderMessages,
} from "./assistant.ts";

function check(name: string, cond: boolean): void {
  if (!cond) throw new Error(`FAIL - ${name}`);
  console.log(`ok - ${name}`);
}

const finding: AssistFinding = {
  id: "11111111-1111-4111-8111-111111111111",
  scanner_id: "gitleaks",
  rule_id: "aws-access-key",
  category: "secret",
  severity: "critical",
  status: "open",
  title: null,
};

const answer = buildLocalAnswer(finding, "how do I fix this?");
check("local answer names the rule", answer.includes("aws-access-key"));
check(
  "local answer gives secret guidance",
  answer.includes("Rotate the exposed credential"),
);
check("local answer echoes question", answer.includes("how do I fix this?"));

const messages = buildProviderMessages(finding, "why?");
check(
  "provider messages have system+user",
  messages.length === 2 && messages[0]?.role === "system",
);

const noEnv = assistConfigFromEnv({ get: () => undefined });
check(
  "no provider env -> null key/base",
  noEnv.apiKey === null && noEnv.baseUrl === null,
);

const withEnv = assistConfigFromEnv({
  get: (name) =>
    name === "AI_API_KEY"
      ? "test-key"
      : name === "AI_BASE_URL"
      ? "https://example.test/v1/"
      : undefined,
});
check(
  "env trims trailing slash",
  withEnv.baseUrl === "https://example.test/v1",
);
console.log("ok - assistant_test complete");
