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
import { confirmedVariety } from "./check/screens"
import { CheckSays } from "./check/CheckSays"
import { CheckSaysContext } from "./check/WizardReply"
import { useCheck } from "./check/useCheck"
import { useScreenValues } from "./check/useScreenValues"
import { CreateSays } from "./CreatePanel"
import { sampleDecision, sampleRange, useFirstBook } from "./check/sample"
import { settleRange } from "./check/screens/pageRange"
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
import { stepAt, stepShown, type StepId } from "./steps"
import { UploadPanel, UploadSays } from "./UploadPanel"
import "./guided.css"

/** How long the Check bubble stands alone before the first screen comes in under it. */
const REVEAL_MS = 650

/** How long the drop zone shows that the PDF is fine before the flow moves on. */
const READY_MS = 1100

/**
 * Guided: Add Book as four steps (Upload · Reading · Check · Set up). On Upload and Reading the
 * ADT Assistant's one bubble sits under the stepper, its words replaced at every step; on Check each
 * screen asks its question and the assistant answers under it. Check is small screens (one
 * decision each, counted in the stepper's Check pill); its last screen, the summary, is step 4: the book
 * as a card to name, which stays on screen, read-only, once Set up book is pressed. The steps
 * already done open again from the stepper until the book is set up.
 */
