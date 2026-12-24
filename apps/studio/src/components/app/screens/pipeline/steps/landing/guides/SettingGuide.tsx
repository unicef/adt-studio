import { useEffect, useLayoutEffect, useRef, type CSSProperties, type FocusEvent, type PointerEvent, type ReactNode } from "react"
import { createPortal } from "react-dom"
import { Check } from "lucide-react"
import { Trans } from "@lingui/react/macro"
import { cn } from "@/lib/utils"
import { guideTextId, type Guide } from "./guide"
import { useSettingGuides } from "./SettingGuides"

/** Why a choice can't be picked now, by choice: "Run Image descriptions first." */
type Unavailable<K extends string> = Partial<Record<K, ReactNode>>

interface GuideUse<K extends string> {
  guide: Guide<K>
  /** The current choice. Left out when the setting has none (a list of checks). */
  value?: K
  unavailable?: Unavailable<K>
  /** The setting's element has its own space above and below, which the highlight stays inside of. */
  padded?: boolean
}

/**
 * Gives a setting its guide: spread `props` on the setting's element (which must be `relative`) and put `marks` first
 * in it. The controls inside name their choice with `data-option` and point at its words with `guideTextId`.
 */
export function useSettingGuide<K extends string>({ guide, value, unavailable, padded = false }: GuideUse<K>) {
  const guides = useSettingGuides()
  const ref = useRef<HTMLDivElement>(null)
  const last = useRef<K | null>(null)
  const { id } = guide
  const keys = Object.keys(guide.options) as K[]
  const timing = guides?.timing
  const open = timing?.open?.id === id ? timing.open : null
  const pointed = open?.option as K | null | undefined
  const shown = pointed ?? value ?? last.current ?? keys[0]
  useEffect(() => {
    last.current = open ? shown : null
  })
  const forget = timing?.forget
  useEffect(() => () => forget?.(id), [forget, id])

  const target = (event: { target: EventTarget }) => {
    const option = event.target instanceof Element ? event.target.closest<HTMLElement>("[data-option]")?.dataset.option : undefined
    return ref.current && { id, option: keys.find((key) => key === option) ?? null, anchor: ref.current }
  }
  const props = {
    ref,
    // Grey text on the grey highlight needs to be a little darker to stay readable.
    style: open ? ({ "--muted-foreground": "color-mix(in oklab, var(--foreground) 60%, var(--muted))" } as CSSProperties) : undefined,
    onPointerOver: (event: PointerEvent) => {
      const over = target(event)
      if (over && event.pointerType !== "touch") timing?.point(over)
    },
    onPointerMove: (event: PointerEvent) => timing?.moved(event.movementX, event.movementY),
    onPointerLeave: () => timing?.leave(),
    onFocus: (event: FocusEvent) => {
      const on = target(event)
      // eslint-disable-next-line lingui/no-unlocalized-strings -- a CSS selector
      if (on) timing?.focus(on, event.target.matches(":focus-visible"))
    },
    onBlur: (event: FocusEvent) => {
      if (!ref.current?.contains(event.relatedTarget)) timing?.blur()
    },
  }

  const marks = (
    <>
      <span
        aria-hidden
        className={cn(
          "pointer-events-none absolute -inset-x-2.5 rounded-[10px] bg-muted transition-opacity duration-150 motion-reduce:transition-none",
          padded ? "inset-y-2.5" : "-inset-y-2.5",
          open && !open.leaving ? "opacity-100" : "opacity-0",
        )}
      />
      {keys.map((key) => (
        <span key={key} id={guideTextId(guide, key)} data-guide-text="" hidden>
          {guide.options[key].text}{" "}
          {unavailable?.[key] ? (
            <>
              <Trans>Not available yet</Trans>. {unavailable[key]}
            </>
          ) : (
            guide.options[key].goodFor
          )}
        </span>
      ))}
      {open && guides?.slot && createPortal(<GuideContent guide={guide} option={shown} selected={shown === value} unavailable={unavailable} place={guides.place} />, guides.slot)}
    </>
  )
  return { props, marks }
}

/** A setting with its guide, inside its `SettingsCard`. */
export function SettingGuide<K extends string>({ children, ...use }: GuideUse<K> & { children: ReactNode }) {
  const { props, marks } = useSettingGuide(use)
  return (
    <div {...props} className="relative">
      {marks}
      <div className="relative">{children}</div>
    </div>
  )
}

/** The guide itself: the setting's name, the picture, and what the choice does. */
function GuideContent<K extends string>({ guide, option, selected, unavailable, place }: { guide: Guide<K>; option: K; selected: boolean; unavailable?: Unavailable<K>; place: () => void }) {
  useLayoutEffect(place)
  return (
    <div className="animate-in fade-in duration-150 motion-reduce:animate-none">
      <p className="flex h-[42px] items-center px-5 text-[13px] leading-5 font-semibold text-[#51566a] dark:text-muted-foreground">{guide.name}</p>
      <div data-picture-area="" className="relative h-[186px] in-data-short:hidden">
        <i className="absolute inset-x-2.5 inset-y-3.5 block rounded-2xl bg-(--panel)" />
        {guide.picture(option)}
      </div>
      {/* Every choice's words share one cell, so the longest sets the height and choices never move the guide. */}
      <div className="grid px-5 pt-1.5 pb-4">
        {(Object.keys(guide.options) as K[]).map((key) => (
          <GuideWords key={key} guide={guide} option={key} selected={selected} why={unavailable?.[key]} shown={key === option} />
        ))}
      </div>
    </div>
  )
}

function GuideWords<K extends string>({ guide, option, selected, why, shown }: { guide: Guide<K>; option: K; selected: boolean; why?: ReactNode; shown: boolean }) {
  const { title, text, goodFor, ai } = guide.options[option]
  return (
    <div data-guide-words={shown ? option : undefined} className={cn("col-start-1 row-start-1", !shown && "invisible")}>
      <p className="flex min-h-6 items-center gap-2">
        <b className="text-[15.5px] leading-5 font-semibold">{title}</b>
        {ai && (
          <span className="rounded-md bg-(--b) px-1.5 text-xs leading-[18px] font-semibold text-[color-mix(in_srgb,var(--c)_52%,#14141c)]">
            <Trans>AI</Trans>
          </span>
        )}
        {why ? (
          <span className="ml-auto text-xs font-medium whitespace-nowrap text-amber-800 dark:text-amber-300">
            <Trans>Not available yet</Trans>
          </span>
        ) : guide.choice ? (
          <span className="ml-auto flex items-center gap-1.5 text-xs font-medium whitespace-nowrap text-[#51566a] dark:text-muted-foreground">
            {selected ? (
              <>
                <Check className="size-4 rounded-full bg-[color-mix(in_srgb,var(--c)_85%,#000)] p-[3px] text-white" strokeWidth={4} />
                <Trans context="state of a choice in a setting">Selected</Trans>
              </>
            ) : (
              <Trans context="state of a choice in a setting">Not selected</Trans>
            )}
          </span>
        ) : null}
      </p>
      <p className="mt-[3px] text-[13px] leading-[19px] text-pretty text-[#4d5262] dark:text-muted-foreground">{text}</p>
      {why ? (
        <p className="mt-[9px] rounded-md border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-[12.5px] leading-[18px] text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">{why}</p>
      ) : (
        goodFor && <p className="mt-[9px] flex gap-1 text-[12.5px] leading-[18px] text-[#5f6475] dark:text-muted-foreground [&_b]:flex-1 [&_b]:font-medium [&_b]:text-foreground">{goodFor}</p>
      )}
    </div>
  )
}
