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
    expect(errors).toMatch(/catalog\.format: must be/);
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

// Git checkout compatibility of the catalogued source, exercised with real
// local git repositories on the host OS. This is not Windows runtime evidence.
// The fixture source and its assertion test are only copied and hashed, never
// imported or executed.
const gitAvailable = spawnSync("git", ["--version"], { encoding: "utf8" }).status === 0;

describe.skipIf(!gitAvailable)("git checkout of the catalogued source", () => {
  const FIXTURE_ID = "llm.generated-image.tiny-png-jpeg";
  const committed = JSON.parse(readFileSync(path.join(repoRoot, CATALOG_RELATIVE_PATH), "utf8"));
  const fixture = committed.fixtures.find((candidate) => candidate.id === FIXTURE_ID);
  const SOURCE_PATH = fixture.source.path;
  const TEST_PATH = fixture.assertions.testPath;
  const RECORDED_SHA = fixture.source.sha256;
  const toNative = (relative) => path.join(...relative.split("/"));
  const crlfCount = (buffer) => (buffer.toString("latin1").match(/\r\n/g) ?? []).length;
  const TIMEOUT = 30_000;

  let owned = [];
  let env;

  beforeEach(() => {
    const gitHome = mkdtempSync(path.join(tmpdir(), "qual-git-home-"));
    owned = [gitHome];
    const emptyConfig = path.join(gitHome, "empty-gitconfig");
    writeFileSync(emptyConfig, "");
    // Inherit nothing git-specific from the caller and read no user or system
    // config: XDG points at an owned empty directory, the global config is
    // an empty owned file, and the system config is disabled.
    env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_")));
    Object.assign(env, {
      XDG_CONFIG_HOME: gitHome,
      GIT_CONFIG_GLOBAL: emptyConfig,
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_TERMINAL_PROMPT: "0",
    });
  });

  afterEach(() => {
    for (const dir of owned) rmSync(dir, { recursive: true, force: true });
    owned = [];
  });

  const tempDir = (prefix) => {
    const dir = mkdtempSync(path.join(tmpdir(), prefix));
    owned.push(dir);
    return dir;
  };

  const git = (cwd, args) => {
    const result = spawnSync("git", args, { cwd, env, encoding: "utf8", timeout: 10_000 });
    expect(result.status, `git ${args.join(" ")}\n${result.stderr}`).toBe(0);
    return result.stdout.trim();
  };

  // Seeds a repository from this checkout's real files, including the real
  // .gitattributes unless `withAttributes` is false. Committed with LF bytes.
  const seedRepository = ({ withAttributes }) => {
    const seed = tempDir("qual-git-seed-");
    const files = [CATALOG_RELATIVE_PATH, "scripts/validate-qualification-fixtures.mjs", SOURCE_PATH, TEST_PATH];
    if (withAttributes) files.push(".gitattributes");
    for (const relative of files) {
      const target = path.join(seed, toNative(relative));
      mkdirSync(path.dirname(target), { recursive: true });
      copyFileSync(path.join(repoRoot, toNative(relative)), target);
    }
    git(seed, ["-c", "init.defaultBranch=main", "init", "-q"]);
    git(seed, ["-c", "core.autocrlf=false", "add", "-A"]);
    git(seed, [
      "-c", "user.name=Qualification Test",
      "-c", "user.email=qualification-test@example.invalid",
      "-c", "commit.gpgsign=false",
      "-c", "core.autocrlf=false",
      "commit", "-q", "--no-verify", "-m", "seed",
    ]);
    return seed;
  };

  // Local clone (a filesystem path, no network); `config` is applied to the
  // new repository before its first checkout.
  const cloneFrom = (seed, config = []) => {
    const clone = path.join(tempDir("qual-git-clone-"), "checkout");
    git(tmpdir(), ["clone", "-q", ...config.flatMap((entry) => ["-c", entry]), "--", seed, clone]);
    return clone;
  };

  const runCli = (clone) =>
    spawnSync(process.execPath, [path.join(clone, "scripts", "validate-qualification-fixtures.mjs")], {
      cwd: tmpdir(),
      env,
      encoding: "utf8",
      timeout: 10_000,
    });

  const expectValidCheckout = (clone) => {
    const original = readFileSync(path.join(repoRoot, toNative(SOURCE_PATH)));
    const checkedOut = readFileSync(path.join(clone, toNative(SOURCE_PATH)));
    expect(crlfCount(checkedOut)).toBe(0);
    expect(checkedOut.equals(original)).toBe(true);
    expect(createHash("sha256").update(checkedOut).digest("hex")).toBe(RECORDED_SHA);

    const result = runCli(clone);
    expect(result.stderr).toBe("");
    expect(result.status).toBe(0);
    const receipt = JSON.parse(result.stdout);
    expect(receipt.status).toBe("valid");
    expect(receipt.fixtures).toContainEqual({ id: FIXTURE_ID, sourcePath: SOURCE_PATH, sourceSha256: RECORDED_SHA });
    expect(receipt.run.gitHead).toBe(git(clone, ["rev-parse", "HEAD"]));
  };

  it("keeps exact source bytes in a fresh default checkout", () => {
    const clone = cloneFrom(seedRepository({ withAttributes: true }));
    expectValidCheckout(clone);
  }, TIMEOUT);

  it("keeps exact source bytes with core.autocrlf=true, and only for that path", () => {
    const clone = cloneFrom(seedRepository({ withAttributes: true }), ["core.autocrlf=true"]);
    expect(git(clone, ["config", "core.autocrlf"])).toBe("true");
    expect(git(clone, ["check-attr", "eol", "--", SOURCE_PATH])).toBe(`${SOURCE_PATH}: eol: lf`);
    expectValidCheckout(clone);
    // The rule is narrow: an unlisted text file in the same checkout still
    // gets CRLF from autocrlf.
    expect(git(clone, ["check-attr", "eol", "--", TEST_PATH])).toBe(`${TEST_PATH}: eol: unspecified`);
    expect(crlfCount(readFileSync(path.join(clone, toNative(TEST_PATH))))).toBeGreaterThan(0);
  }, TIMEOUT);

  it("fails the core.autocrlf=true checkout when the attributes file is absent", () => {
    const clone = cloneFrom(seedRepository({ withAttributes: false }), ["core.autocrlf=true"]);
    expect(crlfCount(readFileSync(path.join(clone, toNative(SOURCE_PATH))))).toBeGreaterThan(0);
    const result = runCli(clone);
    expect(result.status).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain(`${SOURCE_PATH} changed (recorded ${RECORDED_SHA}`);
  }, TIMEOUT);

  it("still reports a hash mismatch when the checked-out source bytes change", () => {
    const clone = cloneFrom(seedRepository({ withAttributes: true }), ["core.autocrlf=true"]);
    const source = path.join(clone, toNative(SOURCE_PATH));
    writeFileSync(source, Buffer.concat([readFileSync(source), Buffer.from("// changed\n")]));
    const result = runCli(clone);
    expect(result.status).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr).toMatch(/Qualification fixture catalog is invalid/);
    expect(result.stderr).toContain(`${SOURCE_PATH} changed (recorded ${RECORDED_SHA}`);
  }, TIMEOUT);
});
