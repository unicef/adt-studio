import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react"
import { flushSync } from "react-dom"
import { Trans, useLingui } from "@lingui/react/macro"
import { FileDropOverlay } from "@/components/ui/file-drop-overlay"
import { cn } from "@/lib/utils"
import { applySettings } from "../engine/answers"
import { useEngineRun } from "../engine/useEngineRun"
import { morph } from "./shared/motion"
import { useAssistantName } from "./shared/Assistant"
import { useWizardForm } from "../../core/wizardForm"
import { useUploadFlow } from "../../start/upload/useUploadFlow"
import "../../core/flow.css"
import { ExplainProvider } from "./shared/ExplainProvider"
import { PROJECT_NAME_INPUT_ID } from "../../core/fields/projectLabelSchema"
import { EngineError } from "./shared/EngineError"
import { ReadingCard, ReadingMessage } from "./shared/Reading"
import { useAnswers } from "./shared/useAnswers"
import { useCreateRun } from "./shared/useCreateRun"
import { Bubble } from "./Bubble"
import { CheckFlow } from "./check/CheckFlow"
import { activityFacts, confirmedVariety } from "./check/screens"
import { CheckBars } from "./check/CheckBars"
import { CheckSays } from "./check/CheckSays"
import { CheckSaysContext } from "./check/WizardReply"
import { useCheck } from "./check/useCheck"
import { useScreenValues } from "./check/useScreenValues"
import { CreateSays } from "./CreatePanel"
import { SetUpEnding } from "./ending/SetUpEnding"
import { sampleRange, sampleWhy, useFirstBook } from "./check/sample"
import { Morph } from "./Morph"
import { FlowTopBar } from "@/components/FlowTopBar"
import { useNavigate } from "@tanstack/react-router"
import { useLeaveGuard } from "./shared/LeaveGuard"
import { BetaTag } from "../../core/BetaTag"
import { usePageScale } from "../../core/usePageScale"
import { useSqueeze } from "./layout/useSqueeze"
import { useWide } from "./layout/useWide"
import { useHeldWhile } from "./shared/useHeldWhile"
import { PdfRow } from "./pdf/PdfRow"
import { Stepper } from "./Stepper"
import { STEPS, type StepId } from "./steps"
import { UploadPanel, UploadSays } from "./UploadPanel"
import { useLab, useLabFlow } from "./lab/LabContext"
import "./guided.css"

/** How long the Check bubble stands alone before the first screen comes in under it. */
const REVEAL_MS = 650

/** How long the drop zone shows that the PDF is fine before the flow moves on. */
const READY_MS = 1100

/**
 * Guided: Add Book as four steps (Upload · Reading · Check · Create) with the ADT Assistant's one
 * bubble under the stepper, its words replaced at every step. Under the bubble is only what the
 * step needs: the drop zone, Check as small screens (one decision each, with bars under the
 * stepper and, on wide screens, the list of screens beside it), then the progress and the end. The
 * steps already done (in the stepper) open again.
 */
