#!/usr/bin/env node
// Validates the repository qualification fixture catalog
// (docs/qualification/fixtures.json) against the files it names.
//
// This checks SOURCE IDENTITY only: every entry's source file must be
// present inside the repository root and hash to the recorded SHA-256, and its
// assertion test file must exist. It never executes fixture source or tests,
// never builds the application and never rewrites the catalog. A changed hash
// is a failure to be reviewed and fixed by hand.
//
// Usage (the repository root is taken from this file's location, so the
// working directory does not matter; only the script path must be correct):
//   node scripts/validate-qualification-fixtures.mjs                 # from the repo root
//   node /path/to/checkout/scripts/validate-qualification-fixtures.mjs  # from elsewhere
// Exit codes: 0 valid (JSON receipt on stdout), 1 invalid catalog (errors on
// stderr), 2 usage error.

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, realpathSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const CATALOG_RELATIVE_PATH = "docs/qualification/fixtures.json";
export const CATALOG_FORMAT = "adt-qualification-fixture-catalog";
export const SUPPORTED_FORMAT_VERSIONS = [1];

const ID_PATTERN = /^[a-z0-9]+(?:[.-][a-z0-9]+)*$/;
const SHA256_PATTERN = /^[0-9a-f]{64}$/;
const COMMIT_PATTERN = /^[0-9a-f]{40}$/;

const CATALOG_KEYS = ["format", "formatVersion", "fixtures"];
const ENTRY_KEYS = ["id", "kind", "source", "provenance", "rights", "scenario", "assertions", "limits"];
const SOURCE_KEYS = ["path", "sha256"];
const PROVENANCE_KEYS = ["origin", "description", "introducedInCommit"];
const ASSERTION_KEYS = ["testPath", "expected"];
const ENTRY_KINDS = ["fixture-source"];
const PROVENANCE_ORIGINS = ["synthetic"];

/** Repository root derived from this script's own location, not the cwd. */
export const DEFAULT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const isPlainObject = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);

const isNonEmptyString = (value) => typeof value === "string" && value.trim().length > 0;

function checkKeys(value, allowed, where, errors) {
  for (const key of allowed) {
    if (!(key in value)) errors.push(`${where}.${key}: required field is missing`);
  }
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) errors.push(`${where}.${key}: unknown field (allowed: ${allowed.join(", ")})`);
  }
}

function checkText(value, where, errors) {
  if (!isNonEmptyString(value)) errors.push(`${where}: must be a non-empty string`);
}

function checkTextList(value, where, errors) {
  if (!Array.isArray(value) || value.length === 0) {
    errors.push(`${where}: must be a non-empty array of non-empty strings`);
    return;
  }
  value.forEach((item, index) => checkText(item, `${where}[${index}]`, errors));
}

/**
 * Lexical check of a catalog path: repository-relative, forward slashes, no
 * empty, "." or ".." segments. Returns an error message or null.
 */
export function lexicalPathProblem(relativePath) {
  if (!isNonEmptyString(relativePath)) return "must be a non-empty repository-relative path";
  if (relativePath.includes("\0")) return "must not contain NUL bytes";
  if (relativePath.includes("\\")) return "must use forward slashes";
  if (relativePath.startsWith("/") || /^[a-zA-Z]:/.test(relativePath) || path.isAbsolute(relativePath)) {
    return "must be repository-relative, not absolute";
  }
  const segments = relativePath.split("/");
  if (segments.some((segment) => segment === "" || segment === "." || segment === "..")) {
    return "must not contain empty, '.' or '..' segments";
  }
  return null;
}

// A ".." path segment means escape; a legal name that merely starts with ".."
// (e.g. "..foo") does not.
const isWithin = (base, target) => {
  const relative = path.relative(base, target);
  return (
    relative !== "" &&
    relative !== ".." &&
    !relative.startsWith(`..${path.sep}`) &&
    !path.isAbsolute(relative)
  );
};

/**
 * Resolves a catalog path to a regular file inside the root, rejecting lexical
 * traversal and symlinks whose real target leaves the root.
 * Returns { file } or { error }.
 */
export function resolveRepositoryFile(realRoot, relativePath) {
  const problem = lexicalPathProblem(relativePath);
  if (problem) return { error: problem };
  const lexical = path.resolve(realRoot, ...relativePath.split("/"));
  if (!isWithin(realRoot, lexical)) return { error: "resolves outside the repository root" };
  let real;
  try {
    real = realpathSync(lexical);
  } catch {
    return { error: `file not found at ${relativePath}` };
  }
  if (!isWithin(realRoot, real)) return { error: "resolves outside the repository root through a symlink" };
  let stats;
  try {
    stats = statSync(real);
  } catch {
    return { error: `file not readable at ${relativePath}` };
  }
  if (!stats.isFile()) return { error: "must name a regular file" };
  return { file: real };
}

