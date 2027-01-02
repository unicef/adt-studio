import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react"
import * as DialogPrimitive from "@radix-ui/react-dialog"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useLingui } from "@lingui/react/macro"
import { Settings } from "lucide-react"
import { FloatingSaveProvider } from "@/components/pipeline/components/floating-save"
import { UnsavedChangesGuard } from "@/components/pipeline/components/UnsavedChangesGuard"
import { getStageLabelI18n } from "@/components/pipeline/pipeline-i18n"
import { STAGES } from "@/components/pipeline/stage-config"
import { SettingsDirtyTabsProvider, useDirtyTabsForStage } from "@/hooks/use-settings-dirty-tabs"
import { SettingsRemountProvider } from "@/hooks/use-settings-remount"
import { SettingsReturnProvider } from "@/hooks/use-settings-return"
import { useFloatingSaveFooter } from "@/components/pipeline/components/floating-save"
import { cn } from "@/lib/utils"
import { readableFill } from "@/components/app/screens/pipeline/shared/readableFill"
import { useBookRun } from "@/hooks/use-book-run"
import { usePartInfo } from "@/hooks/use-parts"
import { usePages } from "@/hooks/use-pages"
import { TabsContent, Tabs } from "@/components/ui/tabs"
import { useSettingsAnchor } from "@/components/app/screens/settings/useSettingsAnchor"
import type { StepSettingsSlug } from "../slugs"
import { choiceKeys, CHOICES_TAB, hasMainChoices, showsResults } from "../choices/choiceKeys"
import { MainChoices } from "../choices/MainChoices"
import { StoryboardDraftsContext, useStoryboardDrafts } from "../choices/storyboardDrafts"
import { useExtractSettingsRerun, useStageSettingsRerun, useStoryboardSettingsRerun, type SettingsRerun } from "../choices/useSettingsRerun"
import { StepSettingsBody } from "../StepSettingsBody"
import {
  isSubLevel,
  SettingsDialogContext,
  type LevelHeading,
  type RestoreAction,
  type SettingsDialogApi,
} from "./dialogContext"
import { hasStepOverrides, restoreStepDefaults } from "./restoreDefaults"
import { SettingsFooter } from "./SettingsFooter"
import { SettingsHeader } from "./SettingsHeader"
import { focusOpener, settingsOpener, STORYBOARD_SETTINGS_BUTTON_ID } from "./settingsOpener"
import { SettingsTabs } from "./SettingsTabs"
import { defaultDialogTab, isDialogTab, stepDialogLevels } from "./stepLevels"
import { useRestoreBlocked } from "./useRestoreBlocked"

export interface StepSettingsDialogProps {
  label: string
  slug: StepSettingsSlug
  tab: string
  /** Leaves the dialog. `force` skips the unsaved-changes guard (Cancel already discarded). */
  onClose: (options?: { force?: boolean }) => void
  /** Moves between levels (URL state). */
  onSelectTab: (tab: string) => void
}

/**
 * The step settings dialog: one size (880×760) for every step and level, centred over
 * the step screen. Header 76 · body 616 (scrolls inside) · footer 68. A step with results
 * also has its start page's choices here, as the first tab, and runs again from the footer.
 */
export function StepSettingsDialog(props: StepSettingsDialogProps) {
  if (props.slug === "extract") return <ExtractDialog {...props} />
  if (props.slug === "storyboard") return <StoryboardDialog {...props} />
  if (props.slug === "validation") return <Dialog {...props} rerun={null} />
  return <StageDialog {...props} />
}

function ExtractDialog(props: StepSettingsDialogProps) {
  return <Dialog {...props} rerun={useExtractSettingsRerun(props.label)} />
}

function StoryboardDialog(props: StepSettingsDialogProps) {
  const { data: pages } = usePages(props.label)
  const { drafts, value, layout } = useStoryboardDrafts()
  return (
    <StoryboardDraftsContext.Provider value={value}>
      <Dialog {...props} output={pages?.some((page) => page.hasRendering)} rerun={useStoryboardSettingsRerun(props.label, drafts, layout)} />
    </StoryboardDraftsContext.Provider>
  )
}

