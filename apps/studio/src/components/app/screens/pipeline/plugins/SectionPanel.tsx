import { usePipelineNavigation } from "@/components/app/screens/pipeline/shared/usePipelineNavigation"
import { useEffect, useId, useRef, useState, type ReactNode } from "react"
import { Trans, useLingui } from "@lingui/react/macro"
import { ChevronDown, File, Image, ImagePlus, Images, ListChecks, Pencil, Play, RefreshCw, Square, TriangleAlert, Type, type LucideIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import { useCanvasEditing } from "@/components/app/screens/pipeline/canvas/editing/CanvasEditing"
import { useActivitySession } from "@/components/app/screens/pipeline/canvas/activity/ActivitySession"
import { useStoryboardTools } from "@/components/app/screens/pipeline/canvas/tools/StoryboardToolsContext"
import { useActiveConfig } from "@/hooks/use-debug"
import { usePage } from "@/hooks/use-pages"
import { getSectionTypeDescription, getSectionTypeGroupLabel, getSectionTypeLabel, SECTION_TYPE_GROUPS } from "@/lib/section-constants"
import { cn } from "@/lib/utils"
import { EDIT_ACTIVITY_ID } from "./activity/ActivityPanel"

const CONTENT_ICONS: Record<string, LucideIcon> = {
  text_only: Type,
  text_and_single_image: Image,
  text_and_images: Images,
  images_only: Images,
  boxed_text: Square,
}

function typeIcon(type: string): LucideIcon {
  return type.startsWith("activity_") ? ListChecks : CONTENT_ICONS[type] ?? File
}

/** Under the "Activities" heading the names don't repeat "Activity:". */
const shortTypeLabel = (type: string) => (type.startsWith("activity_") ? getSectionTypeLabel(type).replace(/^[^:]+:\s*/, "") : getSectionTypeLabel(type))

const fieldLabel = "text-[12px] font-medium text-muted-foreground"

/** The types this book uses, in the groups of the settings; a type the app doesn't know goes under Other. */
export function typeGroups(sectionTypes: Record<string, string> | undefined, disabled: readonly string[], current: string): { id: string; types: string[] }[] {
  const allowed = Object.keys(sectionTypes ?? {}).filter((type) => !disabled.includes(type))
  if (!allowed.includes(current)) allowed.push(current)
  const known = SECTION_TYPE_GROUPS.map((group) => ({ id: group.id as string, types: group.types.map((type) => type.value as string).filter((type) => allowed.includes(type)) }))
  const rest = allowed.filter((type) => !known.some((group) => group.types.includes(type)))
  for (const type of rest) known.find((group) => group.id === (type.startsWith("activity_") ? "activities" : "other"))!.types.push(type)
  return known.filter((group) => group.types.length > 0)
}

function TypeSelect({ label, id, value, disabled, onChange }: { label: string; id: string; value: string; disabled: string | null; onChange: (type: string) => void }) {
  const { data: config } = useActiveConfig(label)
  const merged = config?.merged as { section_types?: Record<string, string>; disabled_section_types?: string[] } | undefined
  const Icon = typeIcon(value)
  return (
    <Select value={value} onValueChange={onChange} disabled={!!disabled}>
      <SelectTrigger id={id} title={disabled ?? undefined} className="h-9 rounded-lg bg-card text-[13px]">
        <div className="flex min-w-0 items-center gap-2">
          <Icon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
          <SelectValue className="truncate">{getSectionTypeLabel(value)}</SelectValue>
        </div>
      </SelectTrigger>
      <SelectContent className="max-h-[min(500px,var(--radix-select-content-available-height))] rounded-xl">
        {typeGroups(merged?.section_types, merged?.disabled_section_types ?? [], value).map((group, index) => (
          <SelectGroup key={group.id} className={cn(index > 0 && "mt-1 border-t pt-1")}>
            <SelectLabel className="pl-2 text-[12px] font-semibold text-muted-foreground">{getSectionTypeGroupLabel(group.id)}</SelectLabel>
            {group.types.map((type) => {
              const ItemIcon = typeIcon(type)
              return (
                <SelectItem key={type} value={type} title={getSectionTypeDescription(type) ?? merged?.section_types?.[type]} className="rounded-md text-[13px]">
                  <span className="flex items-center gap-2">
                    <ItemIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
                    {shortTypeLabel(type)}
                  </span>
                </SelectItem>
              )
            })}
          </SelectGroup>
        ))}
      </SelectContent>
    </Select>
  )
}

function Swatch({ name, value }: { name: string; value: string }) {
  return (
    <span className="flex min-w-0 items-center gap-2">
      <span aria-hidden className="size-6 shrink-0 rounded-md border" style={{ backgroundColor: value }} />
      <span className="flex min-w-0 flex-col text-[12px] leading-tight">
        <span className="font-medium">{name}</span>
        <span className="truncate text-muted-foreground">{value}</span>
      </span>
    </span>
  )
}

function RebuildCard({ sectionNumber, takesInstruction, blocked, onRebuild, onCancel }: { sectionNumber: number; takesInstruction: boolean; blocked: string | null; onRebuild: (instruction?: string) => void; onCancel: () => void }) {
  const { t } = useLingui()
  const [instruction, setInstruction] = useState("")
  const hint = useId()
  const cardRef = useRef<HTMLElement>(null)
  useEffect(() => {
    // The panel may still be sliding in, or the menu that asked for this still closing and taking the focus back.
    const handle = setTimeout(() => (cardRef.current?.querySelector<HTMLElement>("textarea") ?? cardRef.current?.querySelector<HTMLElement>("button"))?.focus({ preventScroll: true }), 60)
    return () => clearTimeout(handle)
  }, [])
  return (
    <section
      ref={cardRef}
      aria-label={t`Rebuild section ${sectionNumber}`}
      onKeyDown={(event) => {
        if (event.key !== "Escape") return
        event.stopPropagation()
        onCancel()
      }}
      className="flex flex-col gap-2.5 rounded-xl border border-[color-mix(in_srgb,var(--chrome-hex)_28%,transparent)] bg-[color-mix(in_srgb,var(--chrome-hex)_7%,transparent)] p-3"
    >
      <div className="flex flex-col gap-1">
        <h4 className="text-[13px] font-semibold">{t`Rebuild section ${sectionNumber}`}</h4>
        <p className="text-[12px] leading-snug text-muted-foreground">
          {takesInstruction ? <Trans>The AI lays it out again. Changes you made to its look are replaced.</Trans> : <Trans>It is laid out again from its content. Changes you made to its look are replaced.</Trans>}
        </p>
      </div>
      {takesInstruction && (
        <div className="flex flex-col gap-1.5">
          <Textarea
            value={instruction}
            onChange={(event) => setInstruction(event.target.value)}
            rows={3}
            aria-label={t`Instructions for the AI (optional)`}
            aria-describedby={hint}
            placeholder={t`For example: leave more room to write under each question`}
            className="min-h-0 bg-card text-[12.5px]"
          />
          <p id={hint} className="text-[11.5px] text-muted-foreground">
            <Trans>Instructions are optional.</Trans>
          </p>
        </div>
      )}
      {blocked && (
        <p role="status" className="text-[12px] leading-snug text-amber-700 dark:text-amber-400">
          {blocked}
        </p>
      )}
      <div className="flex items-center gap-1.5">
        <Button variant="stage" size="compact" className="flex-1" disabled={!!blocked} onClick={() => onRebuild(instruction.trim() || undefined)}>
          <Trans>Rebuild</Trans>
        </Button>
        <Button variant="ghost" size="compact" onClick={onCancel}>
          <Trans>Cancel</Trans>
        </Button>
      </div>
    </section>
  )
}

function Reason({ children }: { children: string | null }) {
  return children && <p className="text-[11.5px] leading-snug text-muted-foreground">{children}</p>
}

function ActivityCard({ sectionIndex, built }: { sectionIndex: number; built: boolean }) {
  const { t } = useLingui()
  const session = useActivitySession()
  if (!session) return null
  const elsewhere = session.draft && session.draft.sectionIndex !== sectionIndex ? session.draft.sectionIndex + 1 : null
  const blocked = !built ? t`This section has no rendered HTML yet` : elsewhere !== null ? t`Save or discard the changes to the activity in section ${elsewhere} first` : null
  return (
    <section
      aria-label={t`Activity`}
      className="flex flex-col gap-2.5 rounded-xl border border-[color-mix(in_srgb,var(--chrome-hex)_28%,transparent)] bg-[color-mix(in_srgb,var(--chrome-hex)_7%,transparent)] p-3"
    >
      <div className="flex flex-col gap-0.5">
        <h4 className="text-[13px] font-semibold">
          <Trans>This section is an activity</Trans>
        </h4>
        <p className="text-[12px] leading-snug text-muted-foreground">
          <Trans>Change its questions, options and answers.</Trans>
        </p>
      </div>
      <div className="flex gap-1.5">
        <Button id={EDIT_ACTIVITY_ID} variant="stage" size="compact" className="min-w-0 flex-1" disabled={!!blocked} title={blocked ?? undefined} onClick={() => session.show(sectionIndex, "edit")}>
          <Pencil />
          <span className="truncate">
            <Trans>Edit activity</Trans>
          </span>
        </Button>
        <Button variant="quiet" size="compact" disabled={!!blocked} title={blocked ?? undefined} onClick={() => session.show(sectionIndex, "try")}>
          <Play />
          <Trans>Try it</Trans>
        </Button>
      </div>
      {blocked && <p className="text-[11.5px] leading-snug text-muted-foreground">{blocked}</p>}
    </section>
  )
}

/** What the AI said when it built the section (develop's "Render Reasoning"). */
function WhyBuilt({ reasoning }: { reasoning: string }) {
  const id = useId()
  const [open, setOpen] = useState(true)
  return (
    <div className="flex flex-col gap-2 border-t pt-3">
      <button type="button" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)} className="-mx-1 flex h-8 items-center gap-1.5 rounded px-1 text-left text-[13px] font-semibold text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
        <ChevronDown aria-hidden className={cn("size-4 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none", !open && "-rotate-90")} />
        <Trans>Why the AI built it this way</Trans>
      </button>
      <div id={id} hidden={!open} className={cn("flex-col gap-2", open && "flex")}>
        <p dir="auto" className="rounded-xl border border-[color-mix(in_oklab,var(--chrome-hex)_25%,var(--border))] bg-[color-mix(in_oklab,var(--chrome-hex)_6%,var(--card))] px-3 py-2.5 text-[12.5px] leading-[18px] break-words whitespace-pre-wrap text-foreground/85">
          {reasoning}
        </p>
        <p className="text-[12px] text-muted-foreground">
          <Trans>The AI's own words, from when this section was built.</Trans>
        </p>
      </div>
    </div>
  )
}

