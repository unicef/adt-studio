import { createContext, useContext, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { hasPickedChrome } from "@/components/app/screens/pipeline/steps/shared/stepCard"
import { createPortal } from "react-dom"
import { useRouterState } from "@tanstack/react-router"
import { Trans, useLingui } from "@lingui/react/macro"
import { TitleBarControls } from "@/components/title-bar/title-bar-controls"
import { NO_DRAG_REGION } from "@/constants"
import { useChromeRoot } from "@/components/app/lab/chrome"
import { cn } from "@/lib/utils"
import { PluginDockPills as PluginDock } from "@/components/app/screens/pipeline/plugins/PluginDockPills"
import { STORYBOARD_HEX, findDockEntry, isDockSlug } from "@/components/app/screens/pipeline/shared/plugins"
import { usePipelineNavigation } from "@/components/app/screens/pipeline/shared/usePipelineNavigation"
import { usePipelineState } from "@/components/app/screens/pipeline/shared/usePipelineState"
import { SHARING_HEX } from "@/components/app/screens/pipeline/sharing/sharingStage"
import { useNewCommentAlerts } from "@/components/publication-feedback/use-new-comment-alerts"
import { useDockMinimized } from "@/components/app/screens/pipeline/shared/workspacePrefs"
import { DockHandle } from "./DockHandle"
import { WorkspaceTopBar } from "./WorkspaceTopBar"
import { BarLocation, type BarLocationData } from "./bar/BarLocation"
import { ExportWatcherProvider, useExportWatcherSetup } from "@/hooks/use-export-watcher"
import { BookSettingsHost } from "@/components/app/screens/pipeline/book-settings/BookSettingsDialog"
import { PartsWindowHost } from "@/components/app/screens/pipeline/parts/PartsWindow"
import { PreviewHost } from "@/components/app/screens/pipeline/preview/surfaces/PreviewHost"

export interface TopBarTone {
  hex: string
  stage?: boolean
}

interface Slots {
  left: HTMLElement | null
  center: HTMLElement | null
  right: HTMLElement | null
}

export interface BarSettings {
  label: string
  onOpen: () => void
}

interface ChromeHost {
  slots: Slots
  setTone: (tone: TopBarTone) => void
  settings: BarSettings | null
  setSettings: (settings: BarSettings | null) => void
}

const ChromeContext = createContext<ChromeHost | null>(null)

const DEFAULT_TONE: TopBarTone = { hex: STORYBOARD_HEX }

const leftClassName = "flex min-w-0 items-center gap-2"
const centerClassName = "flex min-w-0 flex-1 items-center justify-center gap-1.5"
const rightClassName = "flex items-center gap-1.5"
const enterClassName = "animate-in fade-in duration-200 ease-out motion-reduce:animate-none"

interface TopBarShellProps {
  tone: TopBarTone
  left?: ReactNode
  center?: ReactNode
  right?: ReactNode
}

function TopBarShell({ tone, left, center, right }: TopBarShellProps) {
  return (
    <header
      data-chrome="topbar"
      data-stage={tone.stage ? "" : undefined}
      className="drag-region relative flex h-13 shrink-0 items-center gap-3.5 border-b border-b-transparent! bg-card px-3.5"
    >
      <div className={leftClassName}>
        {left}
      </div>
      <div className={centerClassName}>
        {center}
      </div>
      <div style={NO_DRAG_REGION} className={rightClassName}>
        {right}
      </div>
      <TitleBarControls className="-my-px -mr-3.5 h-13" />
    </header>
  )
}

export interface TopBarProps {
  tone: TopBarTone
  left?: ReactNode
  center?: ReactNode
  right?: ReactNode
  location?: BarLocationData
  settings?: BarSettings
}

/** Whether this renders inside the pipeline chrome (its real top bar and dock are already on screen). */
export function useInChrome(): boolean {
  return useContext(ChromeContext) !== null
}

export function useBarSettings(): BarSettings | null {
  return useContext(ChromeContext)?.settings ?? null
}

export function TopBar({ tone, left, center, right, location, settings }: TopBarProps) {
  const host = useContext(ChromeContext)
  const setTone = host?.setTone
  const setSettings = host?.setSettings
  const openRef = useRef(settings?.onOpen)
  openRef.current = settings?.onOpen
  const settingsLabel = settings?.label
  // A stage change mounts the new stage's location while the old one is still there: it replaces it at once
  // (the slot shows only its newest child), with no second fade inside the stage cross-fade.
  const [replacing] = useState(() => (host?.slots.left?.childElementCount ?? 0) > 0)

  useLayoutEffect(() => {
    setTone?.({ hex: tone.hex, stage: tone.stage })
  }, [setTone, tone.hex, tone.stage])

  useLayoutEffect(() => {
    if (!setSettings) return
    setSettings(settingsLabel ? { label: settingsLabel, onOpen: () => openRef.current?.() } : null)
    return () => setSettings(null)
  }, [setSettings, settingsLabel])


  // The location never fades in: it is known from the path, so the boot frame draws it as the loaded bar does.
  const locationNode = location ? <BarLocation data={location} enter={false} /> : left

  if (!host) return <TopBarShell tone={tone} left={locationNode} center={center} right={right} />

  const fill = (node: ReactNode, target: HTMLElement | null, className: string, enter = !replacing) =>
    target && node ? createPortal(<div className={cn(className, enter && enterClassName)}>{node}</div>, target) : null

  return (
    <>
      {/* The location is a cut on a reload too, as the bar's other parts are (its wrapper used to fade it in). */}
      {fill(locationNode, host.slots.left, leftClassName, !replacing && !location)}
      {fill(center, host.slots.center, centerClassName)}
      {fill(right, host.slots.right, rightClassName)}
    </>
  )
}

function toneOfSection(section: string | undefined): TopBarTone {
  if (section === "sharing") return { hex: SHARING_HEX, stage: true }
  const entry = section && isDockSlug(section) ? findDockEntry(section) : undefined
  return entry ? { hex: entry.hex, stage: true } : DEFAULT_TONE
}

function bookSection(pathname: string): string | undefined {
  const parts = pathname.split("/").filter(Boolean)
  const index = parts.indexOf("pipeline")
  return index >= 0 ? parts[index + 2] : undefined
}

function PersistentDock({ label, section }: { label: string; section: string | undefined }) {
  const { t } = useLingui()
  const state = usePipelineState(label)
  const nav = usePipelineNavigation(label)
  const [minimized, setMinimized] = useDockMinimized()
  const onStoryboard = !section || section === "pages" || section === "storyboard"
  const empty = !state.hasSections || !state.hasRendering

  return (
    <nav aria-label={t`Step dock`} className="contents">
      <PluginDock
        bookLabel={label}
        foundations={state.foundations}
        plugins={state.plugins}
        activeSlug={section && isDockSlug(section) ? section : null}
        onOpenPlugin={nav.openStep}
        onStoryboard={onStoryboard}
        hint={onStoryboard && empty ? (state.hasSections ? <Trans>Plugins unlock once the storyboard is built</Trans> : <Trans>Plugins unlock once the sections exist</Trans>) : undefined}
        minimized={minimized}
        onMinimize={() => setMinimized(true)}
      />
      <DockHandle visible={minimized} onShow={() => setMinimized(false)} />
    </nav>
  )
}

/** `boot`: the chrome drawn while the book is still loading. It is replaced by the loaded one, so it opens no window. */
export function PipelineChrome({ label, boot = false, children }: { label: string; boot?: boolean; children: ReactNode }) {
  const [left, setLeft] = useState<HTMLElement | null>(null)
  const [center, setCenter] = useState<HTMLElement | null>(null)
  const [right, setRight] = useState<HTMLElement | null>(null)
  const [settings, setSettings] = useState<BarSettings | null>(null)
  const pathname = useRouterState({ select: (state) => state.location.pathname })
  const section = bookSection(pathname)
  // The stage colour from the path on the first frame (a reload, the boot chrome handing over to the loaded one):
  // Preview / Export are never drawn in the storyboard purple before the stage sets its own tone.
  const [tone, setTone] = useState<TopBarTone>(() => toneOfSection(section))
  const chrome = useChromeRoot(tone.hex)
  const exportWatcher = useExportWatcherSetup(label)
  useNewCommentAlerts(label)
  const host = useMemo<ChromeHost>(
    () => ({ slots: { left, center, right }, setTone, settings, setSettings }),
    [left, center, right, settings],
  )
  const slotRefs = { left: setLeft, center: setCenter, right: setRight }

  return (
    <ChromeContext.Provider value={host}>
    <ExportWatcherProvider value={exportWatcher}>
      <div className="flex h-full w-full flex-col overflow-hidden bg-background text-foreground">
        {/* Picked chrome: the top bar sits on the same white frame as the stage below it. */}
        <div {...chrome} data-step-card={(section != null && hasPickedChrome(section)) || undefined} className="shrink-0">
          <WorkspaceTopBar label={label} section={section} stage={tone.stage} slotRefs={slotRefs} />
        </div>
        <div className="relative min-h-0 flex-1">{children}</div>
        <PersistentDock label={label} section={section} />
        <PreviewHost label={label} />
        <BookSettingsHost label={label} />
        {!boot && <PartsWindowHost key={label} label={label} />}
      </div>
    </ExportWatcherProvider>
    </ChromeContext.Provider>
  )
}
