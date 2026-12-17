function normalize(text) {
  return text.replace(/\r\n/g, "\n");
}

/**
 * Static invariants for supabase/migrations/*_create_public_health.sql
 * (architecture §13.3).
 *
 * @param {string} sql
 * @returns {string[]}
 */
export function checkHealthMigration(sql) {
  const errors = [];
  const text = normalize(sql);

  const required = [
    [
      /create\s+function\s+public\.health\s*\(\s*\)/i,
      "must create public.health()",
    ],
    [/returns\s+jsonb/i, "must return jsonb"],
    [/language\s+sql/i, "must be a SQL function"],
    [/security\s+invoker/i, "must be SECURITY INVOKER"],
    [/set\s+search_path\s*=\s*''/i, "must pin an empty search_path"],
    [/'ok'\s*,\s*true/i, "must return ok = true"],
    [/'db_time'\s*,\s*now\s*\(\s*\)/i, "must return db_time = now()"],
    [/'schema_version'\s*,\s*1\b/i, "must return schema_version = 1"],
    [
      /revoke\s+all\s+on\s+function\s+public\.health\s*\(\s*\)\s+from\s+public/i,
      "must revoke all from public",
    ],
    [
      /grant\s+execute\s+on\s+function\s+public\.health\s*\(\s*\)\s+to\s+anon\s*,\s*authenticated/i,
      "must grant execute to anon, authenticated",
    ],
  ];

  for (const [pattern, message] of required) {
    if (!pattern.test(text)) {
      errors.push(message);
    }
  }

  if (/security\s+definer/i.test(text)) {
    errors.push("must not be SECURITY DEFINER");
  }

  if (/\bfrom\s+(?:public|app)\./i.test(text)) {
    errors.push("must not read application tables");
  }

  if (/\b(?:insert\s+into|delete\s+from|truncate)\b/i.test(text)) {
    errors.push("must not write data");
  }

  if (/grant\s+execute\s+[^;]*\bto\s+(?:public|anon\s*,\s*public)\b/i.test(text)) {
    errors.push("must not grant execute to public");
  }

  return errors;
}

/**
 * Static invariants for .github/workflows/db-health.yml (architecture §13.4).
 *
 * @param {string} yaml
 * @returns {string[]}
 */
export function checkHealthWorkflow(yaml) {
  const errors = [];
  const text = normalize(yaml);

  const required = [
    [/^name:\s*Database health check\s*$/m, "workflow name missing"],
    [/^\s*workflow_dispatch:/m, "workflow_dispatch trigger missing"],
    [/^\s*schedule:/m, "schedule trigger missing"],
    [/17 6 \* \* \*/, "daily cron schedule missing"],
    [
      /SUPABASE_URL:\s*\$\{\{\s*secrets\.SUPABASE_URL\s*\}\}/,
      "SUPABASE_URL must come from secrets",
    ],
    [
      /SUPABASE_PUBLISHABLE_KEY:\s*\$\{\{\s*secrets\.SUPABASE_PUBLISHABLE_KEY\s*\}\}/,
      "SUPABASE_PUBLISHABLE_KEY must come from secrets",
    ],
    [
      /-H\s+"apikey:\s*\$\{SUPABASE_PUBLISHABLE_KEY\}"\s*\\?/,
      "publishable key must be sent in the apikey header",
    ],
    [
      /case\s+"\$SUPABASE_PUBLISHABLE_KEY"\s+in\s*\n\s*sb_publishable_\*\)/,
      "publishable-key prefix check missing",
    ],
    [/for\s+attempt\s+in\s+1 2 3\b/, "must make exactly three attempts"],
    [/sleep\s+\$\(\(\s*attempt \* 20\s*\)\)/, "20s/40s backoff missing"],
    [/rpc\/health/, "health RPC endpoint missing"],
    [/GITHUB_STEP_SUMMARY/, "job summary missing"],
    [/\bexit\s+1\b/, "non-zero exit on failure missing"],
    [/kind="transport"/, "transport failures must be classified separately"],
    [/kind="http"/, "HTTP failures must be classified separately"],
    [/\[\s*"\$rc"\s+-ne\s+0\s*\]/, "curl exit status must be inspected separately"],
  ];

  for (const [pattern, message] of required) {
    if (!pattern.test(text)) {
      errors.push(message);
    }
  }

  const forbidden = [
    [/authorization/i, "must not send an Authorization header"],
    [/sb_secret_/, "must not reference the secret key"],
    [/\|\|\s*echo\s+["']?000/, 'must not append "000" from curl exit handling'],
    [/\?apikey=/, "must not put the key in the URL"],
    [/SUPABASE_ANON_KEY/, "must use SUPABASE_PUBLISHABLE_KEY, not SUPABASE_ANON_KEY"],
  ];

  for (const [pattern, message] of forbidden) {
    if (pattern.test(text)) {
      errors.push(message);
    }
  }

  return errors;
}
