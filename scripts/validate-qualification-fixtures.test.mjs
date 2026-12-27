import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  CATALOG_RELATIVE_PATH,
  DEFAULT_ROOT,
  lexicalPathProblem,
  validateQualificationFixtures,
} from "./validate-qualification-fixtures.mjs";

const scriptPath = fileURLToPath(new URL("./validate-qualification-fixtures.mjs", import.meta.url));
const repoRoot = path.resolve(path.dirname(scriptPath), "..");

const SOURCE = "fixtures/sample.ts";
const TEST = "fixtures/sample.test.ts";
const SOURCE_TEXT = 'export const sample = "synthetic"\n';
const sha = (text) => createHash("sha256").update(text).digest("hex");

const entry = (overrides = {}) => ({
  id: "test.sample",
  kind: "fixture-source",
  source: { path: SOURCE, sha256: sha(SOURCE_TEXT) },
  provenance: {
    origin: "synthetic",
    description: "Hand-written constant.",
    introducedInCommit: "a".repeat(40),
  },
  rights: "Test code.",
  scenario: "Sample.",
  assertions: { testPath: TEST, expected: ["Sample is synthetic."] },
  limits: ["Sample only."],
  ...overrides,
});

const catalog = (fixtures) => ({
  format: "adt-qualification-fixture-catalog",
  formatVersion: 1,
  fixtures,
});

let root;
let outside;

const write = (relative, content) => {
  const file = path.join(root, ...relative.split("/"));
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, content);
};
const writeCatalog = (value) =>
  write(CATALOG_RELATIVE_PATH, typeof value === "string" ? value : JSON.stringify(value));
const validate = () => validateQualificationFixtures({ root, gitHead: () => null });
const errorsOf = () => {
  const result = validate();
  expect(result.ok).toBe(false);
  return result.errors.join("\n");
};

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), "qual-fixtures-"));
  outside = mkdtempSync(path.join(tmpdir(), "qual-outside-"));
  write(SOURCE, SOURCE_TEXT);
  write(TEST, "// test\n");
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
  rmSync(outside, { recursive: true, force: true });
});

