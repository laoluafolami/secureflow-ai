import { checkBuildDirectory } from "./lib/build-secret-checks.mjs";

const DEFAULT_DIST_PATH = "frontend/dist";

const directory = process.argv[2] ?? DEFAULT_DIST_PATH;

const errors = await checkBuildDirectory(directory);

if (errors.length > 0) {
  console.error(`Build output failed the secret guard (${directory}):`);
  for (const message of errors) {
    console.error(`  - ${message}`);
  }
  process.exit(1);
}

console.log(
  `Build output clean: no secret key, no service-role reference and only the approved VITE_ variables (${directory}).`,
);
