import { useEffect, useRef, type ReactNode, type Ref } from "react"
import { Trans, useLingui } from "@lingui/react/macro"
import { ArrowLeft, ArrowRight, Scissors } from "lucide-react"
import { usePipelineNavigation } from "@/components/app/screens/pipeline/shared/usePipelineNavigation"
import { exportFileName } from "@/hooks/use-export-watcher"
import { cn } from "@/lib/utils"
import { AccentButton, EXPORT_FOCUS, EXPORT_LINK, ExportGoButton, ExportNotice, useExportBook, useFormatMeta } from "../ExportParts"
import { exportErrorText } from "../exportErrorText"
import type { ExportFlow } from "../useExportFlow"
import { AccessMeter } from "./AccessMeter"
import { AttentionItems } from "./AttentionItems"
import { BookMock } from "./BookMock"
import { FeatureTiles } from "./FeatureTiles"
import { FormatRows } from "./FormatRows"
import { LanguageList, ResetLanguageOrder } from "./LanguageList"
import { stageLook } from "./optionMeta"
import { ProjectContents } from "./ProjectContents"
import { Receipt } from "./Receipt"
import { ReviewNotices } from "./ReviewNotices"
import { ReviewRows } from "./ReviewRows"
import { StepTiles } from "./StepTiles"
import { useExportOptions, type ExportOptions } from "./useExportOptions"
import { useExportSteps } from "./useExportSteps"

const BLOCK_ID = "export-block"

/** The step's heading, which takes the focus when the step changes. A notice in its place leaves it to screen readers. */
function Question({ title, hint, hidden, ref }: { title: ReactNode; hint: ReactNode; hidden?: boolean; ref: Ref<HTMLHeadingElement> }) {
  return (
    <div className={cn("flex flex-col gap-1", hidden && "sr-only")}>
      <h2 ref={ref} tabIndex={-1} className="text-[20px] leading-6 font-semibold tracking-tight outline-none">
        {title}
      </h2>
      <p className="text-[13px] leading-[18px] text-muted-foreground">{hint}</p>
    </div>
  )
}

/** Why only the archive can be made, or that this book is a part to send back. */
function FormatNotice({ flow, label, onClose }: { flow: ExportFlow; label: string; onClose: () => void }) {
  const nav = usePipelineNavigation(label)
  const goToStoryboard = (text: ReactNode) => (
    <button
      type="button"
      onClick={() => {
        onClose()
        nav.openWorkspace()
      }}
      className={cn("h-[30px] rounded-lg border bg-background px-3 text-[13px] font-semibold text-foreground transition-colors hover:bg-muted", EXPORT_FOCUS)}
    >
      {text}
    </button>
  )
  if (flow.block === "all-pruned") {
    return (
      <ExportNotice id={BLOCK_ID} tone="info" icon={Scissors} title={<Trans>Every page is pruned</Trans>} action={goToStoryboard(<Trans>Review pruned sections</Trans>)}>
        <Trans>Every section in the Storyboard is currently pruned. Restore at least one section in Storyboard to continue.</Trans>
      </ExportNotice>
    )
  }
  if (flow.block) {
    return (
      <ExportNotice id={BLOCK_ID} tone="info" icon={stageLook("storyboard").icon} title={<Trans>Build the storyboard first</Trans>} action={goToStoryboard(<Trans>Go to Storyboard</Trans>)}>
        <Trans>These formats need at least one built page.</Trans>
      </ExportNotice>
    )
  }
  if (!flow.isPart) return null
  return (
    <ExportNotice tone="info" icon={Scissors}>
      <Trans>
        This book is a part. Export it as a <span className="font-medium">Completed Part</span> and send the file back to the coordinator to merge into the source book.
      </Trans>
    </ExportNotice>
  )
}

