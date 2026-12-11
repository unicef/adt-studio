import "./frame"
import { msg } from "@lingui/core/macro"
import type { MessageDescriptor } from "@lingui/core"
import {
  Bot,
  DoorOpen,
  PackagePlus,
  MousePointerClick,
  PanelTop,
  Undo2,
  PanelBottom,
  Rows3,
  Lightbulb,
  Archive,
  type LucideIcon,
  HelpCircle,
  Focus,
  PanelsTopLeft,
  SlidersHorizontal,
  Bug,
  Scissors,
} from "lucide-react"
import { useMemo } from "react"
import { createPersistentStore } from "@/hooks/create-persistent-store"

export interface VariantOption {
  value: string
  label: MessageDescriptor
  hint: MessageDescriptor
}

export interface VariantState {
  entry: "current" | "gated"
  docklayout: "groups" | "flat" | "path"
  dockpin: "off" | "on"
  sbsim: "real" | "building" | "failed" | "outdated" | "setupfail"
  setupsplit: "single" | "before" | "attached"
  dockfocus: "tiles" | "islands" | "base" | "tray"
  return: "current" | "toast"
  ai: "mock" | "hidden" | "wired"
  features: "current" | "add" | "suggested"
  resultsview: "current" | "a" | "b" | "page"
  quizlook: "current" | "a" | "b" | "c"
  runfocus: "off" | "a" | "b" | "c"
  sectionpage: "today" | "a" | "b" | "c"
  failsim: "real" | "failed" | "busy" | "partial" | "stopped" | "nothing" | "noai" | "prereq"
  listview: "rows" | "cards" | "pages"
  hints: "note" | "help" | "none"
  pruned: "inline" | "tray"
  nrmotion: "calm" | "none" | "today"
  pagemotion: "today" | "a" | "b"
  nrart: "card" | "hands" | "showcase" | "today"
  exbstate: "real" | "loading" | "before-ai" | "open" | "warning" | "ai-intro" | "ai-running" | "ai-background" | "ai-panel-done" | "ai-done" | "ai-other-language" | "checking" | "finished" | "fine"
}

export type VariantKey = keyof VariantState

export interface VariantGroup {
  key: VariantKey
  icon: LucideIcon
  label: MessageDescriptor
  options: readonly VariantOption[]
}