describe("validateQualificationFixtures", () => {
  it("accepts a valid catalog and returns a receipt separating identity from run context", () => {
    writeCatalog(catalog([entry()]));
    const result = validateQualificationFixtures({ root, gitHead: () => "b".repeat(40) });
    expect(result.ok).toBe(true);
    expect(result.receipt.fixtures).toEqual([
      { id: "test.sample", sourcePath: SOURCE, sourceSha256: sha(SOURCE_TEXT) },
    ]);
    expect(result.receipt.run).toEqual({
      gitHead: "b".repeat(40),
      platform: process.platform,
      arch: process.arch,
      node: process.version,
    });
    expect(result.receipt.fixtures[0]).not.toHaveProperty("gitHead");
    expect(result.receipt.scope).toMatch(/gitHead is the checked-out HEAD only/);
    expect(result.receipt.scope).toMatch(/does not prove the hashed files are committed or unmodified/);
  });

  it("reports a null git head when none is available", () => {
    writeCatalog(catalog([entry()]));
    expect(validate().receipt.run.gitHead).toBeNull();
  });

  it("fails when the catalog file is missing", () => {
    expect(errorsOf()).toMatch(/fixtures\.json: file not found/);
  });

  it("fails on invalid JSON and non-object catalogs", () => {
    writeCatalog("{ not json");
    expect(errorsOf()).toMatch(/not valid JSON/);
    writeCatalog("[]");
    expect(errorsOf()).toMatch(/top level must be an object/);
  });

  it("fails on wrong format, unsupported version and empty fixtures", () => {
    writeCatalog({ format: "other", formatVersion: 2, fixtures: [] });
    const errors = errorsOf();
    expect(errors).toMatch(/catalog\.format/);
    expect(errors).toMatch(/catalog\.formatVersion: unsupported/);
    expect(errors).toMatch(/catalog\.fixtures: must be a non-empty array/);
  });

  it("fails on empty, non-object and incomplete entries", () => {
    const { limits: _limits, ...withoutLimits } = entry({ id: "test.three" });
    writeCatalog(catalog([{}, "text", withoutLimits]));
    const errors = errorsOf();
    expect(errors).toMatch(/fixtures\[0\]: entry is empty/);
    expect(errors).toMatch(/fixtures\[1\]: must be an object/);
    expect(errors).toMatch(/fixtures\[2\]\.limits: required field is missing/);
  });

  it("fails on malformed metadata and unknown fields", () => {
    writeCatalog(
      catalog([
        entry({
          id: "Bad ID",
          kind: "corpus",
          rights: " ",
          limits: [],
          provenance: { origin: "scraped", description: "", introducedInCommit: "abc" },
          assertions: { testPath: TEST, expected: [""] },
          licence: "typo",
        }),
      ]),
    );
    const errors = errorsOf();
    for (const pattern of [
      /\.id: must be lowercase/,
      /\.kind: must be one of/,
      /\.rights: must be a non-empty string/,
      /\.limits: must be a non-empty array/,
      /\.provenance\.origin/,
      /\.provenance\.description/,
      /\.provenance\.introducedInCommit/,
      /\.assertions\.expected\[0\]/,
      /\.licence: unknown field/,
    ]) {
      expect(errors).toMatch(pattern);
    }
  });

  it("fails with actionable detail when the source is missing", () => {
    rmSync(path.join(root, ...SOURCE.split("/")));
    writeCatalog(catalog([entry()]));
    expect(errorsOf()).toMatch(/source\.path: file not found at fixtures\/sample\.ts/);
  });

  it("fails when the source bytes changed, reporting both hashes and not rewriting the catalog", () => {
    writeCatalog(catalog([entry()]));
    const before = readFileSync(path.join(root, CATALOG_RELATIVE_PATH), "utf8");
    write(SOURCE, `${SOURCE_TEXT} `);
    const errors = errorsOf();
    expect(errors).toContain(`recorded ${sha(SOURCE_TEXT)}`);
    expect(errors).toContain(`actual ${sha(`${SOURCE_TEXT} `)}`);
    expect(errors).toMatch(/update the entry by hand/);
    expect(readFileSync(path.join(root, CATALOG_RELATIVE_PATH), "utf8")).toBe(before);
  });

  it("fails on a malformed hash", () => {
    writeCatalog(catalog([entry({ source: { path: SOURCE, sha256: "ABC" } })]));
    expect(errorsOf()).toMatch(/source\.sha256: must be 64 lowercase hex/);
  });

  it("fails on duplicate ids and duplicate source paths", () => {
    writeCatalog(catalog([entry(), entry(), entry({ id: "test.other" })]));
    const errors = errorsOf();
    expect(errors).toMatch(/fixtures\[1\]\.id: duplicate id "test\.sample" \(first used by fixtures\[0\]\)/);
    expect(errors).toMatch(/fixtures\[2\]\.source\.path: duplicate source/);
  });

  it("fails when the assertion test file is missing", () => {
    writeCatalog(catalog([entry({ assertions: { testPath: "fixtures/missing.test.ts", expected: ["x"] } })]));
    expect(errorsOf()).toMatch(/assertions\.testPath: file not found/);
  });

  it.each([
    ["../outside.ts", /'\.\.' segments/],
    ["fixtures/../fixtures/sample.ts", /'\.\.' segments/],
    ["./fixtures/sample.ts", /'\.' or '\.\.' segments/],
    ["/etc/hosts", /not absolute/],
    ["C:/Windows/win.ini", /not absolute/],
    ["fixtures\\sample.ts", /forward slashes/],
    ["fixtures//sample.ts", /empty/],
    ["", /non-empty/],
  ])("rejects the invalid reference %j", (reference, pattern) => {
    writeCatalog(catalog([entry({ source: { path: reference, sha256: sha(SOURCE_TEXT) } })]));
    expect(errorsOf()).toMatch(pattern);
    expect(lexicalPathProblem(reference)).not.toBeNull();
  });

  it("accepts in-root names that merely start with '..' (not a '..' segment)", () => {
    // path.relative(root, file) yields "..foo/sample.ts" and "..bar.ts" here;
    // only an exact ".." segment is an escape.
    write("..foo/sample.ts", SOURCE_TEXT);
    write("..bar.ts", "// test\n");
    writeCatalog(
      catalog([
        entry({
          source: { path: "..foo/sample.ts", sha256: sha(SOURCE_TEXT) },
          assertions: { testPath: "..bar.ts", expected: ["x"] },
        }),
      ]),
    );
    const result = validate();
    expect(result.errors).toBeUndefined();
    expect(result.ok).toBe(true);
    expect(result.receipt.fixtures).toEqual([
      { id: "test.sample", sourcePath: "..foo/sample.ts", sourceSha256: sha(SOURCE_TEXT) },
    ]);
  });

  it("rejects a directory as a source", () => {
    writeCatalog(catalog([entry({ source: { path: "fixtures", sha256: sha(SOURCE_TEXT) } })]));
    expect(errorsOf()).toMatch(/must name a regular file/);
  });

  it.skipIf(process.platform === "win32")("rejects source and test symlinks that escape the root", () => {
    writeFileSync(path.join(outside, "secret.ts"), SOURCE_TEXT);
    symlinkSync(path.join(outside, "secret.ts"), path.join(root, "fixtures", "escape.ts"));
    symlinkSync(outside, path.join(root, "fixtures", "escape-dir"));
    writeCatalog(
      catalog([
        entry({
          source: { path: "fixtures/escape.ts", sha256: sha(SOURCE_TEXT) },
          assertions: { testPath: "fixtures/escape-dir/secret.ts", expected: ["x"] },
        }),
      ]),
    );
    const errors = errorsOf();
    expect(errors).toMatch(/source\.path: resolves outside the repository root through a symlink/);
    expect(errors).toMatch(/assertions\.testPath: resolves outside the repository root through a symlink/);
  });

  it.skipIf(process.platform === "win32")("accepts a symlink that stays inside the root", () => {
    symlinkSync(path.join(root, ...SOURCE.split("/")), path.join(root, "fixtures", "alias.ts"));
    writeCatalog(catalog([entry({ source: { path: "fixtures/alias.ts", sha256: sha(SOURCE_TEXT) } })]));
    expect(validate().ok).toBe(true);
  });
});

