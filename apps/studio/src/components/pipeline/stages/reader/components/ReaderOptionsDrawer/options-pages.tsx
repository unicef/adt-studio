import { useState, type ReactNode } from "react"
import { Trans, useLingui } from "@lingui/react/macro"
import { Lock, Paintbrush, PanelsTopLeft, Puzzle, Sparkles, Type } from "lucide-react"
import type { ReaderColorMode, ReaderUiDraft } from "../../hooks/use-reader-ui-draft"
import { READER_TOKEN_GROUPS } from "../../lib/token-groups"
import { ColorControls } from "../ColorControls"
import { FeatureControls } from "../FeatureControls"
import { LayoutControls } from "../LayoutControls"
import { ThemePresetGrid } from "../PresetGrids"
import { ShapeControls } from "../ShapeControls"
import { IconSizeField, TextSizeField } from "../SizeControls"
import { ToolbarOrderField } from "../ToolbarOrderField"

export type OptionsPageId = "theme" | "colours" | "shape" | "layout" | "tools" | "permissions"

export interface OptionsPage {
  id: OptionsPageId
  icon: ReactNode
  title: string
  description: string
}

const icon = "h-4 w-4"

export function useOptionsPages(): OptionsPage[] {
  const { t } = useLingui()
  return [
    { id: "theme", icon: <Sparkles className={icon} />, title: t`Theme`, description: t`Pick a ready-made look.` },
    { id: "colours", icon: <Paintbrush className={icon} />, title: t`Colours`, description: t`Change the main colours.` },
    { id: "shape", icon: <Type className={icon} />, title: t`Text and icons`, description: t`Font, text and icon size, and corners.` },
    { id: "layout", icon: <PanelsTopLeft className={icon} />, title: t`Toolbar and panels`, description: t`Button order and where they sit. You can also drag them on the preview.` },
    { id: "tools", icon: <Puzzle className={icon} />, title: t`Reader tools`, description: t`Show or hide tools like the glossary.` },
    { id: "permissions", icon: <Lock className={icon} />, title: t`What readers can change`, description: t`Settings readers may adjust themselves.` },
  ]
}

const MAIN_COLOUR_GROUPS = [READER_TOKEN_GROUPS[0].id]

function ColoursPage({ draft, colorMode, onColorModeChange }: { draft: ReaderUiDraft; colorMode: ReaderColorMode; onColorModeChange: (mode: ReaderColorMode) => void }) {
  const [all, setAll] = useState(false)
  return (
    <div className="flex flex-col gap-3">
      <ColorControls draft={draft} groups={all ? undefined : MAIN_COLOUR_GROUPS} selectedMode={colorMode} onModeChange={onColorModeChange} />
      <button type="button" onClick={() => setAll((value) => !value)} aria-expanded={all} className="self-start text-xs font-medium text-purple-700 hover:underline">
        {all ? <Trans>Fewer colours</Trans> : <Trans>More colours</Trans>}
      </button>
    </div>
  )
}

export function OptionsPageContent({
  page,
  draft,
  colorMode,
  onColorModeChange,
}: {
  page: OptionsPageId
  draft: ReaderUiDraft
  colorMode: ReaderColorMode
  onColorModeChange: (mode: ReaderColorMode) => void
}) {
  switch (page) {
    case "theme":
      return <ThemePresetGrid draft={draft} columns={2} />
    case "colours":
      return <ColoursPage draft={draft} colorMode={colorMode} onColorModeChange={onColorModeChange} />
    case "shape":
      return (
        <div className="flex flex-col gap-4">
          <ShapeControls draft={draft} part="font" />
          <TextSizeField draft={draft} />
          <IconSizeField draft={draft} />
          <ShapeControls draft={draft} part="radius" />
        </div>
      )
    case "layout":
      return (
        <div className="flex flex-col gap-4">
          <ToolbarOrderField draft={draft} />
          <LayoutControls draft={draft} />
        </div>
      )
    case "tools":
      return <FeatureControls draft={draft} part="shown" />
    case "permissions":
      return <FeatureControls draft={draft} part="customizable" />
  }
}