export const VARIANT_GROUPS = [
  {
    key: "entry",
    icon: DoorOpen,
    label: msg`Entry`,
    options: [
      { value: "current", label: msg`Current`, hint: msg`Every book opens on the storyboard, even before it has sections.` },
      { value: "gated", label: msg`Gated`, hint: msg`Opens extract, then sectioning, and only then the storyboard. Continue goes where its label says.` },
    ],
  },
  {
    key: "docklayout",
    icon: PanelBottom,
    label: msg`Dock layout`,
    options: [
      { value: "flat", label: msg`Every step`, hint: msg`No groups: every step is its own icon in order, steps not in the book are dashed. Hover explains a step; one click opens it.` },
      { value: "path", label: msg`Add button`, hint: msg`Just the Storyboard, the step you're on and an Add button whose menu explains every feature and the order to do them in.` },
    ],
  },
  {
    key: "dockpin",
    icon: MousePointerClick,
    label: msg`Keep menu open`,
    options: [
      { value: "off", label: msg`Off`, hint: msg`Menus open on hover or click, as in the app.` },
      { value: "on", label: msg`On`, hint: msg`Lab only: the hover sheet or Add menu stays open so you can compare options without hovering again.` },
    ],
  },
  {
    key: "setupsplit",
    icon: MousePointerClick,
    label: msg`Setup steps`,
    options: [
      { value: "single", label: msg`One tile`, hint: msg`Today: Extract and Sectioning share one Setup tile that opens a panel.` },
      { value: "before", label: msg`Two tiles`, hint: msg`Two tiles like the features, left of the Storyboard button.` },
      { value: "attached", label: msg`Attached`, hint: msg`Two icon segments joined to the Storyboard button, like a split button.` },
    ],
  },
  {
    key: "dockfocus",
    icon: MousePointerClick,
    label: msg`Storyboard focus`,
    options: [
      { value: "tiles", label: msg`Two tiles`, hint: msg`Extract and Sectioning as tiles, then Storyboard, then every extra.` },
      { value: "tray", label: msg`Tray`, hint: msg`Only the book path stays in the dock; the extras open from one Extras button.` },
    ],
  },
  {
    key: "sbsim",
    icon: MousePointerClick,
    label: msg`Simulate storyboard`,
    options: [
      { value: "real", label: msg`Real`, hint: msg`The book's real state.` },
      { value: "building", label: msg`Building`, hint: msg`Lab books pretend the storyboard is being built.` },
      { value: "failed", label: msg`Failed`, hint: msg`Lab books pretend building the storyboard failed.` },
      { value: "outdated", label: msg`Out of date`, hint: msg`Lab books pretend setup changed after the storyboard was built.` },
      { value: "setupfail", label: msg`Setup problem`, hint: msg`Lab books pretend Extract or Sectioning needs attention.` },
    ],
  },
  {
    key: "return",
    icon: Undo2,
    label: msg`Return`,
    options: [
      { value: "current", label: msg`Current`, hint: msg`Back goes to the storyboard's last page; nothing happens when a run ends.` },
      { value: "toast", label: msg`Keep page + toast`, hint: msg`Back lands on the page you were on; a finished run pops a toast with a way back.` },
    ],
  },
  {
    key: "ai",
    icon: Bot,
    label: msg`AI panel`,
    options: [
      { value: "mock", label: msg`Current`, hint: msg`Visible everywhere, but nothing in it does anything.` },
      { value: "hidden", label: msg`Hidden`, hint: msg`Removed until it works.` },
      { value: "wired", label: msg`Wired`, hint: msg`Suggestions fit the stage and a request edits the selected section.` },
    ],
  },
  {
    key: "features",
    icon: PackagePlus,
    label: msg`Outputs`,
    options: [
      { value: "current", label: msg`Current`, hint: msg`Every optional output sits in the dock from the start, whether the book uses it or not.` },
      { value: "add", label: msg`Add when needed`, hint: msg`The dock holds the foundation steps and only the outputs you add; the rest wait in an Add popover.` },
      { value: "suggested", label: msg`Add + suggestions`, hint: msg`Like Add when needed, plus a "What do your readers need?" card when setup finishes, and suggested outputs first in the popover.` },
    ],
  },
  {
    key: "resultsview",
    icon: PanelsTopLeft,
    label: msg`Results · View`,
    options: [
      { value: "current", label: msg`Today`, hint: msg`Each stage has its own results layout; a page opens as a different screen.` },
      { value: "a", label: msg`Review desk`, hint: msg`A list on the left, the selected item and its page on the right. Opening a page widens the right side. Edits save on their own.` },
      { value: "b", label: msg`Open cards`, hint: msg`Every item is a card you edit in place. A page opens as its own screen. Edits save on their own.` },
      { value: "page", label: msg`Page by page ★`, hint: msg`Image descriptions, Easy Read, Languages, Read aloud and Sign language: every item grouped by page, with a page list that follows the scroll. Other steps use the Review desk.` },
    ],
  },
  {
    key: "quizlook",
    icon: HelpCircle,
    label: msg`Quizzes · Look`,
    options: [
      { value: "current", label: msg`Today`, hint: msg`The quiz drawn as a card with one answer already chosen.` },
      { value: "a", label: msg`Reader pages ★`, hint: msg`The last built page, then the quiz page readers turn to; the board is the book in reading order with its quizzes.` },
      { value: "b", label: msg`Flip-through`, hint: msg`A filmstrip of the whole book and a big reader page you can page through.` },
      { value: "c", label: msg`Devices`, hint: msg`The quiz page on a tablet and on a phone.` },
    ],
  },
  {
    key: "runfocus",
    icon: Focus,
    label: msg`Running · Focus`,
    options: [
      { value: "off", label: msg`Off`, hint: msg`The example stays in the big cards while the run goes on.` },
      { value: "a", label: msg`Latest arrival ★`, hint: msg`The big cards follow the latest finished item, at most every 2.5 seconds, with a Pause button.` },
      { value: "b", label: msg`Arrivals board`, hint: msg`Each finished item lights up in its own tile with a New chip.` },
      { value: "c", label: msg`Lens`, hint: msg`A magnifier sits over the latest finished tile.` },
    ],
  },
  {
    key: "sectionpage",
    icon: Scissors,
    label: msg`Sectioning · Page view`,
    options: [
      { value: "today", label: msg`Today`, hint: msg`The page and its role tree; kind and leave out in small menus, split and join behind a confirmation.` },
      { value: "a", label: msg`Parts list ★`, hint: msg`The page on the left, its parts as cards on the right: kind, in or out, what is inside. Split and join between the rows, with Undo.` },
      { value: "b", label: msg`On the page`, hint: msg`The parts drawn on the page where their place is known, each with a label for kind, in or out, split and join.` },
      { value: "c", label: msg`Book preview`, hint: msg`The book pages this page becomes, between the page before and after; pick what the reader gets. Parts behind Edit parts.` },
    ],
  },
  {
    key: "failsim",
    icon: Bug,
    label: msg`Simulate run outcome`,
    options: [
      { value: "real", label: msg`Real`, hint: msg`The stage's real state.` },
      { value: "failed", label: msg`Failed`, hint: msg`The open stage pretends its run failed with an unknown error.` },
      { value: "busy", label: msg`AI busy`, hint: msg`The open stage pretends the AI service answered "too many requests" (429).` },
      { value: "partial", label: msg`Some failed`, hint: msg`The open stage pretends three real pages of the book failed and the rest is fine.` },
      { value: "stopped", label: msg`Stopped`, hint: msg`The open stage pretends its run was cancelled before it finished.` },
      { value: "nothing", label: msg`Found nothing`, hint: msg`The open stage pretends it finished and its output is empty.` },
      { value: "noai", label: msg`No AI access`, hint: msg`The open stage pretends it never ran and the book has no AI service set up.` },
      { value: "prereq", label: msg`Needs a stage first`, hint: msg`The open stage pretends it never ran and the stage it needs has not run either.` },
    ],
  },
  {
    key: "listview",
    icon: Rows3,
    label: msg`Book-wide lists`,
    options: [
      { value: "rows", label: msg`Rows`, hint: msg`One line per term, question or entry; open a row to edit it. (Glossary, Quizzes, TOC)` },
      { value: "cards", label: msg`Open cards`, hint: msg`Every item fully open and editable at once. TOC shows rows. (Glossary, Quizzes, TOC)` },
      { value: "pages", label: msg`By page`, hint: msg`A page grid with item counts; the list only shows inside a page. (Glossary, Quizzes, TOC)` },
    ],
  },
  {
    key: "hints",
    icon: Lightbulb,
    label: msg`How it works`,
    options: [
      { value: "note", label: msg`Note`, hint: msg`A "How it works" note in the notes strip; once dismissed it stays away. (All stages)` },
      { value: "help", label: msg`Help button`, hint: msg`A small ? next to the title opens the explanation. (All stages)` },
      { value: "none", label: msg`Nothing`, hint: msg`No explanation. (All stages)` },
    ],
  },
  {
    key: "pruned",
    icon: Archive,
    label: msg`Pruned items`,
    options: [
      { value: "inline", label: msg`In place`, hint: msg`Pruned items stay where they are, muted, behind an Active / Pruned / All filter. (Glossary)` },
      { value: "tray", label: msg`Tray`, hint: msg`Pruned items collapse into one "Pruned" group at the end of the list; open it to restore. (Glossary)` },
    ],
  },
  {
    key: "nrart",
    icon: PanelsTopLeft,
    label: msg`Not run · Art`,
    options: [
      { value: "card", label: msg`Picture card ★`, hint: msg`The build spec (10 Dec): one picture of what the step makes, with a headline and one line under it.` },
      { value: "hands", label: msg`Hands-on`, hint: msg`One real page you can play with: each step has one gesture on the same round dot (pull apart, squeeze, tap a word, trace). Let go and it springs back.` },
      { value: "showcase", label: msg`Showcase`, hint: msg`One real page: marked up for Extract, Sectioning and Accessibility check; as the reader sees it, with the feature on, for the rest. A slim strip of pages fills in as the run goes.` },
      { value: "today", label: msg`Earlier`, hint: msg`The page before and an example after, with the rest of the book as a grid.` },
    ],
  },
  {
    key: "nrmotion",
    icon: PanelTop,
    label: msg`Not run · Motion between stages`,
    options: [
      { value: "calm", label: msg`Calm ★`, hint: msg`The frame stays still; the panel crossfades in 150 ms and tiles rise in quickly, a few at a time.` },
      { value: "none", label: msg`No animation`, hint: msg`Everything appears at once.` },
      { value: "today", label: msg`Earlier`, hint: msg`The whole screen fades in and every tile zooms in one after another.` },
    ],
  },
  {
    key: "pagemotion",
    icon: PanelTop,
    label: msg`All pages ↔ page view motion`,
    options: [
      { value: "today", label: msg`Today`, hint: msg`A short cross-fade of the content; the page list appears at once.` },
      { value: "a", label: msg`A · Slide`, hint: msg`The page list slides in and the card edge moves while the content cross-fades (280 ms).` },
      { value: "b", label: msg`B · Page grows`, hint: msg`The page you click grows into place and the rest fades around it (360 ms open, 300 ms back).` },
    ],
  },





  {
    key: "exbstate",
    icon: SlidersHorizontal,
    label: msg`Extract · Banner state (simulated)`,
    options: [
      { value: "real", label: msg`Real data`, hint: msg`What the book really says right now.` },
      { value: "loading", label: msg`Loading`, hint: msg`Still reading which pictures were left out.` },
      { value: "before-ai", label: msg`Before AI`, hint: msg`Nothing checked yet and no AI second look.` },
      { value: "open", label: msg`Pictures open`, hint: msg`The banner unfolded, before any AI second look.` },
      { value: "warning", label: msg`Warning before Sectioning`, hint: msg`Nothing checked yet; pressing Go to Sectioning asks to check the left-out pictures first.` },
      { value: "ai-intro", label: msg`AI · intro`, hint: msg`The AI second look panel explains what it will do, before starting.` },
      { value: "ai-running", label: msg`AI · running`, hint: msg`The AI second look panel is half done, showing the page it is looking at.` },
      { value: "ai-background", label: msg`AI · background`, hint: msg`The AI second look runs in the background: a pill at the top right, the banner says how far it is.` },
      { value: "ai-panel-done", label: msg`AI · done panel`, hint: msg`The AI second look panel when it finishes: totals and the pictures to check first.` },
      { value: "ai-done", label: msg`AI done`, hint: msg`The AI answered every flagged picture (simulated answers).` },
      { value: "ai-other-language", label: msg`AI · other language`, hint: msg`The AI answered in another language than Studio is in now: the banner and each answer say so and offer to ask again.` },
      { value: "checking", label: msg`Checking`, hint: msg`The user checked a few pages and stopped.` },
      { value: "finished", label: msg`Finished`, hint: msg`Every flagged picture was decided.` },
      { value: "fine", label: msg`All fine`, hint: msg`Nothing left out looks needed.` },
    ],
  },
] satisfies VariantGroup[]