describe("committed catalog", () => {
  it("resolves the repository root from the script location", () => {
    expect(DEFAULT_ROOT).toBe(repoRoot);
  });

  it("validates against the tracked fixture sources", () => {
    const result = validateQualificationFixtures({ gitHead: () => null });
    expect(result.errors).toBeUndefined();
    expect(result.receipt.fixtures.map((fixture) => fixture.id)).toContain("llm.generated-image.tiny-png-jpeg");
  });
});

describe("CLI", () => {
  const run = (script, args = []) =>
    spawnSync(process.execPath, [script, ...args], { cwd: tmpdir(), encoding: "utf8" });

  it("prints a JSON receipt and exits 0 for the committed catalog from another directory", () => {
    const result = run(scriptPath);
    expect(result.stderr).toBe("");
    expect(result.status).toBe(0);
    const receipt = JSON.parse(result.stdout);
    expect(receipt.status).toBe("valid");
    expect(receipt.fixtures.length).toBeGreaterThan(0);
    expect(receipt.run).toHaveProperty("gitHead");
    expect(receipt.run.platform).toBe(process.platform);
  });

  // A copy inside a temp root validates that root's catalog. On macOS the temp
  // root is under /var, a symlink to /private/var, which exercises main-entry
  // detection through a symlinked argv path.
  const copyScriptIntoRoot = () => {
    const copied = path.join(root, "scripts", "validate-qualification-fixtures.mjs");
    mkdirSync(path.dirname(copied), { recursive: true });
    copyFileSync(scriptPath, copied);
    return copied;
  };

  it("runs a copied script against its own temp root and prints that root's receipt", () => {
    const copied = copyScriptIntoRoot();
    writeCatalog(catalog([entry()]));
    const result = run(copied);
    expect(result.stderr).toBe("");
    expect(result.status).toBe(0);
    const receipt = JSON.parse(result.stdout);
    expect(receipt.fixtures).toEqual([
      { id: "test.sample", sourcePath: SOURCE, sourceSha256: sha(SOURCE_TEXT) },
    ]);
    // The temp root is not its own git work tree.
    expect(receipt.run.gitHead).toBeNull();
  });

  it("does not run the CLI when the module is only imported", () => {
    const copied = copyScriptIntoRoot();
    writeCatalog(catalog([entry({ source: { path: SOURCE, sha256: "0".repeat(64) } })]));
    const importer = `await import(${JSON.stringify(pathToFileURL(copied).href)});`;
    const result = spawnSync(process.execPath, ["--input-type=module", "-e", importer], {
      cwd: tmpdir(),
      encoding: "utf8",
    });
    expect(result.status).toBe(0);
    expect(result.stdout).toBe("");
    expect(result.stderr).toBe("");
  });

  it("exits 1 with errors on stderr when its own root holds an invalid catalog", () => {
    const copied = copyScriptIntoRoot();
    writeCatalog(catalog([entry({ source: { path: SOURCE, sha256: "0".repeat(64) } })]));
    const result = run(copied);
    expect(result.status).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr).toMatch(/Qualification fixture catalog is invalid/);
    expect(result.stderr).toMatch(/fixtures\/sample\.ts changed/);
  });

  it("exits 2 on unexpected arguments", () => {
    const result = run(scriptPath, ["--fix"]);
    expect(result.status).toBe(2);
    expect(result.stderr).toMatch(/Usage:/);
  });
});