export function Guided({ onManual, active = true }: { onManual: () => void; active?: boolean }) {
  const { t } = useLingui()
  const form = useWizardForm()
  // Dev-only design lab (null in production): its variants are read at the few seams marked "lab".
  const lab = useLab()
  const realCreate = useCreateRun()
  const create = lab?.create ?? realCreate
  // While the book is being saved or its extraction starts, the PDF can't change (no drop, no Change PDF).
  const creating = create.runs.some((r) => r.status === "saving" || r.status === "extracting")
  // Asks before the setup so far is lost (a new PDF, leaving, closing): once a PDF is chosen, until its book is set up.
  const guardRef = useRef<(go: () => void) => void>((go) => go())
  const flow = useUploadFlow({ active: active && !creating, guard: (go) => guardRef.current(go) })
  const leave = useLeaveGuard(active && !!flow.file && !create.locked)
  guardRef.current = (go) => leave.confirm("change", go)
  const navigate = useNavigate()
  const validFile = !!flow.file && flow.pageCount > 0 && !flow.error
  const [attempt, setAttempt] = useState(0)
  const [rejectedAt, setRejectedAt] = useState(0)
  const [view, setView] = useState<StepId | null>(null)
  const [revealed, setRevealed] = useState(false)
  // While the manual wizard is open over this flow, a PDF picked there must not start (and pay for)
  // a reading here; the flow catches up when the user comes back.
  const engineFile = useHeldWhile(active, validFile ? flow.file : null)
  const fileKey = useHeldWhile(active, flow.fileKey)
  const run = useEngineRun(engineFile, attempt)
  const rec = run.status === "done" ? run.rec : null
  const failure = run.status === "failed" ? run.failure : null
  const chat = useAnswers(rec)
  const check = useCheck(rec, chat)
  const assistant = useAssistantName()
  const lastRun = create.runs[create.runs.length - 1]
  const values = useScreenValues(rec, chat.derived, flow.pageCount)

  // A big book, or the user's first book: Pages starts on a sample of the pages (once per PDF,
  // only while every page is still chosen); "Use all pages" is one click away.
  const firstBook = useFirstBook()
  const sampled = useRef<unknown>(null)
  useEffect(() => {
    if (!rec || firstBook === null || sampled.current === fileKey) return
    sampled.current = fileKey
    if (!sampleWhy(flow.pageCount, firstBook) || form.state.values.scope !== "whole") return
    const [a, b] = sampleRange(rec, flow.pageCount)
    form.setFieldValue("startPage", String(a))
    form.setFieldValue("endPage", String(b))
    form.setFieldValue("scope", "range")
  }, [rec, firstBook, fileKey])

  // A new PDF starts again from Reading.
  useEffect(() => {
    setAttempt(0)
    setView(null)
    chat.reset()
    create.reset()
  }, [fileKey])
  useEffect(() => {
    if (flow.rejectedAt) setRejectedAt(flow.rejectedAt)
  }, [flow.rejectedAt])
  useEffect(() => {
    if (validFile) setRejectedAt(0)
  }, [validFile])

  // Check: the bubble first, then the first screen under it.
  useEffect(() => {
    if (!rec) return setRevealed(false)
    const id = window.setTimeout(() => morph(() => setRevealed(true)), REVEAL_MS)
    return () => window.clearTimeout(id)
  }, [rec])

  // The step the flow is at; what's on screen follows it through a morph, so every step change animates.
  // The drop zone shows that the PDF is fine for a moment before the flow moves on (reading has
  // already started underneath).
  const [ready, setReady] = useState(false)
  useEffect(() => {
    if (!validFile) return setReady(false)
    const id = window.setTimeout(() => setReady(true), READY_MS)
    return () => window.clearTimeout(id)
  }, [validFile, flow.fileKey])
  // The summary is step 4, Set up: reaching it (or setting up) leaves Check.
  const atNow: StepId = !validFile || !ready ? "upload" : !rec ? "reading" : lastRun || check.at === "name" ? "create" : "check"
  // The last Check screen before the summary (where Back from step 4 goes).
  const beforeEnd = check.screens[check.screens.indexOf("name") - 1] ?? check.screens[0]
  // Step 4 before the book exists (not set up yet, or setting it up failed): the summary to edit.
  const pending = !lastRun || lastRun.status === "failed"
  const [at, setAt] = useState<StepId>(atNow)
  useEffect(() => {
    if (at !== atNow) morph(() => setAt(atNow))
  }, [atNow])

  const shown: StepId = view && STEPS.indexOf(view) < STEPS.indexOf(at) ? view : at

  const manual = () => {
    if (chat.derived) applySettings(form, chat.derived.effective)
    onManual()
  }
  const onCreate = () => {
    if (!chat.derived || !rec) return
    const left = chat.derived.asked.filter((f) => !(f.id in chat.answers))
    if (left.length) chat.skipRest(left)
    setView(null)
    // The variety found in the book goes with it when the user picked none and the signals agree.
    const variety = form.state.values.editingLanguage.trim() ? null : confirmedVariety(rec)
    if (variety) form.setFieldValue("editingLanguage", variety)
    void create.start(chat.derived.effective, rec.id)
  }
  const onRename = () => {
    flushSync(() => {
      setView(null)
      check.go("name")
    })
    const input = document.getElementById(PROJECT_NAME_INPUT_ID) as HTMLInputElement | null
    input?.focus()
    input?.select()
  }

  // What the bubble says, and what's under it, for the step on screen.
  let says: ReactNode
  let swap: string = shown
  let panel: ReactNode = null
  let bars: ReactNode = null
  if (shown === "upload") {
    says = <UploadSays flow={flow} rejected={!!rejectedAt && !validFile} />
    swap = `upload-${rejectedAt}-${flow.error ?? ""}-${validFile}-${!!flow.file}`
    panel = <UploadPanel flow={flow} rejected={!!rejectedAt && !validFile} onContinue={view === "upload" && validFile ? () => morph(() => setView(null)) : null} />
  } else if (shown === "reading") {
    if (failure) {
      swap = `failed-${attempt}`
      says = <EngineError failure={failure} current={active} onRetry={() => setAttempt((a) => a + 1)} onManual={manual} />
    } else {
      swap = `reading-${attempt}`
      says = <ReadingMessage run={run} rec={rec} onManual={manual} />
      panel = <ReadingCard file={flow.file} pageCount={flow.pageCount} done={!!rec} />
    }
  } else if ((shown === "check" || (shown === "create" && pending)) && rec && chat.derived && values) {
    swap = `check-${check.at}`
    // Back from Set up: the book exists, so the summary is only to look at; settings change in the editor.
    const made = lastRun?.status === "done" ? lastRun : null
    says = made ? <SetUpSays /> : shown === "create" && lastRun ? <CreateSays run={lastRun} onRetry={onCreate} onRename={onRename} /> : <CheckSays rec={rec} derived={chat.derived} screen={check.at} file={flow.file} pageCount={flow.pageCount} />
    const setUp = made ? { onOpen: () => made.label && create.open(made.label), onReturn: () => morph(() => setView(null)) } : null
    panel = revealed && <CheckFlow rec={rec} chat={chat} check={check} values={values} file={flow.file} pageCount={flow.pageCount} locked={create.locked} setUp={setUp} cover={flow.cover} active={active} onCreate={onCreate} />
    bars = <CheckBars screens={check.screens.filter((s) => s !== "name")} at={check.at} done={check.done} />
  } else if (shown === "create" && lastRun) {
    swap = `create-${lastRun.n}-${lastRun.status === "failed" ? "failed" : lastRun.status === "done" ? "done" : "busy"}`
    if (rec && chat.derived && values) {
      // The ending draws its own reply (the cheering assistant) above the book card.
      const run = lastRun
      panel = <SetUpEnding run={run} flow={flow} summary={{ rec, facts: activityFacts(rec, chat.derived.current), screens: check.screens, values, settings: chat.derived.effective, pageCount: flow.pageCount }} onOpen={() => run.label && create.open(run.label)} onBack={() => morph(() => (check.go(beforeEnd), setView("check")))} onRetry={onCreate} onRename={onRename} />
    }
  }

  const busy = (shown === "reading" && !failure && !rec) || (shown === "create" && !!lastRun && (lastRun.status === "saving" || lastRun.status === "extracting"))
  const tone = failure && shown === "reading" ? "error" : lastRun?.status === "failed" && shown === "create" ? "error" : lastRun?.status === "done" && shown === "create" ? "done" : shown

  // The page column: Check is one focused column, Upload shows its three cards side by side.
  // One page width for every step, so nothing shifts as the flow moves on.
  const column = "max-w-[760px] lg:max-w-[880px]"
  // The top bar lines up with the same column (its width in px, times the page's zoom), or keeps one width.
  const wide = useWide()
  const columnPx = wide ? 880 : 760

  // lab: lets the lab toolbar jump to Pages or straight to the ending.
  useLabFlow({ create: rec && chat.derived ? onCreate : null, next: check.next, at: check.at, screens: check.screens, ready: shown === "check" && revealed, fileKey })

  const scroller = useRef<HTMLDivElement>(null)
  const { scale, vh } = usePageScale(scroller)
  const page = useRef<HTMLDivElement>(null)
  useSqueeze(scroller, page, scale)
  return (
      <ExplainProvider>
        <div className="lc-root gd-root relative flex h-full min-h-0 flex-1 flex-col overflow-clip" data-tone={tone}>
          {/* Its own view-transition layer with no animation (guided.css): step morphs never move or fade the bar. */}
          {/* Above the page (z-40), so the dock can open over it. */}
          <div className="relative z-40 shrink-0" style={{ viewTransitionName: "gd-topbar" }}>
            <FlowTopBar
              title={
                <span className="inline-flex items-center gap-2">
                  {t`Add Book`}
                  <BetaTag />
                </span>
              }
              onBack={() => leave.confirm("leave", () => navigate({ to: "/" }))}
              contentWidth={columnPx * scale}
            />
          </div>
          <FileDropOverlay overlay={flow.overlay} dropLabel={<Trans>Drop PDF here</Trans>} errorLabel={<Trans>Only PDF files are supported</Trans>} accent="blue" />
          <input ref={flow.inputRef} type="file" accept="application/pdf" className="hidden" onChange={flow.onInputChange} />

          <div ref={scroller} data-gd-scroller className="relative flex-1 overflow-y-auto overflow-x-hidden">
            {/* One column per step, and the stepper takes the same width, so its ends line up with the
                bubble and the content. On big windows the whole page scales up (zoom) instead of
                floating small in the middle; on short ones the spacing tightens. */}
            <div ref={page} className="mx-auto flex w-full flex-col px-4 pb-6 pt-6 sm:px-6 sm:pt-8 [@media(max-height:800px)]:pt-4" style={{ zoom: scale, "--gd-vh": `${vh}px` } as CSSProperties}>
              <div className={cn("gd-col mx-auto w-full", column)}>
                {/* Once the book exists, the PDF's row (See pages, Change PDF) has nothing left to do. */}
                {shown !== "create" && lastRun?.status !== "done" && <PdfRow flow={flow} locked={creating} />}
                <Stepper
                  at={at}
                  shown={shown}
                  failed={!!failure && at === "reading"}
                  locked={create.locked}
                  complete={lastRun?.status === "done"}
                  onGo={(s) => morph(() => (s === "check" && check.at === "name" && check.go(beforeEnd), setView(s === at ? null : s)))}
                  checkBars={bars}
                />
              </div>
              <div className={cn("gd-col mx-auto mt-7 w-full lg:mt-9 [@media(max-height:800px)]:mt-3", column, shown === "check" && "mt-6 lg:mt-8")}>
                <div className="min-w-0">
                  {/* On Check each screen asks its question first and the assistant answers under it
                      (check/WizardReply), so its words go to the screen instead of a line above it. */}
                  {shown !== "check" && shown !== "create" && (
                    <Bubble swap={swap} busy={busy}>
                      {says}
                    </Bubble>
                  )}
                  <CheckSaysContext.Provider value={shown === "check" || (shown === "create" && pending) ? says : null}>
                    <Morph swap={`${shown}-${!!panel}`} name="gd-panel" className={cn("-mx-2 mt-4 [@media(max-height:800px)]:mt-3", shown === "check" && "mt-0")} inner="px-2 pb-3 pt-1">
                      {panel}
                    </Morph>
                  </CheckSaysContext.Provider>
                </div>
              </div>
            </div>
          </div>
          {leave.dialog}
          <span role="status" className="sr-only">
            {busy && shown === "reading" ? <Trans>The {assistant} is reading your book…</Trans> : null}
          </span>
        </div>
      </ExplainProvider>
  )
}

/** The summary seen again after Set up: the book exists, so nothing here changes it. */
function SetUpSays() {
  return (
    <p>
      <Trans>
        <strong className="font-semibold">This book is already set up.</strong> To change a setting, open it and use the editor.
      </Trans>
    </p>
  )
}
