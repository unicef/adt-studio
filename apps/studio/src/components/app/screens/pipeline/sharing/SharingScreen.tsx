import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react"
import { Globe } from "lucide-react"
import { Trans, useLingui } from "@lingui/react/macro"
import { useChromeRoot } from "@/components/app/lab/chrome"
import { TopBar } from "@/components/app/screens/pipeline/chrome/PipelineChrome"
import { tabPanelProps } from "@/components/app/screens/pipeline/shared/SegmentedTabs"
import { useDockMinimized } from "@/components/app/screens/pipeline/shared/workspacePrefs"
import { STEP_CARD } from "@/components/app/screens/pipeline/steps/shared/stepCard"
import { useSharingDashboardData } from "@/components/pipeline/stages/publish/dashboard/dashboard-data"
import { useFeedbackWorkspace } from "@/components/pipeline/stages/publish/dashboard/use-feedback-workspace"
import { RevokeDialog } from "@/components/pipeline/stages/publish/RevokeDialog"
import { cn } from "@/lib/utils"
import { CommentsTab } from "./comments/CommentsTab"
import { ConnectPanel } from "./link/ConnectPanel"
import { LinkSettingsDialog, type LinkSettingsAt } from "./link/LinkSettingsDialog"
import { Handout, LivePanel, ServiceOutdated, serviceNote } from "./link/LivePanel"
import { OffPanel } from "./link/OffPanel"
import { Block } from "./link/parts"
import { ReaderView } from "./link/ReaderView"
import { FailedPanel, RunPanel } from "./link/RunPanel"
import { SetupPanel } from "./link/SetupPanel"
import { SharingLinkLayout } from "./link/SharingLinkLayout"
import { LoadingPanel, TroublePanel } from "./link/WaitPanels"
import { ReadersList } from "./readers/ReadersTab"
import { LinkActions, SHARING_TABS_ID, SharingHeader, SharingTabs, StatePill } from "./SharingHeader"
import { SHARING_HEX, type SharingTab } from "./sharingStage"
import { useFocusBack } from "./useFocusBack"
import { useSharingScreen, type SharingScreenState } from "./useSharingScreen"

/** The book page's inks: the colour as text on the book's own paper, and with the theme. */
// eslint-disable-next-line lingui/no-unlocalized-strings -- CSS, not UI text
const INKS = { "--step-ink-on-paper": "color-mix(in oklab, var(--chrome-hex) 80%, black)" }

/**
 * Sharing, inside the book: a link for readers, what they wrote and who joined. Opened from Share in the book's bar.
 * What it knows and does is in `useSharingScreen`; this places it.
 */
export function SharingScreen({ label, tab, onTab }: { label: string; tab: SharingTab; onTab: (tab: SharingTab) => void }) {
  const { t } = useLingui()
  const chrome = useChromeRoot(SHARING_HEX)
  const [dockMinimized] = useDockMinimized()
  const screen = useSharingScreen(label)
  const root = useRef<HTMLDivElement>(null)
  useFocusOnView(root, screen.view)
  return (
    <div {...chrome} data-step-card className="flex h-full w-full flex-col overflow-hidden bg-background text-foreground">
      <TopBar tone={{ hex: SHARING_HEX, stage: true }} location={{ icon: Globe, hex: SHARING_HEX, area: t`Sharing` }} />
      <div data-chrome="row" className="relative flex min-h-0 flex-1">
        <main id="pipeline-canvas" tabIndex={-1} aria-label={t`Sharing`} className="flex min-h-0 min-w-0 flex-1 flex-col outline-none">
          <div data-chrome="center" className="flex min-h-0 flex-1 flex-col" style={{ viewTransitionName: "step-center" }}>
            <div
              ref={root}
              data-step-card=""
              data-sharing-view={screen.view}
              style={{ "--dock-room": `${dockMinimized ? 28 : 78}px`, ...INKS } as CSSProperties}
              className={cn("flex min-h-0 flex-1 flex-col [--step-ink:var(--step-ink-on-paper)] dark:[--step-ink:color-mix(in_oklab,var(--chrome-hex)_62%,white)]", STEP_CARD)}
            >
              {screen.hasLink ? (
                <WithLink screen={screen} tab={tab} onTab={onTab} />
              ) : (
                <>
                  <SharingHeader />
                  <div className="min-h-0 flex-1">
                    <LinkView screen={screen}>
                      <BeforeLink screen={screen} />
                    </LinkView>
                  </div>
                </>
              )}
            </div>
          </div>
        </main>
      </div>
    </div>
  )
}

/** The controls column while there is no link. */
function BeforeLink({ screen }: { screen: SharingScreenState }) {
  switch (screen.view) {
    case "loading":
      return <LoadingPanel />
    case "check-failed":
    case "link-missing":
      return <TroublePanel screen={screen} />
    case "not-connected":
      return <ConnectPanel />
    case "running":
      return <RunPanel run={screen.run} title={screen.title} fromVersion={null} elapsedMs={screen.elapsedMs} />
    case "failed":
      return <FailedPanel run={screen.run} title={screen.title} fromVersion={null} hasLink={false} />
    default: {
      const service = serviceNote(screen)
      return (
        <>
          {(service || screen.serviceOutdated) && <Block className="mb-4">{service ?? <ServiceOutdated />}</Block>}
          <SetupPanel screen={screen} />
        </>
      )
    }
  }
}

