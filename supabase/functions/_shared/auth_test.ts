import { constantTimeEqual, hasValidSharedSecret } from "./auth.ts";

function check(name: string, cond: boolean): void {
  if (!cond) throw new Error(`FAIL - ${name}`);
  console.log(`ok - ${name}`);
}

check("equal secrets match", constantTimeEqual("s3cret-value", "s3cret-value"));
check(
  "different secrets differ",
  !constantTimeEqual("s3cret-value", "s3cret-value!"),
);
check(
  "empty strings are equal (guard rejects empty env separately)",
  constantTimeEqual("", ""),
);

const env = {
  get: (
    name: string,
  ) => (name === "QUEUE_WORKER_SECRET" ? "worker-secret" : undefined),
};
const good = new Request("https://example.test", {
  headers: { authorization: "Bearer worker-secret" },
});
const bad = new Request("https://example.test", {
  headers: { authorization: "Bearer wrong" },
});
const missing = new Request("https://example.test");
check(
  "valid bearer accepted",
  hasValidSharedSecret(good, env, "QUEUE_WORKER_SECRET"),
);
check(
  "wrong bearer rejected",
  !hasValidSharedSecret(bad, env, "QUEUE_WORKER_SECRET"),
);
check(
  "missing bearer rejected",
  !hasValidSharedSecret(missing, env, "QUEUE_WORKER_SECRET"),
);
check("unset env rejected", !hasValidSharedSecret(good, env, "UNSET_SECRET"));
console.log("ok - auth_test complete");
