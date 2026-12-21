import { readdirSync, readFileSync, statSync } from "node:fs"
import { join, relative } from "node:path"
import { describe, expect, it } from "vitest"

/**
 * Guards the new pipeline UI's run entry points: every run it starts goes through
 * `useConsentedQueueRun` (ProtectedRunConsent.tsx), so a run through Sectioning or the
 * table of contents can never replace manual work without develop's consent step.
 */
const SRC = join(__dirname, "../../../../..")
const NEW_UI = [join(SRC, "components/app"), join(SRC, "routes")]
const GATE = "components/app/screens/pipeline/runs/ProtectedRunConsent.tsx"

/** Classic run starters the new UI may use, and why each cannot reach Sectioning or Contents. */
const ALLOWED_CLASSIC_STARTERS: Record<string, string> = {
  useRunEasyRead: "queues easy-read → easy-read only",
  useExtractRerun: "queues extract → extract only (develop's resume / retry / replace)",
  SourceGenerationNotice:
    "re-runs only its own stage (toc, quizzes or glossary) through develop's useStageRunConfirmation for that stage — the same consent the gate asks for toc; quizzes and glossary hold no protected work",
}
const CLASSIC_STARTERS = ["useRunEasyRead", "useExtractRerun","LandingPageShell", "SourceGenerationNotice", "SectioningView", "OutputReview", "ReviewActions"]

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return sources(path)
    return /\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : []
  })
}

const files = NEW_UI.flatMap(sources)
  .filter((path) => !path.includes("/routes/") || /routes\/(_app\.pipeline|books\.)/.test(path) || path.endsWith("_app.tsx"))
  .map((path) => ({ path: relative(SRC, path), text: readFileSync(path, "utf8") }))

describe("new pipeline run entry points", () => {
  it("scans the new UI", () => {
    expect(files.length).toBeGreaterThan(100)
    expect(files.some((file) => file.path === GATE)).toBe(true)
  })

  it("takes queueRun from useBookRun only in the consent gate", () => {
    const direct = files.filter(
      (file) =>
        file.path !== GATE &&
        (/\{[^}]*\bqueueRun\b[^}]*\}\s*=\s*useBookRun\(/.test(file.text) || /useBookRun\(\)\s*\.\s*queueRun\b/.test(file.text)),
    )
    expect(direct.map((file) => file.path)).toEqual([])
  })

  it("never calls api.runStages directly", () => {
    expect(files.filter((file) => /\bapi\s*\.\s*runStages\s*\(/.test(file.text)).map((file) => file.path)).toEqual([])
  })

  it("uses no classic run starter that skips the gate", () => {
    const found = files.flatMap((file) =>
      CLASSIC_STARTERS.filter((name) => !(name in ALLOWED_CLASSIC_STARTERS) && new RegExp(`import[^;]*\\b${name}\\b`).test(file.text)).map(
        (name) => `${file.path}: ${name}`,
      ),
    )
    expect(found).toEqual([])
  })

  it("re-runs Extract only through develop's useExtractRerun (a bare extract run is refused on a book with pages)", () => {
    const bare = files
      // The lab's simulated server answers a status with this range; it starts nothing.
      .filter((file) => !file.path.startsWith("components/app/lab/"))
      .filter((file) => /fromStage:\s*"extract",\s*toStage:\s*"extract"/.test(file.text) || /useStage(?:Re)?[Rr]un\([^)]*"extract"\s*\)/.test(file.text))
      .map((file) => file.path)
    expect(bare).toEqual([])
  })

  it("keeps Extract re-runs on the new screen (develop's follow opens its old /books/… route)", () => {
    const following = files
      .filter((file) => /useExtractRerun\(/.test(file.text))
      .filter((file) => /\.start\(\s*\)|\.startReplace\(|follow:\s*true|viewAfter(?:Start)?:\s*true/.test(file.text))
      .map((file) => file.path)
    expect(following).toEqual([])
  })

  it("starts Sectioning at Sectioning whenever the book has pages, as develop does (not only assembled ones)", () => {
    const wrong = files
      .filter((file) => /resolveSectioningStartStage\(\s*\w+\s*,\s*(?!hasExtractedPages\b)\w+/.test(file.text))
      .map((file) => file.path)
    expect(wrong).toEqual([])
  })

  it("mounts the consent gate around every pipeline screen", () => {
    const route = files.find((file) => file.path === "routes/_app.pipeline.$label.tsx")
    expect(route?.text).toMatch(/<ProtectedRunConsentProvider[\s\S]*<Outlet \/>[\s\S]*<\/ProtectedRunConsentProvider>/)
  })
})