function StageDialog(props: StepSettingsDialogProps) {
  return <Dialog {...props} rerun={useStageSettingsRerun(props.label, props.slug)} />
}

interface FrameProps extends StepSettingsDialogProps {
  rerun: SettingsRerun | null
  /** Whether the step has results, where its run state doesn't say it. */
  output?: boolean
}

function Dialog(props: FrameProps) {
  return (
    <FloatingSaveProvider hideBar>
      <SettingsDirtyTabsProvider>
        <SettingsReturnProvider value={() => props.onClose()}>
          <UnsavedChangesGuard />
          <DialogFrame {...props} />
        </SettingsReturnProvider>
      </SettingsDirtyTabsProvider>
    </FloatingSaveProvider>
  )
}

function DialogFrame({ label, slug, tab, onClose, onSelectTab, rerun, output }: FrameProps) {
  const { t } = useLingui()
  const queryClient = useQueryClient()
  const footer = useFloatingSaveFooter()
  const [discardNonce, setDiscardNonce] = useState(0)
  const [heading, setHeading] = useState<LevelHeading | null>(null)
  const [unsavedLayout, setUnsavedLayout] = useState<string | null>(null)
  const [restores, setRestores] = useState<Record<string, RestoreAction>>({})
  // Search results and deep links name a row (#anchor): scroll to it and flash it.
  useSettingsAnchor()

  const stage = STAGES.find((entry) => entry.slug === slug)
  const hex = stage?.hex ?? "#4b5563"
  const Icon = stage?.icon ?? Settings
  const stepName = getStageLabelI18n(slug)
  const { stageState } = useBookRun()
  const { data: part } = usePartInfo(label)
  // Once the window has shown the tab it stays: its unsaved changes are in it.
  const results = showsResults(label, slug, stageState(slug), output)
  const [hadResults, setHadResults] = useState(results)
  if (results && !hadResults) setHadResults(true)
  const hasChoices = hadResults && hasMainChoices(slug)
  const levels = useMemo(() => {
    const own = stepDialogLevels(slug)
    // A part's pages are fixed: they are no choice to put back.
    const keys = hasChoices ? choiceKeys(slug).filter((key) => !(part && (key === "start_page" || key === "end_page"))) : []
    return { ...own, configKeys: [...own.configKeys, ...keys.filter((key) => !own.configKeys.includes(key.split(".")[0]))] }
  }, [slug, hasChoices, part])
  const onChoices = hasChoices && tab === CHOICES_TAB
  const activeTab = onChoices || (tab !== CHOICES_TAB && isDialogTab(slug, tab)) ? tab : defaultDialogTab(slug)
  const sub = !onChoices && isSubLevel({ tab: activeTab, optionsTab: levels.optionsTab })
  // The other tab opens when it is first asked for, on the level it was left on, and then keeps its unsaved changes.
  const [settingsTab, setSettingsTab] = useState<string | null>(onChoices ? null : activeTab)
  if (!onChoices && settingsTab !== activeTab) setSettingsTab(activeTab)
  const dirtyTabs = useDirtyTabsForStage(slug)

  const setRestore = useCallback((owner: string, action: RestoreAction | null) => {
    setRestores((current) => {
      if (!action) {
        if (!(owner in current)) return current
        const next = { ...current }
        delete next[owner]
        return next
      }
      return { ...current, [owner]: action }
    })
  }, [])

  const remount = useCallback(() => setDiscardNonce((n) => n + 1), [])

  const api = useMemo<SettingsDialogApi>(
    () => ({
      label,
      slug,
      hex,
      stepName,
      tab: activeTab,
      optionsTab: levels.optionsTab,
      hasChoices,
      unsavedLayout,
      setUnsavedLayout,
      open: onSelectTab,
      back: () => onSelectTab(defaultDialogTab(slug)),
      setHeading,
      setRestore,
    }),
    [label, slug, hex, stepName, activeTab, levels.optionsTab, hasChoices, unsavedLayout, onSelectTab, setRestore],
  )

  // The options level (and a step that is only an instruction) restores the whole step.
  const overrides = useQuery({
    queryKey: ["settings-dialog", "overrides", label, slug, hasChoices],
    queryFn: () => hasStepOverrides(label, levels),
    enabled: !sub,
    staleTime: 0,
  })
  const stepRestore: RestoreAction | null = overrides.data
    ? {
        description: t`${stepName} goes back to the default settings and AI instructions for this book. Your current settings are kept as an older version.`,
        run: async () => {
          await restoreStepDefaults(queryClient, label, levels)
          await queryClient.invalidateQueries({ queryKey: ["settings-dialog", "overrides", label, slug] })
          remount()
        },
      }
    : null
  const levelRestore = Object.entries(restores).find(([owner]) => owner !== "step")?.[1] ?? null
  const restore = sub ? levelRestore : stepRestore
  const restoreBlocked = useRestoreBlocked(label)

  useEffect(() => {
    if (!footer.dirty && !footer.saving) {
      void queryClient.invalidateQueries({ queryKey: ["settings-dialog", "overrides", label, slug] })
    }
  }, [footer.dirty, footer.saving, queryClient, label, slug])

  const title = sub ? (heading?.title ?? "") : t`${stepName} settings`
  const subtitle = sub
    ? (heading?.subtitle ?? stepName)
    : levels.applies === "preview"
      ? t`For this book only. Applies the next time the preview is built.`
      : t`For this book only. Run ${stepName} again to use the changes.`

  const cancel = () => {
    footer.discard()
    onClose({ force: true })
  }

  // The dialog opens on a route change, often from a menu item that unmounts as it opens. Remember a control that
  // stays on the page (the menu's trigger, or the gear itself) so focus goes back to it on close.
  const openerRef = useRef<HTMLElement | null>(null)
  useLayoutEffect(() => {
    openerRef.current = settingsOpener(document.activeElement)
  }, [])

  return (
    <SettingsDialogContext.Provider value={api}>
      <DialogPrimitive.Root open onOpenChange={(open) => !open && onClose()}>
        <DialogPrimitive.Portal>
          <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/25 animate-in fade-in-0 duration-200 ease-out motion-reduce:animate-none dark:bg-black/50" />
          <DialogPrimitive.Content
            style={{ "--sd-accent": hex, "--sd-fill": readableFill(hex), "--ring": hex } as CSSProperties}
            aria-modal="true"
            onOpenAutoFocus={(event) => {
              event.preventDefault()
              ;(event.currentTarget as HTMLElement | null)?.focus()
            }}
            onCloseAutoFocus={(event) => {
              const opener = openerRef.current
              const id = opener?.id || (slug === "storyboard" ? STORYBOARD_SETTINGS_BUTTON_ID : "")
              if (!opener?.isConnected && !id) return
              event.preventDefault()
              focusOpener(opener, id)
            }}
            // The editor's own widgets use Escape; only close from outside it.
            onEscapeKeyDown={(event) => {
              if ((event.target as HTMLElement | null)?.closest?.(".monaco-editor")) event.preventDefault()
            }}
            // Pickers inside portal their lists outside the dialog; never close on an outside click.
            onPointerDownOutside={(event) => event.preventDefault()}
            onInteractOutside={(event) => event.preventDefault()}
            data-settings-dialog=""
            className={cn(
              "fixed top-1/2 left-1/2 z-50 flex -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-2xl bg-background text-foreground outline-none",
              "h-[min(760px,calc(100dvh-32px))] w-[min(880px,calc(100vw-32px))]",
              "shadow-[0_24px_64px_rgb(0_0_0/0.22)] dark:ring-1 dark:ring-border",
              "animate-in fade-in-0 zoom-in-[0.98] duration-200 ease-out motion-reduce:animate-none",
              SWITCH_ACCENT,
            )}
          >
            <SettingsHeader
              title={title}
              subtitle={subtitle}
              stepName={stepName}
              icon={Icon}
              onBack={sub ? api.back : undefined}
              onClose={() => onClose()}
              tabs={hasChoices && !sub}
            />
            <Tabs
              value={onChoices ? "choices" : "settings"}
              onValueChange={(next) => onSelectTab(next === "choices" ? CHOICES_TAB : defaultDialogTab(slug))}
              className="flex min-h-0 flex-1 flex-col"
            >
              {hasChoices && !sub && (
                <SettingsTabs onlyInstruction={levels.optionsTab === null} choicesDirty={dirtyTabs.has(CHOICES_TAB)} settingsDirty={[...dirtyTabs].some((key) => key !== CHOICES_TAB)} />
              )}
              <SettingsRemountProvider value={remount}>
                <DialogBody tab={activeTab} optionsTab={levels.optionsTab}>
                  {hasChoices && (
                    <TabsContent value="choices" forceMount className={PANEL}>
                      <MainChoices key={discardNonce} label={label} slug={slug} />
                    </TabsContent>
                  )}
                  <TabsContent value="settings" forceMount className={PANEL}>
                    {settingsTab !== null && <StepSettingsBody key={discardNonce} label={label} slug={slug} tab={settingsTab} />}
                  </TabsContent>
                </DialogBody>
              </SettingsRemountProvider>
            </Tabs>
            <SettingsFooter restore={restore} restoreBlocked={restoreBlocked} onCancel={cancel} rerun={hadResults ? rerun : null} quietReason={onChoices && slug === "extract"} onClose={() => onClose()} />
          </DialogPrimitive.Content>
        </DialogPrimitive.Portal>
      </DialogPrimitive.Root>
      {rerun?.dialogs}
    </SettingsDialogContext.Provider>
  )
}