export type VariantTier = "layout" | "flow" | "step"

export const TIERS: { key: VariantTier; label: MessageDescriptor; hint: MessageDescriptor }[] = [
  { key: "layout", label: msg`Layout`, hint: msg`The workspace shell and the storyboard: dock, panels, chrome. Visible on every screen.` },
  { key: "flow", label: msg`Flow`, hint: msg`How you move between steps: where a book opens, setup progress, what happens when a step finishes.` },
  { key: "step", label: msg`Step`, hint: msg`Inside one step's screen: before it runs, while it runs, while it loads.` },
]

export const GROUP_META: Record<VariantKey, { tier: VariantTier }> = {
  features: { tier: "layout" },
  ai: { tier: "layout" },
  entry: { tier: "flow" },
  return: { tier: "flow" },
  docklayout: { tier: "layout" },
  sbsim: { tier: "layout" },
  setupsplit: { tier: "layout" },
  dockfocus: { tier: "layout" },
  dockpin: { tier: "layout" },
  resultsview: { tier: "step" },
  quizlook: { tier: "step" },
  runfocus: { tier: "step" },
  sectionpage: { tier: "step" },
  failsim: { tier: "step" },
  listview: { tier: "step" },
  hints: { tier: "step" },
  pruned: { tier: "step" },
  nrmotion: { tier: "step" },
  pagemotion: { tier: "step" },
  nrart: { tier: "step" },
  exbstate: { tier: "step" },
}


