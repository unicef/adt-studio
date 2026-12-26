import type { ReactNode } from "react"
import { Shapes } from "lucide-react"
import { Trans, useLingui } from "@lingui/react/macro"
import { msg } from "@lingui/core/macro"
import type { MessageDescriptor } from "@lingui/core"
import {
  STORYBOARD_COMPONENT_CATEGORIES,
  STORYBOARD_COMPONENTS_MIN_SECTIONS,
  STORYBOARD_DESIGN_MIN_SECTIONS,
  type StoryboardComponentCategory,
  type StoryboardDesign,
  type StoryboardDesignResponse,
} from "@adt/types"
import { LandingPageWarning } from "@/components/pipeline/components/LandingPageWarning"
import { LoadingState } from "@/components/pipeline/components/LoadingState"
import { StageEmptyState } from "@/components/pipeline/components/StageEmptyState"
import { useStoryboardDesign } from "@/hooks/use-storyboard-design"
import { getSectionTypeLabel } from "@/lib/section-constants"
import { StoryboardDesignComponentCard } from "./StoryboardDesignComponentCard"

const CATEGORY_LABELS: Record<StoryboardComponentCategory, MessageDescriptor> = {
  heading: msg`Headings`,
  callout: msg`Callouts`,
  media: msg`Images and media`,
  exercise: msg`Exercises`,
  layout: msg`Layout`,
}

function unavailableReason(response: StoryboardDesignResponse): ReactNode {
  switch (response.availability) {
    case "turned-off":
      return <Trans>The shared book design is turned off for this book.</Trans>
    case "fixed-layout":
      return <Trans>Fixed-layout books keep the original page layout, so they don't use a shared design.</Trans>
    case "not-applicable":
      return <Trans>No section of this book uses an AI layout that supports a shared design.</Trans>
    case "too-few-sections":
      return <Trans>Fewer than {STORYBOARD_DESIGN_MIN_SECTIONS} sections of this book can use a shared design, so Storyboard doesn't prepare one.</Trans>
    case "available":
      return null
  }
}

function emptyReason(response: StoryboardDesignResponse): ReactNode {
  return unavailableReason(response) ?? (response.isPart
    ? <Trans>This is part of a larger book. Its design comes from the main book when Storyboard runs here.</Trans>
    : <Trans>The design is prepared the next time Storyboard runs.</Trans>)
}

function patternLabel(pattern: string): string {
  const [sectionType, ...shape] = pattern.split("|")
  return [getSectionTypeLabel(sectionType) || sectionType, ...shape.filter(Boolean)].join(" - ")
}

function Heading({ children }: { children: ReactNode }) {
  return <h3 className="mb-2 text-xs font-medium uppercase tracking-wider text-muted-foreground">{children}</h3>
}

function Coverage({ design }: { design: StoryboardDesign }) {
  const { coverage, sources, provenance } = design
  const inspected = sources.length
  const built = design.components.length
  const promptNames = coverage.componentsSkipped
    ? [provenance.foundationPromptName]
    : [provenance.foundationPromptName, provenance.planPromptName, provenance.componentsPromptName]
  const pageNumbers = sources.map((source) => source.pageNumber).join(", ")
  return (
    <section>
      <Heading><Trans>What the AI looked at</Trans></Heading>
      <ul className="space-y-1 text-sm">
        <li><Trans>{inspected} of {coverage.totalPages} pages inspected</Trans>{pageNumbers && <span className="text-muted-foreground">{` (${pageNumbers})`}</span>}</li>
        <li><Trans>{coverage.coveredPatternCount} of {coverage.patternCount} section patterns covered</Trans></li>
        {!coverage.componentsSkipped && <li><Trans>{built} of {coverage.plannedComponents} planned components built</Trans></li>}
        <li className="text-muted-foreground"><Trans>Model: {provenance.modelId}</Trans></li>
        <li className="text-muted-foreground"><Trans>Prompts: {promptNames.join(", ")}</Trans></li>
      </ul>
      {coverage.omittedPatterns.length > 0 && (
        <details className="mt-2 text-sm">
          <summary className="cursor-pointer"><Trans>Section patterns not seen</Trans></summary>
          <ul className="mt-1 list-disc pl-5 text-xs text-muted-foreground">
            {coverage.omittedPatterns.map((pattern) => <li key={pattern}>{patternLabel(pattern)}</li>)}
          </ul>
        </details>
      )}
    </section>
  )
}

export function StoryboardDesignView({ bookLabel }: { bookLabel: string }) {
  const { t, i18n } = useLingui()
  const { data, isPending, isError } = useStoryboardDesign(bookLabel)

  if (isPending) return <LoadingState stageSlug="storyboard" label={<Trans>Loading book design...</Trans>} />
  if (isError) {
    return <StageEmptyState icon={Shapes} color="violet" title={t`The book design could not be loaded`} subtitle={t`Refresh and try again.`} />
  }
  if (!data.design) {
    return <StageEmptyState icon={Shapes} color="violet" title={t`No book design yet`} subtitle={emptyReason(data)} />
  }

  const { design, version, previews } = data
  const reason = unavailableReason(data)
  const failed = design.coverage.failedComponents

  return (
    <div className="max-w-3xl space-y-6">
      <div>
        <h2 className="text-lg font-semibold"><Trans>Book design v{version}</Trans></h2>
        <p className="text-xs text-muted-foreground">
          <Trans>The shared style and components Storyboard uses for this book. Format version {design.schemaVersion}. View only.</Trans>
        </p>
      </div>
      {reason && <LandingPageWarning title={<Trans>New pages don't use this design</Trans>} description={reason} />}
      {failed.length > 0 && (
        <LandingPageWarning
          title={<Trans>Some components could not be built: {failed.join(", ")}</Trans>}
          description={data.isPart
            ? <Trans>Run Storyboard on the main book to try them again.</Trans>
            : <Trans>The next Storyboard run tries them again.</Trans>}
        />
      )}
      <Coverage design={design} />
      <section>
        <Heading><Trans>Style guide</Trans></Heading>
        <p className="whitespace-pre-wrap break-words text-sm">{design.styleGuide}</p>
      </section>
      {design.tokens.length > 0 && (
        <section>
          <Heading><Trans>Shared styles</Trans></Heading>
          <dl className="space-y-2 text-sm">
            {design.tokens.map((token) => (
              <div key={token.name}>
                <dt className="font-medium">{token.name}</dt>
                <dd className="text-xs text-muted-foreground">{token.description}<code className="mt-0.5 block break-words">{token.classes}</code></dd>
              </div>
            ))}
          </dl>
        </section>
      )}
      <section className="space-y-4">
        <Heading><Trans>Components</Trans></Heading>
        {design.components.length === 0 && (
          <p className="text-sm text-muted-foreground">
            {design.coverage.componentsSkipped
              ? <Trans>Components were skipped because fewer than {STORYBOARD_COMPONENTS_MIN_SECTIONS} sections can use them. Pages still use the style guide and the shared styles.</Trans>
              : <Trans>This design has no components.</Trans>}
          </p>
        )}
        {STORYBOARD_COMPONENT_CATEGORIES.map((category) => {
          const components = design.components.filter((component) => component.category === category)
          if (components.length === 0) return null
          return (
            <div key={category}>
              <h4 className="mb-2 text-sm font-medium">{i18n._(CATEGORY_LABELS[category])}</h4>
              <ul className="space-y-2">
                {components.map((component) => (
                  <StoryboardDesignComponentCard key={component.key} bookLabel={bookLabel} component={component} preview={previews[component.key]} />
                ))}
              </ul>
            </div>
          )
        })}
      </section>
    </div>
  )
}