/** Both tabs stay mounted, so each keeps its unsaved changes while the other is on screen. */
// eslint-disable-next-line lingui/no-unlocalized-strings -- Tailwind classes, not UI text
const PANEL = "mt-0 h-full data-[state=inactive]:hidden"

/** Every switch inside uses the step colour and the kit's 36×20 size. */
const SWITCH_ACCENT = cn(
  "[&_button[role=switch]]:h-5 [&_button[role=switch]]:w-9 [&_button[role=switch][data-state=checked]]:bg-(--sd-accent)",
  "[&_button[role=switch]>span]:size-4 [&_button[role=switch][data-state=checked]>span]:translate-x-4",
)

/**
 * 616px body that scrolls inside. Moving between levels swaps the content in place with a
 * short fade (the size never animates), starts the new level at the top and brings the
 * options list back where it was left.
 */
function DialogBody({ tab, optionsTab, children }: { tab: string; optionsTab: string | null; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  const optionsScroll = useRef(0)
  const previous = useRef(tab)

  useLayoutEffect(() => {
    const element = ref.current
    if (!element || previous.current === tab) return
    if (previous.current === optionsTab) optionsScroll.current = element.scrollTop
    element.scrollTop = tab === optionsTab ? optionsScroll.current : 0
    previous.current = tab
    // eslint-disable-next-line lingui/no-unlocalized-strings -- media query, not UI copy
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
    if (!reduce && typeof element.animate === "function") {
      element.firstElementChild?.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 150, easing: "ease-out" })
    }
  }, [tab, optionsTab])

  return (
    <div
      ref={ref}
      data-settings-body=""
      className="min-h-0 flex-1 overflow-y-auto px-8 py-6 [scrollbar-gutter:stable] [scrollbar-width:thin]"
    >
      <div className="h-full">{children}</div>
    </div>
  )
}