export type LabStep = "extract" | "sectioning" | "storyboard" | "output" | "validation" | "preview"

export const STEP_GROUPS: Record<LabStep, VariantKey[]> = {
  extract: ["docklayout", "sbsim", "setupsplit", "dockfocus", "dockpin", "exbstate", "failsim", "runfocus", "nrart", "pagemotion"],
  sectioning: ["docklayout", "sbsim", "setupsplit", "dockfocus", "dockpin", "failsim", "runfocus", "sectionpage", "nrart", "pagemotion"],
  storyboard: ["docklayout", "sbsim", "setupsplit", "dockfocus", "dockpin", "features", "ai", "nrmotion", "failsim", "runfocus", "nrart"],
  output: ["docklayout", "sbsim", "setupsplit", "dockfocus", "dockpin", "return", "features", "resultsview", "failsim", "listview", "hints", "pruned", "nrmotion", "runfocus", "quizlook", "nrart"],
  validation: ["docklayout", "sbsim", "setupsplit", "dockfocus", "dockpin", "return", "resultsview", "failsim", "hints", "nrmotion", "runfocus", "nrart"],
  preview: [],
}

/** Switches the results view (`resultsview` a/b) replaces: hidden and ignored unless it is "current". */
export const RESULTS_REPLACED: readonly VariantKey[] = ["listview", "pruned", "hints"]

