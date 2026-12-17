import { readFileSync } from "node:fs";

import { parse } from "smol-toml";

import { validateSupabaseConfig } from "./lib/supabase-config.mjs";

const DEFAULT_CONFIG_PATH = "supabase/config.toml";

const configPath = process.argv[2] ?? DEFAULT_CONFIG_PATH;

let config;

try {
  config = parse(readFileSync(configPath, "utf8"));
} catch (error) {
  console.error(`Cannot read or parse ${configPath}: ${error.message}`);
  process.exit(1);
}

const errors = validateSupabaseConfig(config);

if (errors.length > 0) {
  console.error(`Supabase configuration is invalid (${configPath}):`);
  for (const message of errors) {
    console.error(`  - ${message}`);
  }
  process.exit(1);
}

console.log(
  `Supabase configuration valid: seven functions with the approved verify_jwt flags; app schema not exposed (${configPath}).`,
);
