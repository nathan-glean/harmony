#!/usr/bin/env node
// Shared version-bump logic for harmony releases. Bumps the version in every place it lives — kept in
// lockstep so the git tag, the bundle, and the updater manifest never disagree — and regenerates the
// npm lockfile so it can't drift (CI's `npm ci` validates it strictly). Touches files only; never git.
//
// Used by:
//   - scripts/release.mjs                    (the human, PR-based release)
//   - .github/workflows/auto-release.yml     (auto-release on merge to main)
//
// As a CLI: `node scripts/bump-version.mjs <patch|minor|major|X.Y.Z>` applies the bump to the working
// tree and prints the new tag (`vX.Y.Z`) as the ONLY line on stdout (npm's chatter is sent to stderr),
// so a workflow can capture it with `$(node scripts/bump-version.mjs patch)`.

import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
export const APP = join(ROOT, "app");
// The authoritative version source (what the bundle + updater manifest use).
export const TAURI_CONF = "app/src-tauri/tauri.conf.json";
const p = (rel) => join(ROOT, rel);

export function readJSON(rel) {
  return JSON.parse(readFileSync(p(rel), "utf8"));
}

function writeJSON(rel, obj) {
  writeFileSync(p(rel), JSON.stringify(obj, null, 2) + "\n");
}

// Replace only the FIRST match (regex is non-global) and require it to change something.
function replaceOnce(rel, regex, repl) {
  const before = readFileSync(p(rel), "utf8");
  const after = before.replace(regex, repl);
  if (after === before) throw new Error(`no version match in ${rel} (pattern ${regex})`);
  writeFileSync(p(rel), after);
}

// The current X.Y.Z version from the authoritative source.
export function currentVersion() {
  const v = readJSON(TAURI_CONF).version;
  if (!/^\d+\.\d+\.\d+$/.test(v)) throw new Error(`current version "${v}" in ${TAURI_CONF} is not X.Y.Z`);
  return v;
}

export function nextVersion(cur, bump) {
  if (/^\d+\.\d+\.\d+$/.test(bump)) return bump; // explicit version
  const [maj, min, pat] = cur.split(".").map(Number);
  switch (bump) {
    case "major":
      return `${maj + 1}.0.0`;
    case "minor":
      return `${maj}.${min + 1}.0`;
    case "patch":
      return `${maj}.${min}.${pat + 1}`;
    default:
      throw new Error(`invalid bump "${bump}" — use patch | minor | major | X.Y.Z`);
  }
}

// Write `version` into every version spot in lockstep, then regenerate the npm lockfile. Throws on any
// inconsistency so the caller (or CI) fails loudly rather than shipping a drifted lockfile.
export function applyBump(version) {
  // JSON: tauri.conf.json + package.json (single `.version`).
  for (const rel of [TAURI_CONF, "app/package.json"]) {
    const j = readJSON(rel);
    j.version = version;
    writeJSON(rel, j);
  }

  // package-lock.json: regenerate from the bumped package.json (--package-lock-only rewrites only the
  // lockfile, no node_modules install). stdout is silenced so the CLI's tag line stays clean.
  execFileSync("npm", ["install", "--package-lock-only"], {
    cwd: APP,
    stdio: ["ignore", "ignore", "inherit"],
  });
  const lock = readJSON("app/package-lock.json");
  if (lock.version !== version || lock.packages?.[""]?.version !== version) {
    throw new Error(`app/package-lock.json did not update to ${version} — lockfile would drift`);
  }

  // TOML: the `[package]` version is the first `version = "..."` line in each manifest.
  for (const rel of ["app/src-tauri/Cargo.toml", "core/Cargo.toml"]) {
    replaceOnce(rel, /^version = "[^"]*"/m, `version = "${version}"`);
  }

  // Cargo.lock: the `version` line right after each workspace crate's `name`.
  for (const crate of ["harmony-app", "harmony-core"]) {
    replaceOnce("Cargo.lock", new RegExp(`(name = "${crate}"\\nversion = )"[^"]*"`), `$1"${version}"`);
  }
}

// CLI entrypoint: bump the working tree and print the new tag.
if (import.meta.url === `file://${process.argv[1]}`) {
  const bump = process.argv[2];
  if (!bump) {
    console.error("usage: node scripts/bump-version.mjs <patch|minor|major|X.Y.Z>");
    process.exit(1);
  }
  try {
    const cur = currentVersion();
    const version = nextVersion(cur, bump);
    if (version === cur) throw new Error(`version is already ${version}`);
    applyBump(version);
    console.log(`v${version}`); // last/only stdout line — the new tag
  } catch (e) {
    console.error(`bump-version: ${e.message}`);
    process.exit(1);
  }
}
