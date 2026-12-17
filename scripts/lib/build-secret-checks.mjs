import { readdir, readFile, stat } from "node:fs/promises";
import { extname, relative, sep } from "node:path";

/**
 * The only environment variables the frontend is allowed to reference
 * (AGENTS.md §4: the browser may hold the publishable key and nothing else).
 */
export const APPROVED_VITE_VARS = Object.freeze([
  "VITE_SUPABASE_URL",
  "VITE_SUPABASE_PUBLISHABLE_KEY",
]);

/** Strings that must never reach build output, whatever the environment. */
export const FORBIDDEN_MARKERS = Object.freeze([
  "service_role",
  "SUPABASE_JWT_SECRET",
]);

// `@supabase/supabase-js` ships the bare prefix `sb_secret_` to recognise the
// key format, so the bare prefix cannot be a failure signal. A real secret key
// carries a long random tail after it; that value is what must never be inlined.
export const SECRET_KEY_VALUE_PATTERN = /sb_secret_[A-Za-z0-9_-]{20,}/;

// Raster images, fonts and archives are not scanned as text; any hit inside
// them would also make the file non-binary, so the extension skip is safe.
const BINARY_EXTENSIONS = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".webp",
  ".avif",
  ".ico",
  ".bmp",
  ".woff",
  ".woff2",
  ".ttf",
  ".otf",
  ".eot",
  ".mp4",
  ".webm",
  ".mp3",
  ".pdf",
  ".zip",
  ".gz",
  ".br",
]);

/**
 * Checks one build artifact's text.
 *
 * @param {string} text
 * @param {string} [label] used only in messages, never in the output scan
 * @returns {string[]}
 */
export function checkBuildText(text, label = "build output") {
  const errors = [];
  const haystack = text.toLowerCase();

  for (const marker of FORBIDDEN_MARKERS) {
    if (haystack.includes(marker.toLowerCase())) {
      errors.push(`${label} contains the forbidden marker "${marker}"`);
    }
  }

  if (SECRET_KEY_VALUE_PATTERN.test(text)) {
    // The matched value is never echoed: the message names the shape only.
    errors.push(`${label} contains a secret key value`);
  }

  for (const match of text.matchAll(/VITE_[A-Z0-9_]+/g)) {
    if (!APPROVED_VITE_VARS.includes(match[0])) {
      errors.push(`${label} references unapproved environment variable ${match[0]}`);
    }
  }

  return errors;
}

function isBinaryPath(path) {
  return BINARY_EXTENSIONS.has(extname(path).toLowerCase());
}

async function collectFiles(root) {
  /** @type {string[]} */
  const files = [];
  const pending = [root];

  while (pending.length > 0) {
    const directory = pending.pop();
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const fullPath = `${directory}/${entry.name}`;
      if (entry.isDirectory()) {
        pending.push(fullPath);
      } else if (entry.isFile()) {
        files.push(fullPath);
      }
    }
  }

  return files.sort();
}

/**
 * Scans a built artifact directory (normally `frontend/dist`).
 *
 * @param {string} directory
 * @returns {Promise<string[]>} errors, empty when the build is clean
 */
export async function checkBuildDirectory(directory) {
  let info;

  try {
    info = await stat(directory);
  } catch {
    return [`${directory} does not exist; run the frontend build first`];
  }

  if (!info.isDirectory()) {
    return [`${directory} is not a directory`];
  }

  const errors = [];
  let scanned = 0;

  for (const file of await collectFiles(directory)) {
    if (isBinaryPath(file)) {
      continue;
    }

    scanned += 1;
    const label = relative(directory, file).split(sep).join("/");
    errors.push(...checkBuildText(await readFile(file, "utf8"), label));
  }

  if (scanned === 0) {
    errors.push(`${directory} contains no text artifacts to scan`);
  }

  return errors;
}
