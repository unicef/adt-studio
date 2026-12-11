import type { ReactNode } from "react"
import { getStageLabelI18n } from "@/components/pipeline/pipeline-i18n"
import { PluginRailEmpty } from "@/components/app/screens/pipeline/plugins/PluginRailEmpty"
import { StepShell } from "../StepShell"
import type { StepProps } from "../types"
import { ResultsFrame } from "../results/ResultsFrame"
import { SaveStatusProvider } from "../results/SaveTick"
import { PageByPageHeader, type PageByPageHeaderProps } from "./PageByPageHeader"

// eslint-disable-next-line lingui/no-unlocalized-strings -- Tailwind classes, not UI text
const FULL_BODY = "px-0 [&>div]:h-full [&>div]:w-full"

export type OneRowHeaderDef<T extends string> = Omit<PageByPageHeaderProps<T>, "slug">

/**
 * The picked results frame (results figma round 9) without its body: the step shell, one 48 px header row and
 * the notice row (only after a failed run, without AI access or on an old version). Page by page puts its page
 * list and groups in it; Glossary B its word list and word pane.
 */
export function OneRowShell<T extends string>({
  stepProps,
  header,
  notice,
  extra,
  children,
}: {
  stepProps: StepProps
  header: OneRowHeaderDef<T>
  notice?: ReactNode
  /** Dialogs and other portals of the step. */
  extra?: ReactNode
  children: ReactNode
}) {
  const { plugin, pages, frame } = stepProps
  return (
    <StepShell
      {...stepProps}
      chips={[]}
      railEmpty
      bodyViewportClassName={FULL_BODY}
      rail={<PluginRailEmpty hex={plugin.hex} title={getStageLabelI18n(plugin.slug)} pageCount={pages.length} sectionCount={frame.sectionCount} />}
    >
      <SaveStatusProvider>
        <ResultsFrame oneRow hex={plugin.hex} header={<PageByPageHeader slug={plugin.slug} {...header} />} status={notice}>
          {children}
        </ResultsFrame>
        {extra}
      </SaveStatusProvider>
    </StepShell>
  )
}
