import type { ComponentType, ReactNode, SVGProps } from "react"
import { Trans, useLingui } from "@lingui/react/macro"
import { msg } from "@lingui/core/macro"
import type { MessageDescriptor } from "@lingui/core"
import { AlignLeft, Columns2, Layers, Sparkles, Square } from "lucide-react"
import { TwoColumnStoryStrategyIcon } from "@/components/wizard/core/icons/TwoColumnStoryStrategyIcon"
import { cn } from "@/lib/utils"
import { StrategyThumbPaper } from "./RenderStrategyThumb"

export type LayoutIcon = ComponentType<SVGProps<SVGSVGElement> & { className?: string }>

/** A book-wide layout the user can pick for Storyboard. */
export interface LayoutEntry {
  /** Render strategy name in the book config. */
  id: string
  label: MessageDescriptor
  description: MessageDescriptor
  Icon: LayoutIcon
  /** `llm` render type: slower and paid. The others are instant templates. */
  usesAi: boolean
  Thumb: () => ReactNode
}

/**
 * The one list of layouts: the Layout menu, its explainer and the canvas glyphs all read it, so names and
 * the set of options never drift apart. Order is the order shown in the menu.
 */
export const LAYOUTS: readonly LayoutEntry[] = [
  {
    id: "llm",
    label: msg`AI generated`,
    description: msg`AI lays out the pictures and text of each page to match the original book as closely as it can.`,
    Icon: Sparkles,
    usesAi: true,
    Thumb: AiGeneratedThumb,
  },
  {
    id: "llm-overlay",
    label: msg`AI overlay`,
    description: msg`A large picture with the text on top of it. AI matches the style of the original book.`,
    Icon: Layers,
    usesAi: true,
    Thumb: OverlayThumb,
  },
  {
    id: "one_column",
    label: msg`One column`,
    description: msg`Title, picture and text in one column. Clean and predictable.`,
    Icon: AlignLeft,
    usesAi: false,
    Thumb: OneColumnThumb,
  },
  {
    id: "two_column",
    label: msg`Two column`,
    description: msg`Text flows in two columns, with the picture at the top of the first.`,
    Icon: Columns2,
    usesAi: false,
    Thumb: TwoColumnThumb,
  },
  {
    id: "two_column_story",
    label: msg`Two column story`,
    description: msg`The picture on one side and the story on the other.`,
    Icon: TwoColumnStoryStrategyIcon,
    usesAi: false,
    Thumb: TwoColumnStoryThumb,
  },
  {
    id: "fixed_layout",
    label: msg`Fixed layout`,
    description: msg`Keeps every page exactly as it is in the PDF, with pictures and text in place.`,
    Icon: Square,
    usesAi: false,
    Thumb: FixedLayoutThumb,
  },
]

/** Small "AI" / "Instant" tag next to a layout name. */
export function LayoutKindChip({ usesAi, className }: { usesAi: boolean; className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center rounded px-1 py-px text-[10px] leading-none font-semibold",
        usesAi
          ? "bg-violet-500/12 text-violet-700 dark:text-violet-300"
          : "bg-foreground/[0.07] text-muted-foreground",
        className,
      )}
    >
      {usesAi ? <Trans>AI</Trans> : <Trans>Instant</Trans>}
    </span>
  )
}

/**
 * Explainer for the Layout setting: one thumbnail per layout, with the same names as the menu.
 * `ids` limits it to the layouts the book offers (all of them when left out).
 */
export function RenderStrategyVisual({ ids }: { ids?: readonly string[] }) {
  const { i18n } = useLingui()
  const shown = ids ? LAYOUTS.filter((layout) => ids.includes(layout.id)) : LAYOUTS
  return (
    <div className={cn("grid gap-x-2.5 gap-y-3", shown.length > 4 ? "grid-cols-3" : "grid-cols-2")}>
      {shown.map((layout) => (
        <div key={layout.id} className="flex flex-col items-center gap-1.5">
          <StrategyThumbPaper className="p-1.5">
            <layout.Thumb />
          </StrategyThumbPaper>
          <span className="text-center text-[10px] leading-tight font-medium text-foreground/80">{i18n._(layout.label)}</span>
          <LayoutKindChip usesAi={layout.usesAi} />
        </div>
      ))}
    </div>
  )
}