export function sha256File(file) {
  return createHash("sha256").update(readFileSync(file)).digest("hex");
}

/**
 * Current git HEAD of the root, or null when git is unavailable or the root is
 * not itself a git work tree. Arguments are fixed; no catalog value reaches git.
 */
export function readGitHead(root) {
  try {
    const output = execFileSync("git", ["-C", root, "rev-parse", "--show-toplevel", "HEAD"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 5000,
    });
    const [topLevel, head] = output.trim().split(/\r?\n/);
    if (!topLevel || !head || !COMMIT_PATTERN.test(head)) return null;
    return realpathSync(topLevel) === realpathSync(root) ? head : null;
  } catch {
    return null;
  }
}

function validateEntry(entry, index, realRoot, errors) {
  const where = `fixtures[${index}]`;
  if (!isPlainObject(entry)) {
    errors.push(`${where}: must be an object`);
    return null;
  }
  if (Object.keys(entry).length === 0) {
    errors.push(`${where}: entry is empty`);
    return null;
  }
  checkKeys(entry, ENTRY_KEYS, where, errors);

  if (!isNonEmptyString(entry.id) || !ID_PATTERN.test(entry.id)) {
    errors.push(`${where}.id: must be lowercase letters/digits separated by '.' or '-'`);
  }
  if (!ENTRY_KINDS.includes(entry.kind)) {
    errors.push(`${where}.kind: must be one of ${ENTRY_KINDS.join(", ")}`);
  }
  checkText(entry.rights, `${where}.rights`, errors);
  checkText(entry.scenario, `${where}.scenario`, errors);
  checkTextList(entry.limits, `${where}.limits`, errors);

  if (isPlainObject(entry.provenance)) {
    const provenance = entry.provenance;
    checkKeys(provenance, PROVENANCE_KEYS, `${where}.provenance`, errors);
    if (!PROVENANCE_ORIGINS.includes(provenance.origin)) {
      errors.push(`${where}.provenance.origin: must be one of ${PROVENANCE_ORIGINS.join(", ")}`);
    }
    checkText(provenance.description, `${where}.provenance.description`, errors);
    if (typeof provenance.introducedInCommit !== "string" || !COMMIT_PATTERN.test(provenance.introducedInCommit)) {
      errors.push(`${where}.provenance.introducedInCommit: must be a full 40-character lowercase commit SHA`);
    }
  } else if ("provenance" in entry) {
    errors.push(`${where}.provenance: must be an object`);
  }

  if (isPlainObject(entry.assertions)) {
    const assertions = entry.assertions;
    checkKeys(assertions, ASSERTION_KEYS, `${where}.assertions`, errors);
    checkTextList(assertions.expected, `${where}.assertions.expected`, errors);
    if ("testPath" in assertions) {
      const resolved = resolveRepositoryFile(realRoot, assertions.testPath);
      if (resolved.error) errors.push(`${where}.assertions.testPath: ${resolved.error}`);
    }
  } else if ("assertions" in entry) {
    errors.push(`${where}.assertions: must be an object`);
  }

  let source = null;
  if (isPlainObject(entry.source)) {
    checkKeys(entry.source, SOURCE_KEYS, `${where}.source`, errors);
    const { path: sourcePath, sha256 } = entry.source;
    const hashIsValid = typeof sha256 === "string" && SHA256_PATTERN.test(sha256);
    if (!hashIsValid) errors.push(`${where}.source.sha256: must be 64 lowercase hex characters`);
    if ("path" in entry.source) {
      const resolved = resolveRepositoryFile(realRoot, sourcePath);
      if (resolved.error) {
        errors.push(`${where}.source.path: ${resolved.error}`);
      } else {
        const actual = sha256File(resolved.file);
        if (hashIsValid && actual !== sha256) {
          errors.push(
            `${where}.source.sha256: ${sourcePath} changed (recorded ${sha256}, actual ${actual}). ` +
              `Review the change; if the fixture is intentionally different, update the entry by hand.`,
          );
        }
        source = { path: sourcePath, sha256: actual };
      }
    }
  } else if ("source" in entry) {
    errors.push(`${where}.source: must be an object`);
  }

  return { id: entry.id, source };
}

/**
 * Validates the catalog under `root`. Pure apart from reading files under root
 * and (optionally) git HEAD. Returns { ok: true, receipt } or { ok: false, errors }.
 */