function ContentLoading() {
  const bar = "h-3 rounded-full bg-muted"
  return (
    <div aria-hidden className="flex flex-col gap-3.5 motion-safe:animate-pulse">
      <div className="grid grid-cols-3 gap-2.5">
        {[0, 1, 2].map((index) => (
          <div key={index} className="flex flex-col gap-2.5 rounded-xl border px-[13px] py-3">
            <span className="size-[34px] rounded-lg bg-muted" />
            <span className={cn(bar, "w-1/2")} />
            <span className={cn(bar, "h-2.5 w-3/4")} />
          </div>
        ))}
      </div>
      <span className={cn(bar, "w-20")} />
      <div className="flex flex-col gap-[5px]">
        {[0, 1].map((index) => (
          <div key={index} className="flex h-[38px] items-center rounded-lg border px-2.5">
            <span className={cn(bar, "w-28")} />
          </div>
        ))}
      </div>
    </div>
  )
}

function Content({ flow, options, label, loading }: { flow: ExportFlow; options: ExportOptions; label: string; loading: boolean }) {
  if (options.isProject) return <ProjectContents flow={flow} options={options} label={label} />
  if (loading) return <ContentLoading />
  const busy = flow.watcher.isPreparing
  return (
    <>
      <FeatureTiles flow={flow} options={options} label={label} />
      {options.languages.all.length > 1 && (
        <section aria-labelledby="export-languages" className="flex flex-col gap-1">
          <div className="flex h-5 items-center justify-between gap-2">
            <h3 id="export-languages" className="text-[13px] font-semibold">
              <Trans>Languages</Trans>
            </h3>
            {!busy && <ResetLanguageOrder options={options} />}
          </div>
          <LanguageList options={options} newLanguages={flow.newLanguages} disabled={busy} />
        </section>
      )}
    </>
  )
}

