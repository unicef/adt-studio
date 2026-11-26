import "./frame"
import { msg } from "@lingui/core/macro"
import type { MessageDescriptor } from "@lingui/core"
import {
  Bot,
  DoorOpen,
  PackagePlus,
  ScanLine,
  FileDown,
  Hourglass,
  MousePointerClick,
  Loader,
  PanelTop,
  Undo2,
  PanelBottom,
  OctagonAlert,
  LayoutGrid,
  Rows3,
  Columns2,
  Languages,
  Lightbulb,
  Archive,
  ImageMinus,
  ListChecks,
  Signpost,
  BellRing,
  MapPin,
  StepForward,
  Tally3,
  type LucideIcon,
  PanelLeft,
  PanelsTopLeft,
  SlidersHorizontal,
  Sparkles,
  Bug,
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
  landing: "current" | "action-first" | "compact"
  docklayout: "groups" | "flat" | "path"
  dockpin: "off" | "on"
  sbsim: "real" | "building" | "failed" | "outdated" | "setupfail"
  setupsplit: "single" | "before" | "attached"
  dockfocus: "tiles" | "islands" | "base" | "tray"
  runview: "current" | "a" | "b"
  return: "current" | "toast"
  ai: "mock" | "hidden" | "wired"
  export: "current" | "preview-button" | "topbar"
  features: "current" | "add" | "suggested"
  loaders: "current" | "content"
  failview: "current" | "a" | "b"
  resultsview: "current" | "a" | "b"
  railview: "current" | "a" | "b"
  setupux: "current" | "a" | "b"
  failsim: "real" | "failed" | "busy" | "partial" | "stopped" | "nothing" | "noai" | "prereq"
  listview: "rows" | "cards" | "pages"
  hints: "note" | "help" | "none"
  pruned: "inline" | "tray"
  nrwall: "mixed" | "pages"
  nrcanvas: "current" | "a" | "b"
  nrcost: "line" | "button" | "off"
  nrsaved: "both" | "tick" | "off"
  nrmotion: "calm" | "none" | "today"
  runverb: "outcome" | "run"
  sbcards: "auto" | "fixed"
  captile: "context" | "plain"
  capnext: "quiet" | "bold"
  capview: "grid" | "feed" | "split"
  capsave: "bar" | "auto"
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
    key: "landing",
    icon: PanelTop,
    label: msg`Stage landing`,
    options: [
      { value: "current", label: msg`Current`, hint: msg`Sample preview first; the run button and prerequisites sit below the fold.` },
      { value: "action-first", label: msg`Action first`, hint: msg`Run button and what is missing come first, above a smaller preview.` },
      { value: "compact", label: msg`Compact`, hint: msg`One centered column, no preview unless you ask for an example. Locked stages say what they need.` },
    ],
  },
  {
    key: "docklayout",
    icon: PanelBottom,
    label: msg`Dock layout`,
    options: [
      { value: "groups", label: msg`Groups`, hint: msg`Storyboard, then group icons (Accessibility, Enhancements, Languages & voices) that open a menu.` },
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
      { value: "islands", label: msg`Islands`, hint: msg`The book and the extras are two bars; the extras collapse and Storyboard re-centres.` },
      { value: "base", label: msg`Base`, hint: msg`Storyboard is a bigger block with the cover and page count; Extract and Sectioning sit inside it.` },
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
    key: "runview",
    icon: Loader,
    label: msg`Running · View`,
    options: [
      { value: "current", label: msg`Today`, hint: msg`A progress card, then placeholder pages, then the results.` },
      { value: "a", label: msg`Spotlight, live ★`, hint: msg`The not-run screen stays: the button becomes the progress meter and the example turns into the real result.` },
      { value: "b", label: msg`Fill-in`, hint: msg`Straight to the results screen: every item waits in its place and fills in.` },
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
    key: "export",
    icon: FileDown,
    label: msg`Export`,
    options: [
      { value: "current", label: msg`Current`, hint: msg`There is no way to export from the new pipeline UI.` },
      { value: "preview-button", label: msg`From Preview`, hint: msg`Preview gets an Export button that opens a dedicated export screen.` },
      { value: "topbar", label: msg`Preview + storyboard`, hint: msg`Same export screen, also reachable from an Export button in the storyboard top bar.` },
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
    key: "loaders",
    icon: ScanLine,
    label: msg`Loading states`,
    options: [
      { value: "current", label: msg`Current`, hint: msg`Spinners: a centered loader while a stage loads, a spinning ghost page while a page is built or sectioned.` },
      { value: "content", label: msg`Show content`, hint: msg`Stage loads show the shape of the stage; a page being built shows your real PDF page with a scan passing over it.` },
    ],
  },
  {
    key: "resultsview",
    icon: PanelsTopLeft,
    label: msg`Results · View`,
    options: [
      { value: "current", label: msg`Today`, hint: msg`Each stage has its own results layout; a page opens as a different screen.` },
      { value: "a", label: msg`Review desk ★`, hint: msg`A list on the left, the selected item and its page on the right. Opening a page widens the right side. Edits save on their own.` },
      { value: "b", label: msg`Open cards`, hint: msg`Every item is a card you edit in place. A page opens as its own screen. Edits save on their own.` },
    ],
  },
  {
    key: "setupux",
    icon: ListChecks,
    label: msg`Extract and Sectioning`,
    options: [
      { value: "current", label: msg`Today`, hint: msg`Banner, left-out card and notes above a page grid.` },
      {
        value: "a",
        label: msg`Four lenses ★`,
        hint: msg`The toolbar names what the stage did (pages, spreads, pictures, text) and marks each fine or to check. One button walks through the checks.`,
      },
      { value: "b", label: msg`Setup guide`, hint: msg`Extract and Sectioning as one checklist of seven steps, one question at a time.` },
    ],
  },
  {
    key: "railview",
    icon: PanelLeft,
    label: msg`Left rail`,
    options: [
      { value: "current", label: msg`Today`, hint: msg`Two lists: Storyboard's pages and the stages' page list.` },
      { value: "a", label: msg`Index rail ★`, hint: msg`One list of rows everywhere. Drag the edge; collapsed it is a strip of thumbnails.` },
      { value: "b", label: msg`Contact sheet`, hint: msg`One sheet of thumbnails everywhere. Text is in the hover card.` },
    ],
  },
  {
    key: "failview",
    icon: OctagonAlert,
    label: msg`Failed or empty · View`,
    options: [
      { value: "current", label: msg`Today`, hint: msg`A notice pushed in above the content; a run that found nothing looks like "never run".` },
      { value: "a", label: msg`Outcome slot ★`, hint: msg`The outcome takes the place of the progress meter. Failed items are marked. Nothing moves.` },
      { value: "b", label: msg`In place`, hint: msg`Each failed item says so and has its own retry. An empty result is drawn on the real input.` },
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
    key: "nrwall",
    icon: PanelTop,
    label: msg`Not run · What the canvas shows`,
    options: [
      { value: "mixed", label: msg`Stage content ★`, hint: msg`Each stage shows its own input: pictures, text blocks, headings, quiz groups; built pages for Read aloud, Sign language and Accessibility check.` },
      { value: "pages", label: msg`Built pages`, hint: msg`Every stage shows the book's built pages, with a badge per page about what the stage will do.` },
    ],
  },
  {
    key: "nrcanvas",
    icon: Sparkles,
    label: msg`Not run · Canvas concept`,
    options: [
      { value: "current", label: msg`Today's walls`, hint: msg`Each stage shows its input: pictures, text, quiz groups, built pages.` },
      { value: "a", label: msg`Spotlight ★`, hint: msg`One real item from the book, before and after, with the rest of the book beside it.` },
      { value: "b", label: msg`Book map`, hint: msg`The whole book fitted to the screen, each item marked; the first one shows the example.` },
    ],
  },
  {
    key: "nrcost",
    icon: PanelTop,
    label: msg`Not run · Cost and time`,
    options: [
      { value: "line", label: msg`Line under the description ★`, hint: msg`One muted line: uses AI or not, roughly how long, and that you can edit everything after.` },
      { value: "button", label: msg`Under the run button`, hint: msg`The same facts as a small line right under the run button.` },
      { value: "off", label: msg`Hidden`, hint: msg`No cost or time line (the earlier screens).` },
    ],
  },
  {
    key: "nrsaved",
    icon: PanelTop,
    label: msg`Not run · Saved feedback`,
    options: [
      { value: "both", label: msg`Highlight + Saved ★`, hint: msg`The words that changed in the summary light up briefly and a Saved tick shows by the title.` },
      { value: "tick", label: msg`Saved tick only`, hint: msg`Just the Saved tick by the title.` },
      { value: "off", label: msg`Nothing`, hint: msg`Settings save silently (the earlier screens).` },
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
    key: "runverb",
    icon: PanelTop,
    label: msg`Not run · Run button wording`,
    options: [
      { value: "outcome", label: msg`Say the outcome ★`, hint: msg`Each button says what you get: Describe pictures, Create quizzes, Translate book…` },
      { value: "run", label: msg`Run + stage`, hint: msg`Every button reads Run and the stage name.` },
    ],
  },
  {
    key: "sbcards",
    icon: PanelTop,
    label: msg`Storyboard · Not run cards`,
    options: [
      { value: "auto", label: msg`Auto height ★`, hint: msg`Cards as tall as their content: a 4:3 picture and up to 6 lines of text.` },
      { value: "fixed", label: msg`Fixed 3:4`, hint: msg`Every card the same page-like 3:4 shape.` },
    ],
  },
  {
    key: "captile",
    icon: PanelTop,
    label: msg`Image descriptions · Picture tiles`,
    options: [
      { value: "context", label: msg`Picture + context ★`, hint: msg`Each picture with two lines of the text around it.` },
      { value: "plain", label: msg`Picture only`, hint: msg`Just the picture and its page number.` },
    ],
  },
  {
    key: "capnext",
    icon: Lightbulb,
    label: msg`Image descriptions · Top card`,
    options: [
      { value: "quiet", label: msg`Quiet when ready`, hint: msg`Today: a bold Next card right after a run, a quiet "is ready" card once only Preview is left.` },
      { value: "bold", label: msg`Always bold`, hint: msg`Always the bold "Next:" card like Extract, with page errors folded into it.` },
    ],
  },
  {
    key: "capview",
    icon: LayoutGrid,
    label: msg`Image descriptions · Editing`,
    options: [
      { value: "grid", label: msg`Grid, then page`, hint: msg`Today: a grid of pages; open one to edit its descriptions.` },
      { value: "feed", label: msg`One scroll`, hint: msg`The old default: every description in one scroll, editable in place, in the new design.` },
      { value: "split", label: msg`Grid + editor`, hint: msg`The page grid; clicking a page opens its descriptions on the right without leaving the grid.` },
    ],
  },
  {
    key: "capsave",
    icon: Undo2,
    label: msg`Image descriptions · Saving`,
    options: [
      { value: "bar", label: msg`Save bar`, hint: msg`Today: edits wait for Save or Discard on a floating bar.` },
      { value: "auto", label: msg`Save instantly`, hint: msg`The old behaviour: every edit and decorative switch saves at once, with a Saved tick and Undo for a few seconds.` },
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
  export: { tier: "layout" },
  entry: { tier: "flow" },
  return: { tier: "flow" },
  landing: { tier: "step" },
  docklayout: { tier: "layout" },
  sbsim: { tier: "layout" },
  setupsplit: { tier: "layout" },
  dockfocus: { tier: "layout" },
  dockpin: { tier: "layout" },
  runview: { tier: "step" },
  loaders: { tier: "step" },
  failview: { tier: "step" },
  resultsview: { tier: "step" },
  railview: { tier: "layout" },
  setupux: { tier: "step" },
  failsim: { tier: "step" },
  listview: { tier: "step" },
  hints: { tier: "step" },
  pruned: { tier: "step" },
  nrwall: { tier: "step" },
  nrcanvas: { tier: "step" },
  nrcost: { tier: "step" },
  nrsaved: { tier: "step" },
  nrmotion: { tier: "step" },
  runverb: { tier: "step" },
  sbcards: { tier: "step" },
  captile: { tier: "step" },
  capnext: { tier: "step" },
  capview: { tier: "step" },
  capsave: { tier: "step" },
  exbstate: { tier: "step" },
}


export type LabStep = "extract" | "sectioning" | "storyboard" | "output" | "validation" | "preview"

export const STEP_GROUPS: Record<LabStep, VariantKey[]> = {
  extract: ["docklayout", "sbsim", "setupsplit", "dockfocus", "dockpin", "exbstate", "setupux", "nrcanvas", "runview", "resultsview", "railview", "failview", "failsim"],
  sectioning: ["docklayout", "sbsim", "setupsplit", "dockfocus", "dockpin", "setupux", "nrcanvas", "runview", "resultsview", "railview", "failview", "failsim"],
  storyboard: ["docklayout", "sbsim", "setupsplit", "dockfocus", "dockpin", "features", "ai", "loaders", "sbcards", "nrcanvas", "nrcost", "nrsaved", "nrmotion", "runverb", "runview", "railview", "failview", "failsim"],
  output: ["docklayout", "sbsim", "setupsplit", "dockfocus", "dockpin", "return", "features", "resultsview", "railview", "failview", "failsim", "listview", "hints", "pruned", "nrwall", "nrcanvas", "captile", "nrcost", "nrsaved", "nrmotion", "runverb", "capnext", "capview", "capsave", "runview"],
  validation: ["docklayout", "sbsim", "setupsplit", "dockfocus", "dockpin", "return", "resultsview", "railview", "failview", "failsim", "hints", "nrwall", "nrcanvas", "nrcost", "nrsaved", "nrmotion", "runverb", "runview"],
  preview: ["export"],
}

/** Switches the results view (`resultsview` a/b) replaces: hidden and ignored unless it is "current". */
export const RESULTS_REPLACED: readonly VariantKey[] = ["capview", "capsave", "capnext", "listview", "pruned", "hints"]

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
  landing: "current",
  docklayout: "groups",
  sbsim: "real",
  setupsplit: "single",
  dockfocus: "tiles",
  dockpin: "off",
  runview: "a",
  return: "current",
  ai: "mock",
  export: "current",
  features: "current",
  loaders: "current",
  resultsview: "a",
  railview: "a",
  setupux: "current",
  failview: "a",
  failsim: "real",
  listview: "rows",
  hints: "note",
  pruned: "tray",
  nrwall: "mixed",
  nrcanvas: "a",
  nrcost: "button",
  nrsaved: "both",
  nrmotion: "calm",
  runverb: "outcome",
  sbcards: "fixed",
  captile: "context",
  capnext: "quiet",
  capview: "grid",
  capsave: "bar",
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