export function Guided({ onManual, active = true }: { onManual: () => void; active?: boolean }) {
  const { t } = useLingui()
  const form = useWizardForm()
  const create = useCreateRun()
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

  // The user's first book (unless it's short): Pages starts on a sample of the pages (once per PDF,
  // only while every page is still chosen); "Use all pages" is one click away. It waits for the
  // library to load. Any other book keeps all its pages; a big one only gets a warning.
  const firstBook = useFirstBook()
  // Keyed on the reading itself, not the file: right after Change PDF the old book's reading is
  // still here for a render, and keying on the file would mark the new PDF as sampled with it.
  const sampled = useRef<unknown>(null)
  useEffect(() => {
    if (!rec || sampled.current === rec) return
    const sample = sampleDecision(flow.pageCount, firstBook)
    if (sample === "wait") return
    sampled.current = rec
    if (!sample || form.state.values.scope !== "whole") return
    const [a, b] = sampleRange(rec, flow.pageCount)
    form.setFieldValue("startPage", String(a))
    form.setFieldValue("endPage", String(b))
    form.setFieldValue("scope", "range")
  }, [rec, firstBook, flow.pageCount])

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
  // The summary is step 4, Set up: reaching it (or setting up) leaves Check; a failed set-up is like none.
  const atNow = stepAt({ ready: validFile && ready, read: !!rec, run: lastRun?.status ?? null, checkAt: check.at })
  // The last Check screen before the summary (where Back from step 4 goes).
  const beforeEnd = check.screens[check.screens.indexOf("name") - 1] ?? check.screens[0]
  const [at, setAt] = useState<StepId>(atNow)
  useEffect(() => {
    if (at !== atNow) morph(() => setAt(atNow))
  }, [atNow])

  const shown = stepShown(view, at)
  // Set up opens from the stepper while on Check once every Check screen is passed (it is the summary).
  // How far into Check: the screens passed, out of those before the summary (the stepper's Check pill fills with it).
  const checkScreens = check.screens.filter((s) => s !== "name")
  const checkIndex = check.screens.indexOf(check.at)
  const checkPassed = checkScreens.filter((s, i) => i < checkIndex || check.done.includes(s)).length
  const checkPlace = check.at === "name" ? null : { n: checkIndex + 1, total: checkScreens.length, passed: checkPassed }
  const ahead: StepId | null = at === "check" && check.screens.every((s) => s === "name" || check.done.includes(s)) ? "create" : null

  const manual = () => {
    if (chat.derived) applySettings(form, chat.derived.effective)
    onManual()
  }
  const onCreate = () => {
    if (!chat.derived || !rec) return
    const left = chat.derived.asked.filter((f) => !(f.id in chat.answers))
    if (left.length) chat.skipRest(left)
    setView(null)
    settleRange(form, flow.pageCount)
    // The variety found in the book goes with it when the user picked none and the signals agree.
    const variety = form.state.values.editingLanguage.trim() ? null : confirmedVariety(rec)
    if (variety) form.setFieldValue("editingLanguage", variety)
    void create.start(chat.derived.effective, rec.id)
  }
  // "Try again" after a failed set-up goes through the summary's own button (name check, variety, settle time).
  const retry = useRef<() => void>(onCreate)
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
  } else if ((shown === "check" || shown === "create") && rec && chat.derived && values) {
    // Check, then step 4 (Set up): the same screen before and after Set up book, so it changes in
    // place: the name and choices lock, the assistant cheers, and the bar becomes Open the book.
    swap = `check-${check.at}`
    const made = lastRun && lastRun.status !== "failed" ? lastRun : null
    const atEnd = shown === "create"
    says = atEnd && lastRun ? <CreateSays run={lastRun} onRetry={() => retry.current()} onRename={onRename} /> : <CheckSays rec={rec} derived={chat.derived} screen={check.at} file={flow.file} pageCount={flow.pageCount} />
    const ended = made && atEnd ? { run: made, onOpen: () => made.label && create.open(made.label) } : null
    panel = revealed && <CheckFlow rec={rec} chat={chat} check={check} values={values} file={flow.file} pageCount={flow.pageCount} locked={create.locked} ended={ended} cover={flow.cover} active={active} onCreate={onCreate} pressRef={retry} />
  }

  const busy = (shown === "reading" && !failure && !rec) || (shown === "create" && !!lastRun && (lastRun.status === "saving" || lastRun.status === "extracting"))
  const tone = failure && shown === "reading" ? "error" : lastRun?.status === "failed" && shown === "create" ? "error" : lastRun?.status === "done" && shown === "create" ? "done" : shown

  // The page column: Check is one focused column, Upload shows its three cards side by side.
  // One page width for every step, so nothing shifts as the flow moves on.
  const column = "max-w-[760px] lg:max-w-[880px]"
  // The top bar lines up with the same column (its width in px, times the page's zoom), or keeps one width.
  const wide = useWide()
  const columnPx = wide ? 880 : 760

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

          {/* scroll-padding: a control moved to by keyboard scrolls clear of the fixed bottom bar. */}
          <div ref={scroller} data-gd-scroller className="relative flex-1 overflow-y-auto overflow-x-hidden scroll-pb-[var(--gd-bar-h,96px)] has-[[data-chat-style]]:[scrollbar-gutter:stable]">
            {/* One column per step, and the stepper takes the same width, so its ends line up with the
                bubble and the content. On big windows the whole page scales up (zoom) instead of
                floating small in the middle; on short ones the spacing tightens. */}
            <div ref={page} className="mx-auto flex w-full flex-col px-4 pb-6 pt-6 sm:px-6 sm:pt-8 [@media(max-height:800px)]:pt-4" style={{ zoom: scale, "--gd-vh": `${vh}px` } as CSSProperties}>
              <div className={cn("gd-col mx-auto w-full", column)}>
                {/* Once Set up book is pressed, the PDF's row (See pages, Change PDF) goes: the PDF can't change any more. A failed set-up brings it back. */}
                {(!lastRun || lastRun.status === "failed") && <PdfRow flow={flow} locked={creating} />}
                <Stepper
                  at={at}
                  shown={shown}
                  failed={!!failure && at === "reading"}
                  locked={create.locked}
                  complete={lastRun?.status === "done"}
                  ahead={ahead}
                  checkPlace={shown === "check" ? checkPlace : null}
                  onGo={(s) =>
                    morph(() => {
                      // Check and Set up are where the flow is (moving between them moves Check's screen), so no step is left on view.
                      if (s === "check" && check.at === "name") check.go(beforeEnd)
                      if (s === "create") check.go("name")
                      setView(s === "check" || s === "create" || s === at ? null : s)
                    })
                  }
                />
              </div>
              <div className={cn("gd-col mx-auto mt-7 w-full lg:mt-9 [@media(max-height:800px)]:mt-3", column, (shown === "check" || shown === "create") && "mt-6 lg:mt-8 [@media(max-height:820px)]:mt-2 lg:[@media(max-height:820px)]:mt-2")}>
                <div className="min-w-0">
                  {/* On Check each screen asks its question first and the assistant answers under it
                      (check/WizardReply), so its words go to the screen instead of a line above it. */}
                  {shown !== "check" && shown !== "create" && (
                    <Bubble swap={swap} busy={busy}>
                      {says}
                    </Bubble>
                  )}
                  <CheckSaysContext.Provider value={shown === "check" || shown === "create" ? says : null}>
                    <Morph swap={`${shown === "create" ? "check" : shown}-${!!panel}`} name="gd-panel" className={cn("-mx-2 mt-4 [@media(max-height:800px)]:mt-3", shown === "check" && "mt-0")} inner="px-2 pb-3 pt-1">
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