export function stepOf(pathname: string): { step: LabStep; slug: string } | null {
  const match = pathname.match(/^\/pipeline\/[^/]+(?:\/([^/]+))?/)
  if (!match) return null
  const segment = match[1]
  if (!segment || segment === "pages") return { step: "storyboard", slug: "storyboard" }
  if (segment === "preview" || segment === "export") return { step: "preview", slug: segment }
  if (segment === "info" || segment === "settings") return null
  if (segment === "extract" || segment === "sectioning" || segment === "validation") return { step: segment, slug: segment }
  return { step: "output", slug: segment }
}

export const DEFAULT_VARIANTS: VariantState = {
  entry: "current",
  docklayout: "flat",
  sbsim: "real",
  setupsplit: "before",
  dockfocus: "tiles",
  dockpin: "off",
  return: "current",
  ai: "mock",
  features: "current",
  resultsview: "page",
  quizlook: "current",
  runfocus: "off",
  sectionpage: "a",
  failsim: "real",
  listview: "rows",
  hints: "note",
  pruned: "tray",
  nrmotion: "calm",
  pagemotion: "today",
  nrart: "card",
  exbstate: "real",
}

function isVariantRecord(value: unknown): value is Partial<Record<string, string>> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

const store = createPersistentStore<Partial<Record<string, string>>>(
  "adt.lab.variants",
  {},
  isVariantRecord,
)

function resolve(raw: Partial<Record<string, string>>): VariantState {
  const next: VariantState = { ...DEFAULT_VARIANTS }
  for (const group of VARIANT_GROUPS) {
    const value = raw[group.key]
    if (value && group.options.some((option) => option.value === value)) {
      Object.assign(next, { [group.key]: value })
    }
  }
  return next
}

export function getVariant<K extends VariantKey>(key: K): VariantState[K] {
  return resolve(store.get())[key]
}

export function useVariants(): VariantState {
  const [raw] = store.use()
  return useMemo(() => resolve(raw), [raw])
}

export function useVariant<K extends VariantKey>(key: K): VariantState[K] {
  return useVariants()[key]
}

export function setVariant<K extends VariantKey>(key: K, value: VariantState[K]) {
  setVariantValue(key, value)
}

export function setVariantValue(key: VariantKey, value: string) {
  store.set((previous) => ({ ...previous, [key]: value }))
}

export function resetVariants() {
  store.set({})
}

export const LAB_ENABLED = import.meta.env.DEV
