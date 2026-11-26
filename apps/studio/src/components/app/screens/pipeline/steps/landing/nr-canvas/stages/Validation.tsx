import { useMemo, useRef } from "react"
import { ShieldCheck } from "lucide-react"
import { msg, plural } from "@lingui/core/macro"
import { Plural, Trans, useLingui } from "@lingui/react/macro"
import type { RunStageActivity } from "@/components/app/screens/pipeline/runs/useRunActivity"
import { NoBuiltPagesYet } from "../../book-canvas/NoBuiltPagesYet"
import { useReviewerNotesByPage } from "../../book-canvas/ValidationCanvas.helpers"
import { useKeptSections, type KeptSection } from "../../book-canvas/useKeptSections"
import type { NrStageModel } from "../model"
import { useBaseLive, useFrozen, useNrRun } from "../live"
import { NrCanvas, type NrConcept } from "../NrCanvas"
import { NrCount } from "../parts/Headline"
import { Chip, ExampleTag } from "../parts/Tags"
import { BuiltTile, RingMark } from "../parts/Tiles"
import { BuiltBody } from "./Built"
import { BUILT_TILE_RATIO, FootLine, isStorySection, stageHex, RATIO } from "./shared"

/**
 * What the check looks at, grouped from the axe rule tags the assessment runs (text alternatives,
 * colour, structure, language). Kept here for now; the results screen does not share a list yet.
 */
const CHECKS = [msg`Picture descriptions`, msg`Colour contrast`, msg`Headings`, msg`Page regions`, msg`Page language`]

/** Accessibility check: a built page as readers get it → the same page with what gets checked on it. */
export function ValidationNrCanvas({ bookLabel, concept, runActivity }: { bookLabel: string; concept: NrConcept; runActivity?: RunStageActivity | null }) {
  const { t, i18n } = useLingui()
  const hex = stageHex("validation", "#059669")
  const { sections, pageCount, isPending } = useKeptSections(bookLabel)
  const notes = useReviewerNotesByPage(bookLabel)
  const run = useNrRun("validation", runActivity)
  const pickedHero = useMemo<KeptSection | undefined>(() => sections.find(isStorySection) ?? sections[0], [sections])
  // Frozen while a run is shown: a refetch must not re-pick the hero or reorder the tiles.
  const hero = useFrozen(pickedHero, run.on && !!pickedHero)
  const pickedItems = useMemo(() => sections.filter((section) => section.key !== hero?.key), [sections, hero])
  const items = useFrozen(pickedItems, run.on && pickedItems.length > 0)

  const order = new Map(sections.map((section, index) => [section.key, index]))
  // The check goes page by page in order; keep the furthest count seen, so a stop never un-ticks pages (R11).
  const furthest = useRef(0)
  const now = run.progress?.step === "accessibility-assessment" ? (run.progress.done ?? 0) : 0
  if (run.active && now > furthest.current) furthest.current = now
  if (!run.on) furthest.current = 0
  const checking = run.phase === "finished" ? Infinity : furthest.current
  const promise = (
    <Trans><NrCount><Plural value={pageCount} one="# page" other="# pages" /></NrCount> <Plural value={pageCount} one="is built and checked, the way readers get it." other="are built and checked, the way readers get them." /></Trans>
  )
  const live = useBaseLive<KeptSection>("validation", run, {
    promise,
    sub: run.phase === "running" ? <Trans>The results per check show up at the end.</Trans> : undefined,
    finishedHeadline: <Trans><NrCount>{t`${plural(pageCount, { one: "# page", other: "# pages" })}`}</NrCount> checked.</Trans>,
    finishedLine: t`${plural(pageCount, { one: "# page checked", other: "# pages checked" })}`,
    // The check goes one page at a time, in order: the only stage where the count maps to items.
    itemDone: (item) => (order.get(item.key) ?? Infinity) < checking,
  })

  const model: NrStageModel<KeptSection> = {
    live,
    heroItem: hero,
    hex,
    status: isPending ? "loading" : sections.length === 0 ? "empty" : "ready",
    headline: promise,
    sub:
      notes.total === 0 ? (
        <Trans>Every page goes through the same checks. No reviewer notes yet.</Trans>
      ) : (
        t`Every page goes through the same checks. ${plural(notes.total, { one: "# reviewer note.", other: "# reviewer notes." })}`
      ),
    empty: <NoBuiltPagesYet />,
    hero: {
      footLines: 3,
      ratios: RATIO.built,
      exampleTag: <ExampleTag icon={<ShieldCheck className="size-[1.05em]" strokeWidth={2.2} />}>{t`What gets checked`}</ExampleTag>,
      before: ({ thumb, portrait }) => ({
        body: <BuiltBody bookLabel={bookLabel} section={hero} thumb={thumb} portrait={portrait} />,
        foot: hero && (
          <FootLine>
            <Chip>{t`p. ${hero.pageNumber}`}</Chip>
            <Trans>As readers get it</Trans>
          </FootLine>
        ),
      }),
      after: ({ thumb, portrait }) => ({
        body: (
          <BuiltBody
            bookLabel={bookLabel}
            section={hero}
            thumb={thumb}
            portrait={portrait}
            dim
            overlay={<span className="absolute inset-[5%] rounded-[0.3em] border-2 border-dashed border-[color:var(--nr-ink)]" />}
          />
        ),
        foot: (
          <ul className="grid grid-cols-2 gap-x-[1em] gap-y-[0.2em] text-[0.9em] text-foreground/85">
            {CHECKS.map((check, index) => (
              <li key={index} className="flex min-w-0 items-center gap-[0.4em]">
                <RingMark />
                <span className="truncate">{i18n._(check)}</span>
              </li>
            ))}
          </ul>
        ),
      }),
    },
    items,
    count: isPending ? null : items.length,
    itemRatio: BUILT_TILE_RATIO,
    tileKind: "built",
    restLabel: t`The other ${plural(items.length, { one: "# page", other: "# pages" })}`,
    renderItem: (item, { thumb }) => <BuiltTile bookLabel={bookLabel} section={item} thumb={thumb} mark={<RingMark />} />,
    legend: <Trans>To check</Trans>,
  }

  return <NrCanvas model={model} concept={concept} />
}