/* Thumbnails: one neutral picture-book page ("The little owl") drawn in each layout. */

function SampleTitle({ className }: { className?: string }) {
  return (
    <p className={cn("text-[7px] leading-tight font-semibold text-neutral-800", className)}>
      <Trans>The little owl</Trans>
    </p>
  )
}

function SampleText({ className }: { className?: string }) {
  return (
    <p className={cn("text-[5px] leading-[1.4] text-neutral-500", className)}>
      <Trans>Owl sat on a high branch and watched the moon come up over the hill.</Trans>
    </p>
  )
}

function Picture({ className }: { className?: string }) {
  return (
    <div className={cn("relative overflow-hidden rounded-[1px] bg-gradient-to-br from-violet-200 via-violet-100 to-white", className)}>
      <div className="absolute top-1 right-1 size-1.5 rounded-full bg-violet-300/80" />
      <div className="absolute inset-x-0 bottom-0 h-1/3 bg-gradient-to-t from-violet-400/30 to-transparent" />
    </div>
  )
}

function AiGeneratedThumb() {
  return (
    <div className="flex h-full w-full flex-col gap-1">
      <SampleTitle />
      <div className="grid grid-cols-[1fr_1.1fr] gap-1">
        <SampleText />
        <Picture className="h-8" />
      </div>
      <div className="rounded-[1px] border-l-2 border-violet-400 bg-violet-50/80 px-1 py-[2px]">
        <p className="text-[5px] leading-[1.3] font-medium text-violet-700 italic">
          <Trans>"Hoo," said Owl.</Trans>
        </p>
      </div>
    </div>
  )
}

function OverlayThumb() {
  return (
    <div className="relative h-full w-full overflow-hidden rounded-[1px]">
      <div className="absolute inset-0 bg-gradient-to-br from-violet-700 via-violet-500 to-violet-300" />
      <div className="absolute top-1.5 right-1.5 size-2 rounded-full bg-white/60 blur-[1px]" />
      <div className="absolute inset-x-1 bottom-1 rounded-[2px] bg-white/85 px-1 py-[3px] shadow-sm">
        <SampleTitle />
        <SampleText className="mt-[1px] line-clamp-2" />
      </div>
    </div>
  )
}

function OneColumnThumb() {
  return (
    <div className="flex h-full w-full flex-col gap-[3px]">
      <SampleTitle />
      <Picture className="h-7 w-full" />
      <SampleText />
    </div>
  )
}

function TwoColumnThumb() {
  return (
    <div className="flex h-full w-full flex-col gap-[3px]">
      <SampleTitle />
      <div className="grid flex-1 grid-cols-2 gap-1">
        <div className="flex flex-col gap-[3px]">
          <Picture className="h-5 w-full" />
          <SampleText className="line-clamp-3" />
        </div>
        <SampleText />
      </div>
    </div>
  )
}

function TwoColumnStoryThumb() {
  return (
    <div className="grid h-full w-full grid-cols-[1.05fr_1fr] gap-1">
      <Picture className="h-full" />
      <div className="flex flex-col gap-[3px] pt-[2px]">
        <SampleTitle />
        <SampleText />
      </div>
    </div>
  )
}

function FixedLayoutThumb() {
  return (
    <div className="relative h-full w-full overflow-hidden rounded-[1px] bg-neutral-50 ring-1 ring-neutral-200 ring-inset">
      <div className="absolute inset-1 flex flex-col gap-[3px]">
        <div className="h-[3px] w-3/5 rounded-full bg-neutral-400/70" />
        <div className="mt-[2px] flex flex-1 gap-1">
          <div className="flex flex-1 flex-col gap-[2px]">
            <div className="h-[2px] w-full rounded-full bg-neutral-300" />
            <div className="h-[2px] w-11/12 rounded-full bg-neutral-300" />
            <div className="h-[2px] w-full rounded-full bg-neutral-300" />
            <div className="h-[2px] w-3/4 rounded-full bg-neutral-300" />
          </div>
          <Picture className="h-7 w-[42%]" />
        </div>
      </div>
      <div className="absolute inset-0 border border-dashed border-violet-400/70" />
    </div>
  )
}
