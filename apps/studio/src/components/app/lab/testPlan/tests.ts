import { msg } from "@lingui/core/macro"
import type { MessageDescriptor } from "@lingui/core"
import type { FaultScenario, JourneyScenario, RunScenario, SlowLoadScenario } from "../simulate"
import type { VariantKey } from "../variants"

export type LabSim = Omit<RunScenario, "startedAt"> | SlowLoadScenario | Omit<JourneyScenario, "startedAt"> | Omit<FaultScenario, "startedAt">

export interface LabState {
  id: string
  label: MessageDescriptor
  hint?: MessageDescriptor
  path?: string
  atMs?: number
  pauseAtMs?: number
  play?: boolean
  sim?: LabSim | null
  runsAgo?: Record<string, number>
  outputs?: string[]
  needsDismissed?: boolean
  reload?: boolean
}

export interface LabTest {
  id: string
  group: VariantKey
  title: MessageDescriptor
  changes: MessageDescriptor
  variants: Partial<Record<VariantKey, string>>
  sim?: LabSim
  states?: LabState[]
  section?: "flow" | "solo"
  freshOutputs?: boolean
  noPick?: boolean
  path: string
  reload?: boolean
  inheritPicks?: VariantKey[]
  steps: MessageDescriptor[]
  lookFor: MessageDescriptor[]
  compare: MessageDescriptor
}

export const TEST_BOOKS = {
  fresh: "lab-raven",
  done: "lab-triste",
} as const

const FRESH = TEST_BOOKS.fresh
const DONE = TEST_BOOKS.done

export const RECOMMENDED: Partial<Record<VariantKey, string>> = {
  entry: "gated",
  features: "suggested",
  return: "toast",
  ai: "wired",
}

export const JOURNEY = {
  kind: "journey" as const,
  book: DONE,
  total: 21,
  holdFresh: true,
  phases: [
    { stage: "extract", step: "extract", durationMs: 26000 },
    { stage: "sectioning", step: "page-sectioning", durationMs: 20000 },
    { stage: "storyboard", step: "web-rendering", durationMs: 26000 },
  ],
}

export const FRESH_AFTER_SETUP = {
  kind: "journey" as const,
  book: DONE,
  total: 21,
  holdFresh: true,
  phases: [
    { stage: "extract", step: "extract", durationMs: 1 },
    { stage: "sectioning", step: "page-sectioning", durationMs: 1 },
    { stage: "storyboard", step: "web-rendering", durationMs: 1 },
  ],
}

