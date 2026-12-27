// Checks that every workspace package.json script points at something that exists.
//
// `apps/api`'s old `build:sidecar` ran `pnpm compile`, a script that had never
// existed, and nothing caught it (#1143). This test reads every workspace
// package.json and asserts that:
//   - each `node <file>` target exists;
//   - each `pnpm <name>`, `pnpm run <name>`, `npm run <name>` and
//     `pnpm --filter <pkg> <name>` resolves to a script in that package, a
//     binary in node_modules/.bin, or a pnpm built-in command.

import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");

// pnpm commands that are not scripts or binaries. Only the ones a script could
// plausibly call are listed; add one here if a new script needs it.
const PNPM_BUILTINS = new Set([
  "add",
  "audit",
  "dlx",
  "exec",
  "install",
  "i",
  "list",
  "ls",
  "outdated",
  "pack",
  "prune",
  "publish",
  "rebuild",
  "remove",
  "rm",
  "store",
  "test",
  "update",
  "up",
  "why",
]);

// pnpm options that take a value as the next token.
const PNPM_OPTIONS_WITH_VALUE = new Set(["--filter", "-F", "--dir", "-C", "--workspace-concurrency"]);

/** Reads the root package.json and every package matched by pnpm-workspace.yaml. */
function loadWorkspacePackages(root) {
  const workspaceYaml = readFileSync(join(root, "pnpm-workspace.yaml"), "utf8");
  // Only the `dir/*` form is used in this repo; fail loudly if that changes.
  const globs = [...workspaceYaml.matchAll(/^\s*-\s*["']?([^"'\s]+)["']?\s*$/gm)].map((m) => m[1]);
  const dirs = [root];
  for (const glob of globs) {
    if (!glob.endsWith("/*") || glob.slice(0, -2).includes("*")) {
      throw new Error(`Unsupported workspace glob in pnpm-workspace.yaml: ${glob}`);
    }
    const parent = join(root, glob.slice(0, -2));
    for (const entry of readdirSync(parent, { withFileTypes: true })) {
      if (entry.isDirectory() && existsSync(join(parent, entry.name, "package.json"))) {
        dirs.push(join(parent, entry.name));
      }
    }
  }
  return dirs.map((dir) => {
    const json = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
    return { dir, name: json.name, scripts: json.scripts ?? {} };
  });
}

/** Splits a script into its commands (on &&, ||, ; and |), each as whitespace tokens. */
function splitCommands(script) {
  return script
    .split(/&&|\|\||;|\|/)
    .map((command) => command.trim().split(/\s+/).filter(Boolean))
    .filter((tokens) => tokens.length > 0);
}

/**
 * Returns one message per script reference that resolves to nothing.
 * `packages` is [{ dir, name, scripts }], the first entry being the workspace root.
 */
export function findBrokenScriptReferences(packages, { fileExists = existsSync } = {}) {
  const root = packages[0].dir;
  const byName = new Map(packages.map((pkg) => [pkg.name, pkg]));
  const binExists = (pkg, bin) =>
    fileExists(join(pkg.dir, "node_modules", ".bin", bin)) ||
    fileExists(join(root, "node_modules", ".bin", bin));
  const problems = [];

  for (const pkg of packages) {
    const where = relative(root, join(pkg.dir, "package.json")).replaceAll("\\", "/");
    for (const [scriptName, script] of Object.entries(pkg.scripts)) {
      const report = (message) => problems.push(`${where} "${scriptName}": ${message}`);

      for (const tokens of splitCommands(script)) {
        const [command, ...args] = tokens;

        if (command === "node") {
          const target = args.find((arg) => !arg.startsWith("-"));
          // `node -e "..."` and friends run inline code, not a file.
          if (args.some((arg) => arg === "-e" || arg === "--eval" || arg === "-p") || !target) continue;
          if (!fileExists(join(pkg.dir, target))) report(`node target ${target} does not exist`);
          continue;
        }

        if (command === "npm") {
          if (args[0] === "run" && args[1] && !(args[1] in pkg.scripts)) {
            report(`npm run ${args[1]} is not a script in ${pkg.name}`);
          }
          continue;
        }

        if (command !== "pnpm") continue;

        const filters = [];
        let name;
        for (let i = 0; i < args.length; i++) {
          const arg = args[i];
          if (PNPM_OPTIONS_WITH_VALUE.has(arg)) {
            if (arg === "--filter" || arg === "-F") filters.push(args[i + 1]);
            i++;
          } else if (arg.startsWith("--filter=")) {
            filters.push(arg.slice("--filter=".length));
          } else if (arg.startsWith("-")) {
            continue;
          } else if (arg === "run" && name === undefined) {
            continue;
          } else {
            name = arg;
            break;
          }
        }
        if (name === undefined || PNPM_BUILTINS.has(name)) continue;

        const targets = filters.length > 0 ? filters.map((filter) => byName.get(filter) ?? filter) : [pkg];
        for (const target of targets) {
          if (typeof target === "string") {
            report(`pnpm --filter ${target} matches no workspace package`);
          } else if (!(name in target.scripts) && !binExists(target, name)) {
            report(`pnpm ${name} is not a script, binary or built-in in ${target.name}`);
          }
        }
      }
    }
  }
  return problems;
}

describe("workspace package.json scripts", () => {
  it("only reference scripts, binaries and files that exist", () => {
    expect(findBrokenScriptReferences(loadWorkspacePackages(repoRoot))).toEqual([]);
  });

  it("reports a pnpm script that does not exist (the old build:sidecar defect)", () => {
    const packages = [
      { dir: "/repo", name: "root", scripts: { build: "pnpm --filter @adt/api build:sidecar" } },
      {
        dir: "/repo/apps/api",
        name: "@adt/api",
        scripts: { bundle: "node scripts/bundle.mjs", "build:sidecar": "pnpm bundle && pnpm compile" },
      },
    ];
    const files = new Set([join("/repo/apps/api", "scripts/bundle.mjs")]);
    expect(findBrokenScriptReferences(packages, { fileExists: (path) => files.has(path) })).toEqual([
      'apps/api/package.json "build:sidecar": pnpm compile is not a script, binary or built-in in @adt/api',
    ]);
  });

  it("reports a missing node target, a missing npm script and an unknown filter", () => {
    const packages = [
      {
        dir: "/repo",
        name: "root",
        scripts: {
          a: "node scripts/missing.mjs",
          b: "npm run nope",
          c: "pnpm --filter @adt/ghost build",
          d: "node -e \"console.log(1)\"",
          e: "pnpm install && pnpm exec tsc",
        },
      },
    ];
    expect(findBrokenScriptReferences(packages, { fileExists: () => false })).toEqual([
      'package.json "a": node target scripts/missing.mjs does not exist',
      'package.json "b": npm run nope is not a script in root',
      'package.json "c": pnpm --filter @adt/ghost matches no workspace package',
    ]);
  });
});
