import { spawnSync } from "node:child_process"
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { createRequire } from "node:module"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { expect, it } from "vitest"

const workflow = readFileSync(new URL("../.github/workflows/ci.yml", import.meta.url), "utf8")
const job = workflow.match(/^  i18n:\n(?:^    .*\n|^\n)*/m)[0]
const studio = createRequire(new URL("../apps/studio/package.json", import.meta.url))
const cli = join(dirname(studio.resolve("@lingui/cli")), "lingui.js")

it("keeps PR translation as a fallback and checks the result before committing", () => {
  expect(job).toContain("git diff -- apps/studio/src/locales/")
  expect(job).not.toContain("grep -c '^msgstr")
  expect(job).toContain("continue-on-error: ${{ github.event_name == 'pull_request' }}")
  const steps = job.split("      - name: ")
  const index = (command) => steps.findIndex(step => step.includes(command))
  const check = index("check-translation-gaps.mjs")
  expect(check).toBeGreaterThan(0)
  expect(steps[check]).toContain("steps.compile.outcome == 'failure'")
  expect(index("translate:missing")).toBeGreaterThan(check)
  expect(steps[index("translate:missing")]).toContain("steps.gaps.outcome == 'success'")
  expect(steps[index("git commit")]).toContain("steps.translate.outcome == 'success'")
  expect(index("git commit")).toBeGreaterThan(index("translate:missing"))
  expect(steps[index("git commit")]).toMatch(/compile --strict --verbose[\s\S]*git commit/)
  // The branch name is contributor-controlled: it reaches the shell as a quoted variable only.
  expect(job).not.toMatch(/\$\{\{\s*github\.head_ref/)
  expect(steps[index("git commit")]).toContain('git push origin "HEAD:$GITHUB_HEAD_REF"')
  // Without a key the job names the fix a contributor can make.
  const noKey = steps[index("translate:missing")].match(/if \[ -z "\$OPENAI_API_KEY" \]; then\n([\s\S]*?)\n\s+fi/)[1]
  expect(noKey).toContain("::error::")
  expect(noKey).toMatch(/empty msgstr entries listed above/)
  expect(noKey).toContain("OPENAI_API_KEY=<key> pnpm --filter @adt/studio translate:missing")
  expect(noKey).toContain("exit 1")
})

// The Lingui CLI breaks on some Node versions in ways that hide the cause. Measured
// with 6.4.0: Node 20.19 fails with a stack trace; 23.7, 23.11, 24.0 and 24.1 exit 0
// having done nothing; 22.18, 22.19, 24.2 and 24.11 compile. Name the cause instead.
// The floor of the 22 line is the one Lingui declares.
function assertNodeRunsLingui(version = process.versions.node) {
  const [floorMajor, floorMinor] = JSON.parse(readFileSync(join(dirname(cli), "../package.json"), "utf8")).engines.node.match(/\d+/g).map(Number)
  const [major, minor] = version.split(".").map(Number)
  const supported = major === floorMajor ? minor >= floorMinor : major === 24 ? minor >= 2 : major > 24
  if (!supported) {
    throw new Error(
      `Node ${version} cannot run the Lingui CLI this test uses. ` +
      `Use Node ${floorMajor}.${floorMinor} or later on the ${floorMajor} line, or 24.2 or later.`,
    )
  }
}

it("names the Node version when it cannot run the Lingui CLI", () => {
  for (const version of ["20.19.0", "22.18.0", "23.7.0", "23.11.1", "24.0.0", "24.1.0"]) {
    expect(() => assertNodeRunsLingui(version), version).toThrow(/cannot run the Lingui CLI.*22\.19 or later/)
  }
  for (const version of ["22.19.0", "22.23.5", "24.2.0", "24.11.0", "25.0.0"]) {
    expect(() => assertNodeRunsLingui(version), version).not.toThrow()
  }
})

it("ignores obsolete English messages but reports an untranslated active message", () => {
  assertNodeRunsLingui()
  const cwd = mkdtempSync(join(tmpdir(), "ci-i18n-"))
  const write = (file, text) => writeFileSync(join(cwd, file), text)
  const checkGaps = () => spawnSync(process.execPath, [
    fileURLToPath(new URL("../apps/studio/scripts/check-translation-gaps.mjs", import.meta.url)),
    "locales/en.po", "locales/uk.po",
  ], { cwd, encoding: "utf8" })
  // Exercise the flags used by CI against a minimal version of #849.
  function run(command) {
    const args = job.match(new RegExp(`@adt/studio (${command} .*)`))[1].trim().split(/\s+/)
    const result = spawnSync(process.execPath, [cli, ...args, "--workers", "1"], {
      cwd,
      encoding: "utf8",
    })
    if (result.error) throw result.error
    return result
  }
  try {
    write("lingui.config.ts", `export default {
      locales: ["en", "uk"], sourceLocale: "en",
      catalogs: [{ path: "<rootDir>/locales/{locale}", include: ["src"] }]
    }`)
    mkdirSync(join(cwd, "src"))
    mkdirSync(join(cwd, "locales"))
    write("src/message.ts", 'import { msg } from "@lingui/core/macro"; export const label = msg`Save`')
    const header = 'msgid ""\nmsgstr ""\n"Content-Type: text/plain; charset=UTF-8\\n"\n\n'
    write("locales/en.po", header + 'msgid "Save"\nmsgstr "Save"\n\n#~ msgid "Old"\n#~ msgstr "Old"\n')
    write("locales/uk.po", header + 'msgid "Save"\nmsgstr "Зберегти"\n\n#~ msgid "Older"\n#~ msgstr ""\n')
    // A failed compile with no active gaps must stop before the credential step.
    const noGaps = checkGaps()
    expect(noGaps.status).toBe(1)
    expect(noGaps.stderr).toContain("No missing active translations")
    const extracted = run("extract")
    expect(extracted.status, extracted.stderr).toBe(0)
    const source = readFileSync(join(cwd, "locales/en.po"), "utf8")
    expect(source).toContain('msgid "Save"')
    expect(source).not.toContain("Old")
    const valid = run("compile")
    expect(valid.status, valid.stderr).toBe(0)

    write("locales/uk.po", header + 'msgid "Save"\nmsgstr ""\n')
    const gaps = checkGaps()
    expect(gaps.status, gaps.stderr).toBe(0)
    expect(gaps.stdout).toContain("uk is missing 1 translation")
    expect(gaps.stdout).not.toContain("en.po")
    const missing = run("compile")
    expect(missing.status).toBe(1)
    expect(missing.stderr).toContain("uk")
    expect(missing.stderr).toContain("Save")
  } finally {
    rmSync(cwd, { recursive: true, force: true })
  }
}, 30_000)