export const LAB_TESTS: LabTest[] = [
  {
    id: "flow-journey",
    section: "flow",
    noPick: true,
    group: "entry",
    title: msg`Flow v2 · The whole setup, as a new book`,
    changes: msg`Picks up where auto mode's "Open the book" hands over: extraction is already running. It streams, moves on to Sectioning, then the storyboard builds page by page and becomes home. Simulated (~75 seconds), on a fresh-looking copy of "[Lab] Triste fim…".`,
    variants: RECOMMENDED,
    sim: JOURNEY,
    freshOutputs: true,
    path: `/pipeline/${DONE}`,
    steps: [
      msg`You land on Extract (not an empty storyboard). The "Setting up" bar shows Extraction running.`,
      msg`Pages stream in: real cards appear in order, placeholders after them. No blank screens, no lone spinners.`,
      msg`When extraction finishes, a toast moves you to Sectioning, which is already running (run-through).`,
      msg`When sectioning finishes, you land on the storyboard: pages build one by one — each shows your real PDF page with a scan until it is ready.`,
      msg`Once the storyboard is done, the "Setting up" bar folds away and a card asks who will read the book: from now on you work from the storyboard.`,
      msg`The dock holds only Extract and Sectioning, plus a highlighted "Outputs" button — optional outputs are not in the way.`,
    ],
    lookFor: [
      msg`Is it always obvious what is happening and what comes next?`,
      msg`Anything that still feels like waiting on an empty screen?`,
      msg`Does it line up with how auto mode hands over ("the first pages are on their way")?`,
    ],
    compare: msg`Press "Set up and open" on "Flow v2 · The same moment today" right after this one.`,
  },
  {
    id: "flow-today",
    section: "flow",
    noPick: true,
    group: "entry",
    title: msg`Flow v2 · The same moment today`,
    changes: msg`The same simulated setup with every variant on Current, for comparison.`,
    variants: {},
    sim: JOURNEY,
    freshOutputs: true,
    path: `/pipeline/${DONE}`,
    steps: [
      msg`Watch the same ~75 seconds: you start on the storyboard, extraction shows as a centered card, nothing moves you along.`,
    ],
    lookFor: [
      msg`Which moments felt worst today? Note them — they are the ones to get right.`,
    ],
    compare: msg`Compare with the previous test.`,
  },
  {
    id: "flow-outputs",
    section: "flow",
    group: "features",
    title: msg`Flow v2 · Adding optional outputs`,
    changes: msg`After setup the dock holds only the foundation steps. A card asks who will read the book and adds what they need; everything else waits in the Outputs popover. Runs are simulated — no credits.`,
    variants: { ...RECOMMENDED },
    sim: FRESH_AFTER_SETUP,
    freshOutputs: true,
    path: `/pipeline/${DONE}/pages/pg008009`,
    steps: [
      msg`On the storyboard, a card asks "Your pages are ready. Who will read this book?" Pick "Readers who can't see the pictures" and "Readers who listen", then Add 2.`,
      msg`The dock now holds Image descriptions, Read aloud and Languages (Read aloud uses it, the toast says why) — outlined in their colors, not run yet.`,
      msg`Open "Outputs": the suggested group comes first with the same reader-facing names; the × chips remove what you added, and "Help me choose for my readers" brings the card back after Not now.`,
      msg`Open Image descriptions from the dock: its real "never run" setup page shows. Press "Describe the images" — a simulated ~12 s run (no credits) streams, then the descriptions appear and a toast offers a way back to the storyboard.`,
      msg`Switch Outputs to "Add when needed" in the toolbar: no card, plain names — compare.`,
    ],
    lookFor: [
      msg`Is asking "Who will read this book?" the right moment, or should auto mode ask it up front?`,
      msg`Do the reader-facing names (Image descriptions, Read aloud, Languages, Accessibility check) work for you everywhere?`,
    ],
    compare: msg`Switch Outputs to Current: every output sits in the dock from the start.`,
  },

  {
    id: "entry-gated",
    section: "solo",
    group: "entry",
    title: msg`Entry: books open on the step that is actually next`,
    changes: msg`Before extract and sectioning are done, opening a book lands on that foundation stage instead of an empty storyboard.`,
    variants: { entry: "gated" },
    path: `/pipeline/${FRESH}`,
    steps: [
      msg`State "Opening a book mid-setup": "[Lab] Hyena and Raven" (extract done, no sections) lands on Sectioning, not on "The storyboard is still empty".`,
      msg`Look at the stage header: the back pill leaves the pipeline, because there is no storyboard yet.`,
      msg`State "Opening a processed book": "[Lab] Triste fim…" still opens on the storyboard.`,
    ],
    lookFor: [
      msg`Does landing on Sectioning feel like the obvious next step, or like being redirected?`,
      msg`Any dead end: a back button that sends you somewhere useless?`,
    ],
    compare: msg`Switch Entry to Current in the toolbar and open "[Lab] Hyena and Raven" again — you get the empty storyboard.`,
  },





  {
    id: "return-toast",
    group: "return",
    title: msg`Return · toast`,
    changes: msg`Back keeps the page you were on, and a finished run pops a toast at the bottom right with a way back. The run is simulated and finishes after ~12 seconds.`,
    variants: { return: "toast" },
    sim: { kind: "run", book: DONE, stage: "captions", step: "image-captioning", durationMs: 12000, total: 21 },
    path: `/pipeline/${DONE}/captions?page=pg008009`,
    steps: [
      msg`Wait for the toast "Image Captions finished" and use its "View on storyboard" action.`,
    ],
    lookFor: [
      msg`Would you notice the toast while working in another part of the screen? Does it stay too long?`,
    ],
    compare: msg`Press Set up again with Return on Current: nothing appears when the run ends and back always goes to the last storyboard page.`,
  },
  {
    id: "ai",
    group: "ai",
    title: msg`AI panel: hidden vs wired`,
    changes: msg`Wired: on the storyboard the panel really submits an edit for a section; on stage screens it is gone. AI calls are simulated in the lab — no credits are spent.`,
    variants: { ai: "wired" },
    path: `/pipeline/${DONE}/pages/pg008009`,
    steps: [
      msg`The panel header shows "page 8 · section 1"; on a page with several sections, use the section chips.`,
      msg`Click a suggestion — it fills the composer. Press Enter: "Editing section 1…" shows for a few seconds (simulated).`,
      msg`If no AI provider is set up, the composer says so instead.`,
      msg`Open Captions from the dock: no AI panel, and the content uses the full width.`,
      msg`Switch AI panel to Hidden: gone on the storyboard too.`,
    ],
    lookFor: [
      msg`Is removing the panel from stage screens right, or do you want stage-specific AI there later?`,
    ],
    compare: msg`Switch AI panel to Current: buttons that do nothing and sectioning prompts on every stage.`,
  },


  {
    id: "features-add",
    group: "features",
    title: msg`Outputs: only what you add`,
    changes: msg`After setup the dock holds Extract and Sectioning plus an Outputs button. Optional outputs (captions, quizzes, translation, speech…) appear in the dock only once you add them. Simulated on a fresh-looking copy of "[Lab] Triste fim…".`,
    variants: { features: "add" },
    sim: FRESH_AFTER_SETUP,
    freshOutputs: true,
    path: `/pipeline/${DONE}/pages/pg008009`,
    steps: [
      msg`"Nothing added": the dock shows Extract, Sectioning and a highlighted Outputs button.`,
      msg`Open Outputs: every optional output is listed with a one-line description.`,
      msg`"Three added, not run yet": the dock shows the three outputs outlined in their colors.`,
      msg`Open one of them: its never-run setup page shows; nothing has run.`,
    ],
    lookFor: [
      msg`Is it obvious where the optional outputs went?`,
      msg`Do added-but-not-run outputs look different enough from finished ones?`,
    ],
    compare: msg`Switch Outputs to Current on the same state: every output sits in the dock from the start.`,
  },
  {
    id: "features-suggested",
    group: "features",
    title: msg`Outputs: suggested by who will read the book`,
    changes: msg`Like "Add when needed", plus a card after setup asking who will read the book; picking readers adds the matching outputs. Output names are reader-facing everywhere (Image descriptions, Read aloud, Languages, Accessibility check).`,
    variants: { features: "suggested" },
    sim: FRESH_AFTER_SETUP,
    freshOutputs: true,
    path: `/pipeline/${DONE}/pages/pg008009`,
    steps: [
      msg`"Reader card": the card asks "Who will read this book?" above the dock with six reader needs.`,
      msg`"Outputs added": the dock shows Image descriptions, Languages and Read aloud, not run yet.`,
      msg`"Image descriptions · never run", "running" and "just finished": the same output through its life, with the reader-facing names.`,
      msg`Pick some needs on the card and press Add: the toast names what was added and why Languages came along.`,
    ],
    lookFor: [
      msg`Is "Who will read this book?" the right question at this moment?`,
      msg`Do the reader-facing names work everywhere you look?`,
    ],
    compare: msg`Switch Outputs to "Add when needed" on the same state: no card, technical names.`,
  },

]
