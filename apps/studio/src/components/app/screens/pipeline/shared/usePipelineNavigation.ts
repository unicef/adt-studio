import { useMemo } from "react"
import { useNavigate, useRouter } from "@tanstack/react-router"
import { getVariant } from "@/components/app/lab/variants"
import { openBookSettingsSurface } from "@/components/app/screens/pipeline/book-settings/bookSettingsSurface"
import { DEFAULT_BOOK_SETTINGS_SECTION } from "@/components/app/screens/pipeline/book-settings/sections"
import { isStepSettingsSlug } from "@/components/app/screens/pipeline/settings/slugs"
import { firstSettingsTab } from "@/components/app/screens/pipeline/settings/choices/choiceKeys"
import { defaultDialogTab, isDialogTab } from "@/components/app/screens/pipeline/settings/StepSettingsDialog/stepLevels"
import { stepSearchOf, validateStepSettingsSearch } from "@/components/app/screens/pipeline/settings/StepSettingsDialog/settingsSearch"
import { isDockSlug } from "./plugins"
import { skipEntryGateOnce } from "./entryGate"
import { switchStage } from "./stageSwitch"
import { openPreviewSurface } from "@/components/app/screens/pipeline/preview/surfaces/previewSurface"

export interface PipelineNavigation {
  openWorkspace: () => void
  openPage: (pageId: string) => void
  openStep: (slug: string) => void
  openStepSettings: (slug: string) => void
  openSettingsTab: (slug: string, tab: string, anchor?: string) => void
  openPreview: (sectionId: string | null) => void
  openPreviewHref: (href: string) => void
  openBookInfo: () => void
  openBookSettings: (section: string, anchor?: string) => void
}

/** The search keys that belong to the stage on screen (its open page, selection, scope and filter). */
const STAGE_VIEW_KEYS = ["page", "sel", "scope", "filter"] as const

/** The search a stage opens with: the stage view keys of the stage being left go; the rest (`lang`, lab flags) stays. */
export function leaveStageSearch(previous: Record<string, unknown>): Record<string, unknown> {
  const next = { ...previous }
  for (const key of STAGE_VIEW_KEYS) delete next[key]
  return next
}

export function usePipelineNavigation(label: string): PipelineNavigation {
  const navigate = useNavigate()
  const router = useRouter()

  return useMemo(() => {
    const openWorkspace = () => {
      // Leaving a stage for the storyboard cross-fades like any stage change; other closes just navigate.
      const fromStage = isDockSlug(router.state.location?.pathname?.split("/")[3] ?? "")
      const go = (to: () => Promise<unknown>) => (fromStage ? switchStage(to) : void to())
      if (getVariant("return") !== "current") {
        const page = (router.state.location.search as { page?: unknown }).page
        if (typeof page === "string" && page) {
          go(() => navigate({ to: "/pipeline/$label/pages/$pageId", params: { label, pageId: page } }))
          return
        }
      }
      skipEntryGateOnce()
      go(() => navigate({ to: "/pipeline/$label", params: { label } }))
    }

    // A stage opens on its main view: the page, selection, scope and filter of the stage being left are
    // dropped. A link that means a page (Glossary's "Page N", a failed page) navigates with its own `page`.
    const openStep = (slug: string) => {
      if (!isDockSlug(slug)) return
      const from = router.state.location?.pathname?.split("/")[3] ?? null
      switchStage(() => navigate({ to: "/pipeline/$label/$step", params: { label, step: slug }, search: leaveStageSearch }), { from, to: slug })
    }

    const openBookSettings = (section: string, anchor?: string) => {
      openBookSettingsSurface(router, section, anchor)
    }

    // Every step's settings, the storyboard's included, open as a dialog over that step.
    // Tabs that are now rows of the options level open the options level.
    const openSettingsTab = (slug: string, tab: string, anchor?: string) => {
      if (!isStepSettingsSlug(slug)) return
      void navigate({
        to: "/pipeline/$label/$step/settings/$tab",
        params: { label, step: slug, tab: isDialogTab(slug, tab) ? tab : defaultDialogTab(slug) },
        search: (previous: Record<string, unknown>) => stepSearchOf(validateStepSettingsSearch(previous)),
        hash: anchor,
      })
    }

    return {
      openWorkspace,
      openStep,
      openSettingsTab,
      openBookSettings,

      // Replaces rather than pushes: the arrow keys walk the rail one page at a
      // time, and a history entry per keypress would bury whatever came before.
      openPage: (pageId: string) => {
        void navigate({
          to: "/pipeline/$label/pages/$pageId",
          params: { label, pageId },
          replace: true,
        })
      },

      openStepSettings: (slug: string) => {
        if (!isStepSettingsSlug(slug)) {
          openStep(slug)
          return
        }
        openSettingsTab(slug, firstSettingsTab(label, slug, defaultDialogTab(slug)))
      },

      openPreview: (sectionId: string | null) => {
        openPreviewSurface(router, { sectionId, href: null })
      },
      openPreviewHref: (href: string) => {
        openPreviewSurface(router, { sectionId: null, href })
      },

      openBookInfo: () => {
        openBookSettings(DEFAULT_BOOK_SETTINGS_SECTION)
      },
    }
  }, [navigate, router, label])
}