export function ExportSteps({ flow, label, onClose }: { flow: ExportFlow; label: string; onClose: () => void }) {
  const { t, i18n } = useLingui()
  const options = useExportOptions(flow, label)
  const steps = useExportSteps(flow, options)
  const book = useExportBook(label)
  const meta = useFormatMeta(flow, flow.format)
  const { isPreparing, error } = flow.watcher
  const failed = error?.format === flow.format ? exportErrorText(error.message, i18n) : null
  const loading = !flow.ready && !flow.loadFailed
  const unknown = flow.loadFailed && options.features.length === 0
  const { step } = steps

  const heading = useRef<HTMLHeadingElement>(null)
  const body = useRef<HTMLDivElement>(null)
  const shown = useRef(step)
  useEffect(() => {
    if (shown.current === step) return
    shown.current = step
    body.current?.scrollTo?.({ top: 0 })
    heading.current?.focus({ preventScroll: true })
  }, [step])

  return (
    <div className="grid min-h-0 flex-1 grid-cols-[380px_minmax(0,1fr)]">
      <aside aria-label={t`What you're exporting`} className="flex min-h-0 flex-col gap-5 overflow-hidden border-r bg-muted/30 p-6">
        <div className="flex min-w-0 flex-col gap-0.5">
          <span className="text-[12.5px] leading-[15px] text-muted-foreground">
            <Trans>Exporting</Trans>
          </span>
          <span className="line-clamp-2 text-[15px] leading-[21px] font-semibold" title={book.title}>
            {book.title}
          </span>
        </div>
        <BookMock format={flow.format} src={book.cover} fileName={exportFileName(label, flow.format)} className="min-h-0 flex-1" />
        <div className="flex shrink-0 flex-col gap-2.5">
          <p className="text-[13px] leading-[19px] text-muted-foreground">
            <span className="font-semibold">{meta.bestFor}.</span> {meta.summary}
          </p>
          {step !== "review" && !loading && !unknown && <Receipt flow={flow} options={options} />}
        </div>
      </aside>

      <div className="flex min-h-0 min-w-0 flex-col">
        <div className="flex h-[50px] shrink-0 items-center pt-1.5 pr-16 pl-[26px]">
          <span aria-hidden className="text-[16px] font-semibold">
            <Trans>Export</Trans>
          </span>
        </div>
        <div className="shrink-0 border-b px-[26px]">
          <StepTiles steps={steps} />
        </div>
        <div ref={body} className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto">
          <div
            key={step}
            className={cn(
              "flex flex-col gap-3.5 px-[26px] pt-[18px] pb-4 duration-300 ease-out animate-in fade-in motion-reduce:animate-none",
              steps.direction === 1 ? "slide-in-from-right-2" : "slide-in-from-left-2",
            )}
          >
            {step === "format" && (
              <>
                <Question
                  ref={heading}
                  hidden={!!flow.block || flow.isPart}
                  title={<Trans>What do you want to make?</Trans>}
                  hint={<Trans>Pick one. You can change it before you export.</Trans>}
                />
                <FormatNotice flow={flow} label={label} onClose={onClose} />
                <FormatRows flow={flow} describedBy={flow.block ? BLOCK_ID : undefined} />
              </>
            )}
            {step === "content" && (
              <>
                <Question
                  ref={heading}
                  title={options.isProject ? <Trans>Everything goes in</Trans> : <Trans>Choose what goes in</Trans>}
                  hint={options.isProject ? <Trans>There's nothing to choose for a backup.</Trans> : <Trans>Turn off what you don't need. Smaller files download faster.</Trans>}
                />
                <Content flow={flow} options={options} label={label} loading={loading} />
              </>
            )}
            {step === "review" && (
              <>
                <Question ref={heading} hidden={!!failed} title={<Trans>Ready to export</Trans>} hint={<Trans>Here's what you'll get.</Trans>} />
                {failed && (
                  <ExportNotice tone="error" role="alert" title={<Trans>The last export didn't finish</Trans>}>
                    {failed}
                  </ExportNotice>
                )}
                {!options.isProject && <ReviewNotices label={label} />}
                <ReviewRows flow={flow} options={options} goTo={steps.setStep} />
                {options.isProject ? (
                  <ProjectContents flow={flow} options={options} label={label} />
                ) : (
                  <>
                    <AttentionItems label={label} features={options.disclosure} />
                    <AccessMeter options={options} label={label} onNavigate={onClose} />
                  </>
                )}
              </>
            )}
          </div>
        </div>
        <div className="flex h-[65px] shrink-0 items-center gap-2 border-t pr-5 pl-[26px]">
          <div className="mr-auto min-w-0 text-[12.5px] leading-[17px] text-muted-foreground">
            {isPreparing ? (
              <p role="status">
                <Trans>Preparing {meta.label}. The download starts when it's ready.</Trans>
              </p>
            ) : flow.loadFailed ? (
              <p role="alert" className="flex items-center gap-2 text-red-700 dark:text-red-300">
                <Trans>What the book has couldn't be loaded, so parts of it could be left out.</Trans>
                <button type="button" onClick={flow.retryLoad} className={EXPORT_LINK}>
                  <Trans>Retry</Trans>
                </button>
              </p>
            ) : (
              <p>
                <Trans>Your choices are remembered when you export</Trans>
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={steps.isFirst ? onClose : steps.back}
            className={cn("flex h-9 shrink-0 items-center gap-2 rounded-lg px-3 text-[13px] font-semibold transition-colors hover:bg-muted", EXPORT_FOCUS)}
          >
            {!steps.isFirst && <ArrowLeft aria-hidden className="size-3.5" />}
            {!steps.isFirst ? <Trans>Back</Trans> : isPreparing ? <Trans>Close</Trans> : <Trans>Cancel</Trans>}
          </button>
          {steps.isLast ? (
            <ExportGoButton flow={flow} onDone={onClose} />
          ) : (
            <AccentButton onClick={steps.next} busy={step === "content" && loading} disabled={step === "content" && flow.loadFailed}>
              {step === "content" && loading ? (
                <Trans>Loading export...</Trans>
              ) : (
                <>
                  <Trans>Next: {steps.nextStep?.title}</Trans>
                  <ArrowRight aria-hidden className="size-3.5" />
                </>
              )}
            </AccentButton>
          )}
        </div>
      </div>
    </div>
  )
}