/** A page drawn from the PDF isn't made from its sections: they are edited in Sectioning (develop's #1206). */
function FixedPagePanel({ label }: { label: string }) {
  const { t } = useLingui()
  const nav = usePipelineNavigation(label)
  return (
    <div className="flex min-h-0 flex-1 flex-col items-start gap-2.5 overflow-y-auto px-4 pt-3 pb-6 text-[12.5px] leading-relaxed text-muted-foreground">
      <h3 className="text-[14px] font-semibold text-foreground">{t`Fixed layout page`}</h3>
      <p>
        <Trans>
          This page uses a fixed layout drawn from the PDF. Storyboard shows the whole page as it is
          published, so its sections, text roles and exclusions aren’t edited here.
        </Trans>
      </p>
      <p>
        <Trans>Click any text on the page to change its words.</Trans>
      </p>
      <Button variant="outline" size="sm" onClick={() => nav.openStep("sectioning")}>
        <Trans>Edit this page’s sections in Sectioning</Trans>
      </Button>
    </div>
  )
}

/** The Human tab with no element picked: the settings of the current section. `fallback` when the page has none. */
export function SectionPanel({ label, fallback }: { label: string; fallback: ReactNode }) {
  const { t } = useLingui()
  const editing = useCanvasEditing()
  const draft = useActivitySession()?.draft
  const tools = useStoryboardTools()
  const page = usePage(label, tools?.page?.pageId ?? "").data
  const typeId = useId()
  const rebuildButton = useRef<HTMLButtonElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const current = tools?.current ?? null
  const section = current ? editing.sectionTree?.sections[current.sectionIndex] : undefined
  if (tools?.page && editing.enabled && editing.drawnFromPdf) return <FixedPagePanel label={label} />
  if (!tools || !editing.enabled || !current || !section) return fallback

  const sectionNumber = current.sectionIndex + 1
  const built = page?.rendering?.sections.find((candidate) => candidate.sectionIndex === current.sectionIndex)
  const savedType = page?.sectioningTree?.sections[current.sectionIndex]?.sectionType
  const typePending = savedType !== section.sectionType
  // The built section says which type it was laid out as; a fixed-layout page has a name of its own there.
  const showsOldType = !!built?.html && built.sectionType !== "fixed-layout-page" && !section.isPruned && (typePending || built.sectionType !== section.sectionType)
  // A step-by-step version belongs to its section's type: another type would drop the steps being changed.
  const locked = editing.lockReason ?? (editing.saving ? t`Saving…` : draft?.sectionIndex === current.sectionIndex ? t`Save or discard your changes first` : null)
  const closeRebuild = () => {
    tools.closeSectionRebuild()
    requestAnimationFrame(() => rebuildButton.current?.focus())
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto overscroll-contain px-4 pt-2 pb-6 [scrollbar-width:thin] animate-in fade-in duration-200 motion-reduce:animate-none">
      <div className="flex flex-col gap-1.5">
        <span className={fieldLabel}>
          <Trans>Section</Trans>
        </span>
        <div role="group" aria-label={t`Sections of this page`} className="flex flex-wrap gap-1.5">
          {tools.sections.map((each) => {
            const number = each.sectionIndex + 1
            const on = each.sectionIndex === current.sectionIndex
            const activity = (editing.sectionTree?.sections[each.sectionIndex]?.sectionType ?? each.sectionType).startsWith("activity_")
            return (
              <button
                key={each.sectionId}
                type="button"
                aria-pressed={on}
                aria-label={activity ? t`Section ${number}, activity` : t`Section ${number}`}
                onClick={() => tools.view(each.sectionIndex)}
                className={cn(
                  "flex h-7 min-w-7 items-center justify-center gap-1.5 rounded-lg border bg-card px-2 text-[12px] font-medium tabular-nums transition-colors duration-150 hover:bg-muted motion-reduce:transition-none",
                  on && "border-[var(--chrome-hex)] bg-[color-mix(in_srgb,var(--chrome-hex)_10%,transparent)] font-semibold text-[color-mix(in_srgb,var(--chrome-hex)_80%,var(--foreground))] dark:text-[color-mix(in_srgb,var(--chrome-hex)_45%,var(--foreground))] hover:bg-[color-mix(in_srgb,var(--chrome-hex)_14%,transparent)]",
                  each.isPruned && "border-dashed text-muted-foreground",
                )}
              >
                {activity && <ListChecks aria-hidden className="size-3.5" />}
                {number}
              </button>
            )
          })}
        </div>
      </div>

      <h3 ref={heading} tabIndex={-1} className="text-[14px] font-semibold outline-none">{t`Section ${sectionNumber}`}</h3>

      <div className="-mt-1 flex flex-col gap-1.5">
        <label htmlFor={typeId} className={fieldLabel}>
          <Trans>Type</Trans>
        </label>
        <TypeSelect label={label} id={typeId} value={section.sectionType} disabled={locked} onChange={(type) => editing.setSectionType(current.sectionIndex, type)} />
        {showsOldType && (
          <p role="status" className="mt-1 flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-2 text-[12px] leading-snug text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200">
            <TriangleAlert aria-hidden className="mt-px size-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
            {typePending ? <Trans>The page still shows the old type. Save, then rebuild this section to see the new one.</Trans> : <Trans>The page still shows the old type. Rebuild this section to see the new one.</Trans>}
          </p>
        )}
      </div>

      {!section.isPruned && section.sectionType.startsWith("activity_") && <ActivityCard sectionIndex={current.sectionIndex} built={!!built?.html} />}

      {!section.isPruned && (
        <div className="flex flex-col gap-2">
          <span className={fieldLabel}>
            <Trans>Page colours</Trans>
          </span>
          <div className="grid grid-cols-2 gap-2">
            <Swatch name={t`Background`} value={section.backgroundColor} />
            <Swatch name={t`Text`} value={section.textColor} />
          </div>
        </div>
      )}

      <div className="flex flex-col gap-2">
        {tools.sectionRebuildOpen ? (
          <RebuildCard
            key={current.sectionId}
            sectionNumber={sectionNumber}
            takesInstruction={tools.sectionTakesInstruction}
            blocked={tools.sectionRebuildBlocked}
            onRebuild={(instruction) => {
              tools.rebuildSection(instruction)
              // The card goes, and the button behind it is off while the section is rebuilt.
              requestAnimationFrame(() => heading.current?.focus({ preventScroll: true }))
            }}
            onCancel={closeRebuild}
          />
        ) : (
          <>
            <Button ref={rebuildButton} variant="quiet" size="compact" disabled={!!tools.sectionRebuildBlocked} title={tools.sectionRebuildBlocked ?? undefined} onClick={tools.openSectionRebuild}>
              <RefreshCw />
              <Trans>Rebuild this section…</Trans>
            </Button>
            {tools.sectionRebuildBlocked !== tools.addImageBlocked && <Reason>{tools.sectionRebuildBlocked}</Reason>}
            <Button variant="quiet" size="compact" disabled={!!tools.addImageBlocked} title={tools.addImageBlocked ?? undefined} onClick={tools.openAddImage}>
              <ImagePlus />
              <Trans>Add an image…</Trans>
            </Button>
            <Reason>{tools.addImageBlocked}</Reason>
          </>
        )}
      </div>

      <p className="text-[12px] text-muted-foreground">
        <Trans>Or click text or an image on the page.</Trans>
      </p>

      {built?.reasoning?.trim() && <WhyBuilt reasoning={built.reasoning.trim()} />}
    </div>
  )
}