/** Everything around a link that exists: it asks for the comments and the readers. */
function WithLink({ screen, tab, onTab }: { screen: SharingScreenState; tab: SharingTab; onTab: (tab: SharingTab) => void }) {
  const { link, view, run, title } = screen
  const data = useSharingDashboardData(screen.label, link)
  const ws = useFeedbackWorkspace(data, "page")
  const [settings, setSettings] = useState<LinkSettingsAt | null>(null)
  const [stopping, setStopping] = useState(false)
  const actions = useRef<HTMLDivElement>(null)
  const { focusBack, openerGoes } = useFocusBack(settings !== null || stopping, actions)
  const closeSettings = useCallback(() => setSettings(null), [])
  const editEndDate = useCallback(() => {
    link.clearFailures()
    setSettings("end-date")
  }, [link])
  const stop = () => {
    link.clearFailures()
    setSettings(null)
    setStopping(true)
  }
  const comments = { waiting: ws.waitingNow, all: data.allThreads.length }
  const off = <OffPanel screen={screen} comments={comments} onSeeComments={() => onTab("comments")} />
  return (
    <>
      <SharingHeader>
        <StatePill access={link.access} />
        <SharingTabs
          tab={tab}
          onTab={onTab}
          counts={{ comments: data.status === "ready" ? comments.waiting : undefined, readers: data.readersStatus === "ready" ? data.readers.length : undefined }}
        />
        <LinkActions
          ref={actions}
          link={link}
          onSettings={() => {
            link.clearFailures()
            setSettings("top")
          }}
          onStop={stop}
        />
      </SharingHeader>
      <div {...tabPanelProps(SHARING_TABS_ID, tab)} tabIndex={undefined} className="min-h-0 flex-1">
        {tab === "link" ? (
          <LinkView screen={screen}>
            {view === "running" ? (
              <RunPanel run={run} title={title} fromVersion={run.kind === "update" ? link.liveVersion : null} elapsedMs={screen.elapsedMs} />
            ) : view === "failed" ? (
              <FailedPanel run={run} title={title} fromVersion={link.liveVersion} hasLink />
            ) : link.access === "open" ? (
              <LivePanel screen={screen} onEndDate={editEndDate} />
            ) : (
              off
            )}
          </LinkView>
        ) : tab === "comments" ? (
          <CommentsTab label={screen.label} data={data} ws={ws} />
        ) : (
          <SharingLinkLayout
            reader={<ReadersList readers={data.readers} status={data.readersStatus} comments={link.comments} />}
            controls={
              link.access === "open" ? (
                <div className="flex flex-col">
                  <Handout link={link} onEndDate={editEndDate} />
                </div>
              ) : (
                off
              )
            }
          />
        )}
      </div>
      <LinkSettingsDialog link={link} at={settings} onClose={closeSettings} onStop={stop} onCloseAutoFocus={focusBack} />
      <RevokeDialog
        open={stopping}
        onOpenChange={setStopping}
        onConfirm={() =>
          link.revoke(() => {
            openerGoes()
            setStopping(false)
          })
        }
        isPending={link.revoking}
        errorMessage={link.revokeError}
        onCloseAutoFocus={focusBack}
      />
    </>
  )
}

/** The reader's view beside what the state asks for. */
function LinkView({ screen, children }: { screen: SharingScreenState; children: ReactNode }) {
  const { view, link, form, hasLink, title, label } = screen
  const off = hasLink && link.access !== "open"
  const waiting = view === "loading" || view === "not-connected" || view === "check-failed" || view === "link-missing"
  const url = hasLink ? link.url : ""
  return (
    <SharingLinkLayout
      reader={
        <ReaderView
          book={{ label, title }}
          mode={waiting ? "waiting" : off ? "off" : "gate"}
          url={url}
          open={hasLink && !off && url !== ""}
          asksCode={hasLink ? link.hasAccessCode : form.access === "code"}
          comments={hasLink ? link.comments : form.comments}
          address={
            view === "not-connected" ? (
              <Trans>Readers will see this once an account is connected</Trans>
            ) : view === "check-failed" || view === "link-missing" ? (
              <Trans>This comes back once the Studio can check the book</Trans>
            ) : view === "loading" ? null : (
              <Trans>Your link appears here once the book is shared</Trans>
            )
          }
        />
      }
      controls={children}
    />
  )
}

/** A view that replaces the button that led to it takes the keyboard: never back to the top of the window. */
function useFocusOnView(root: React.RefObject<HTMLElement | null>, view: SharingScreenState["view"]) {
  const before = useRef(view)
  useEffect(() => {
    const from = before.current
    before.current = view
    if (from === view || from === "loading") return
    const at = document.activeElement
    if (at && at !== document.body) return
    const box = root.current
    // eslint-disable-next-line lingui/no-unlocalized-strings -- selectors, not UI text
    const title = ["[data-panel-title]", "[role=tab][aria-selected=true]", "[data-screen-title]"].map((at) => box?.querySelector<HTMLElement>(at)).find(Boolean)
    title?.focus()
  }, [root, view])
}
