import { existsSync, readdirSync, readFileSync, statSync } from "node:fs"
import { dirname, join, relative } from "node:path"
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
  useSourceGeneration: "the same stage-only re-run behind the line under the page (`StepLine`); develop's useStageRunConfirmation asks first",
  OutputReview: "one output's Keep / Regenerate: a run scoped to that output and its linked sources (captions, translations, audio…), never Sectioning or Contents",
  useReviewActions: "Keep / Update / Replace for a stage's listed outputs, scoped to those outputs; replacing edits asks first",
}
const CLASSIC_STARTERS = ["useRunEasyRead", "useExtractRerun","LandingPageShell", "SourceGenerationNotice", "useSourceGeneration", "SectioningView", "OutputReview", "ReviewActions", "useReviewActions"]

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

/** The module a specifier points at inside src, or null (a package, an asset). */
function resolveModule(from: string, specifier: string): string | null {
  const base = specifier.startsWith("@/") ? join(SRC, specifier.slice(2)) : specifier.startsWith(".") ? join(SRC, dirname(from), specifier) : null
  if (!base) return null
  const hit = ["", ".ts", ".tsx", "/index.ts", "/index.tsx"].map((end) => base + end).find((path) => existsSync(path) && statSync(path).isFile())
  return hit && /\.tsx?$/.test(hit) ? relative(SRC, hit) : null
}

/** Develop's modules the new screens load, however deep: a run or a link inside one of them happens on the new screen. */
function sharedModules() {
  const seeds = files.filter((file) => file.path.startsWith("components/app/") || file.path.startsWith("routes/_app"))
  const seen = new Map(seeds.map((file) => [file.path, file.text]))
  const queue = [...seen.keys()]
  for (let path = queue.shift(); path; path = queue.shift()) {
    for (const [, specifier] of (seen.get(path) ?? "").matchAll(/(?:from\s*|import\s*\(\s*|import\s+)["']([^"']+)["']/g)) {
      const next = resolveModule(path, specifier)
      if (!next || seen.has(next)) continue
      seen.set(next, readFileSync(join(SRC, next), "utf8"))
      queue.push(next)
    }
  }
  const own = new Set(files.map((file) => file.path))
  return [...seen].filter(([path]) => !own.has(path)).map(([path, text]) => ({ path, text }))
}

const shared = sharedModules()

/** Shared modules that name a classic /books/… route, and why the new screens never follow it. */
const CLASSIC_ROUTE_REASONS: Record<string, string> = {
  "hooks/use-book-run.ts": "follows only when a caller asks (viewAfter / viewAfterStart), which the tests below forbid",
  "hooks/use-stage-settings-bar.tsx": "uses useSettingsReturn when the new settings provide it, and saves in place inside the dialog",
  "lib/history-recovery-route.ts": "picks the new route while the path is under /pipeline/",
  "components/pipeline/stages/quizzes/AddQuizDialog.tsx": "navigates only without onCreated; checked below",
  "components/pipeline/stages/languages/components/SpeechPromptsEditor.tsx": "registers no save-and-run bar inside the settings dialog",
  "components/pipeline/stages/languages/components/CoreTtsProfilesEditor.tsx": "registers no save-and-run bar inside the settings dialog",
  "components/pipeline/stages/languages/components/VoiceMappingsEditor.tsx": "registers no save-and-run bar inside the settings dialog",
  "components/pipeline/stages/storyboard/FontSettings.tsx": "opens the new Storyboard from the settings dialog, the classic one only outside it",
  "components/pipeline/stages/storyboard/components/style-editor/sections/FontFamilyControl.tsx": "the new canvas uses only its FontPreviewAssets; checked below",
  "components/pipeline/stages/publish/dashboard/helpers.ts": "Sharing uses only its initials; its comments open the new screens themselves; checked below",
  "components/pipeline/stages/publish/feedback-destination.ts": "comes with the helpers above; checked below",
}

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
    const hooks = files.flatMap((file) => [...file.text.matchAll(/useSourceGeneration\(([^)]*)\)/g)].map(([, args]) => args))
    expect(hooks.length).toBeGreaterThan(0)
    expect(hooks.filter((args) => !/, false$/.test(args))).toEqual([])
  })

  it("loads no shared component that always follows its run to the classic route", () => {
    expect(shared.some((file) => file.path === "components/pipeline/components/SourceGenerationNotice.tsx")).toBe(true)
    expect(shared.filter((file) => /viewAfter(?:Start)?:\s*true/.test(file.text)).map((file) => file.path)).toEqual([])
  })

  it("mounts every shared component that can follow its run with follow={false}", () => {
    const names = shared
      .filter((file) => /viewAfter(?:Start)?:\s*follow\b|useSourceGeneration\([^)]*\bfollow\)/.test(file.text))
      .flatMap((file) => [...file.text.matchAll(/export function ([A-Z]\w*)\([^)]*\bfollow = true/g)].map(([, name]) => name))
    expect(names).toContain("SourceGenerationNotice")
    const following = files.flatMap((file) =>
      names.flatMap((name) =>
        [...file.text.matchAll(new RegExp(`<${name}\\b[^>]*>`, "g"))].filter(([tag]) => !/follow=\{false\}/.test(tag)).map(() => `${file.path}: ${name}`),
      ),
    )
    expect(following).toEqual([])
  })

  it("loads no shared component with an unexplained link to a classic /books/… screen", () => {
    const linking = shared.filter((file) => /\bto[:=]\s*\{?["'`]\/books\//.test(file.text)).map((file) => file.path)
    expect(linking.filter((path) => !(path in CLASSIC_ROUTE_REASONS))).toEqual([])
    // The reasons that rest on how the new screens use the component.
    const dialogs = files.flatMap((file) => [...file.text.matchAll(/<AddQuizDialog\b[\s\S]*?\/>/g)].map(([tag]) => tag))
    expect(dialogs.length).toBeGreaterThan(0)
    expect(dialogs.filter((tag) => !/onCreated=/.test(tag))).toEqual([])
    expect(files.filter((file) => /<FontFamilyControl\b/.test(file.text)).map((file) => file.path)).toEqual([])
    expect(files.filter((file) => /\b(?:OpenPageLink|threadDestination|storyboardDestination|feedbackDestination)\b/.test(file.text)).map((file) => file.path)).toEqual([])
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
