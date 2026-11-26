import { useId } from "react"
import { Trans, useLingui } from "@lingui/react/macro"
import { SegmentedTabs } from "@/components/app/screens/pipeline/shared/SegmentedTabs"
import { Rail } from "./Rail"
import { RailShell } from "./RailShell"
import { StageRailLoading } from "./StageRail"

/** Storyboard's rail while the app boots (lab `railview` a/b): the same shell, head tabs, search and filter line. */
export function StoryboardRailBoot({ label, hex, ratio }: { label: string; hex: string; ratio: number }) {
  const { t } = useLingui()
  const idBase = useId()
  return (
    <RailShell hex={hex}>
      <Rail
        form="shell"
        label={label}
        slug="storyboard"
        title={t`Pages`}
        hex={hex}
        entries={null}
        selectedKey={null}
        onSelect={() => {}}
        ratio={ratio}
        storyboard
        tabs={
          <SegmentedTabs
            idBase={idBase}
            label={t`Left panel`}
            value="pages"
            onChange={() => {}}
            tabs={[
              {
                value: "pages",
                label: (
                  <>
                    <Trans>Pages</Trans>
                    <span aria-hidden className="inline-block h-2.5 w-3.5 rounded bg-muted-foreground/20" />
                  </>
                ),
              },
              { value: "layers", label: <Trans>Layers</Trans> },
            ]}
          />
        }
      />
    </RailShell>
  )
}

/** A stage's rail while the app boots (lab `railview` a/b). */
export function StageRailBoot({ label, slug, hex, ratio }: { label: string; slug: string; hex: string; ratio: number }) {
  return (
    <RailShell hex={hex}>
      <StageRailLoading label={label} slug={slug} hex={hex} ratio={ratio} />
    </RailShell>
  )
}