export function validateQualificationFixtures({
  root = DEFAULT_ROOT,
  catalogPath = CATALOG_RELATIVE_PATH,
  gitHead = readGitHead,
} = {}) {
  const errors = [];
  let realRoot;
  try {
    realRoot = realpathSync(root);
  } catch {
    return { ok: false, errors: [`repository root not found: ${root}`] };
  }

  const catalogFile = resolveRepositoryFile(realRoot, catalogPath);
  if (catalogFile.error) return { ok: false, errors: [`${catalogPath}: ${catalogFile.error}`] };

  let catalog;
  try {
    catalog = JSON.parse(readFileSync(catalogFile.file, "utf8"));
  } catch (error) {
    return { ok: false, errors: [`${catalogPath}: not valid JSON (${error.message})`] };
  }
  if (!isPlainObject(catalog)) return { ok: false, errors: [`${catalogPath}: top level must be an object`] };

  checkKeys(catalog, CATALOG_KEYS, "catalog", errors);
  if (catalog.format !== CATALOG_FORMAT) errors.push(`catalog.format: must be "${CATALOG_FORMAT}"`);
  if (!SUPPORTED_FORMAT_VERSIONS.includes(catalog.formatVersion)) {
    errors.push(`catalog.formatVersion: unsupported (supported: ${SUPPORTED_FORMAT_VERSIONS.join(", ")})`);
  }
  if (!Array.isArray(catalog.fixtures) || catalog.fixtures.length === 0) {
    errors.push("catalog.fixtures: must be a non-empty array");
    return { ok: false, errors };
  }

  const results = catalog.fixtures.map((entry, index) => validateEntry(entry, index, realRoot, errors));

  const seenIds = new Map();
  const seenPaths = new Map();
  catalog.fixtures.forEach((entry, index) => {
    if (!isPlainObject(entry)) return;
    if (isNonEmptyString(entry.id)) {
      if (seenIds.has(entry.id)) {
        errors.push(`fixtures[${index}].id: duplicate id "${entry.id}" (first used by fixtures[${seenIds.get(entry.id)}])`);
      } else seenIds.set(entry.id, index);
    }
    const sourcePath = isPlainObject(entry.source) ? entry.source.path : undefined;
    if (isNonEmptyString(sourcePath)) {
      // Lexical comparison: two different paths to the same file are not detected.
      const key = path.posix.normalize(sourcePath);
      if (seenPaths.has(key)) {
        errors.push(`fixtures[${index}].source.path: duplicate source "${sourcePath}" (first used by fixtures[${seenPaths.get(key)}])`);
      } else seenPaths.set(key, index);
    }
  });

  if (errors.length > 0) return { ok: false, errors };

  return {
    ok: true,
    receipt: {
      catalog: catalogPath,
      format: catalog.format,
      formatVersion: catalog.formatVersion,
      status: "valid",
      fixtures: results.map((result) => ({
        id: result.id,
        sourcePath: result.source.path,
        sourceSha256: result.source.sha256,
      })),
      // Run context, deliberately separate from fixture identity above.
      // gitHead is the checked-out HEAD only; hashes come from the working
      // tree, which may differ, so it does not prove the files are committed.
      run: {
        gitHead: gitHead(realRoot) ?? null,
        platform: process.platform,
        arch: process.arch,
        node: process.version,
      },
      scope:
        "Source identity check of working-tree bytes only; no fixture code, test, or application build was executed. run.gitHead is the checked-out HEAD only and does not prove the hashed files are committed or unmodified.",
    },
  };
}

export function runCli(argv = process.argv.slice(2), io = { stdout: process.stdout, stderr: process.stderr }) {
  if (argv.length > 0) {
    io.stderr.write(`Unexpected arguments: ${argv.join(" ")}\nUsage: node scripts/validate-qualification-fixtures.mjs\n`);
    return 2;
  }
  const result = validateQualificationFixtures();
  if (!result.ok) {
    io.stderr.write(
      `Qualification fixture catalog is invalid (${CATALOG_RELATIVE_PATH}):\n` +
        result.errors.map((error) => `  - ${error}`).join("\n") +
        "\n",
    );
    return 1;
  }
  io.stdout.write(`${JSON.stringify(result.receipt, null, 2)}\n`);
  return 0;
}

/**
 * True only when this file is the process entry point. Compares canonical
 * paths, because the module URL is already symlink-resolved (e.g. macOS
 * /var -> /private/var) while argv[1] is the path as typed. Importing the
 * module therefore never runs the CLI.
 */
function isMainModule() {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return realpathSync(entry) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isMainModule()) {
  process.exitCode = runCli();
}
