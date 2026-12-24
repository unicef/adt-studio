import type { ReactNode } from "react"
import { Trans, useLingui } from "@lingui/react/macro"
import { TabsList, TabsTrigger } from "@/components/ui/tabs"

function Tab({ value, dirty, children }: { value: string; dirty: boolean; children: ReactNode }) {
  const { t } = useLingui()
  return (
    <TabsTrigger
      value={value}
      className="h-full gap-2 rounded-none border-b-2 border-transparent px-0.5 text-[14px] text-muted-foreground ring-offset-0 hover:text-foreground focus-visible:ring-(--sd-accent) focus-visible:ring-inset data-[state=active]:border-(--sd-accent) data-[state=active]:bg-transparent data-[state=active]:shadow-none"
    >
      {children}
      {dirty && <span role="img" aria-label={t`Unsaved changes`} className="size-1.5 rounded-full bg-(--sd-accent)" />}
    </TabsTrigger>
  )
}

/** The window's two tabs: the start page's choices, and everything the step's Settings had before. */
export function SettingsTabs({ onlyInstruction, choicesDirty, settingsDirty }: { onlyInstruction: boolean; choicesDirty: boolean; settingsDirty: boolean }) {
  return (
    <TabsList className="flex h-11 w-full shrink-0 justify-start gap-6 rounded-none border-b bg-transparent px-8 py-0">
      <Tab value="choices" dirty={choicesDirty}>
        <Trans>Main choices</Trans>
      </Tab>
      <Tab value="settings" dirty={settingsDirty}>
        {onlyInstruction ? <Trans>AI instruction</Trans> : <Trans>More settings</Trans>}
      </Tab>
    </TabsList>
  )
}
