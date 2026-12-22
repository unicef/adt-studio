import { Trans, useLingui } from "@lingui/react/macro"
import type { ReaderColorMode, ReaderUiDraft } from "../../hooks/use-reader-ui-draft"
import { ColorModeSwitch, TokenRow } from "../ColorControls"
import type { InspectorField, InspectorSection } from "../inspector-fields"

export function SearchResults({
  draft,
  fields,
  query,
  colorMode,
  onColorModeChange,
}: {
  draft: ReaderUiDraft
  fields: InspectorField[]
  query: string
  colorMode: ReaderColorMode
  onColorModeChange: (mode: ReaderColorMode) => void
}) {
  const { t } = useLingui()
  const titles: Record<InspectorSection, string> = {
    theme: t`Theme`,
    layout: t`Layout`,
    features: t`Features`,
    colours: t`Colours`,
    shape: t`Shape and type`,
  }
  const sections = (["theme", "layout", "features", "colours", "shape"] as const)
    .map((section) => ({ section, items: fields.filter((field) => field.section === section) }))
    .filter((group) => group.items.length > 0)

  if (sections.length === 0) {
    return (
      <p className="px-4 py-8 text-center text-xs text-muted-foreground">
        <Trans>No settings match “{query}”.</Trans>
      </p>
    )
  }

  return (
    <div className="flex flex-col">
      {sections.map(({ section, items }) => (
        <section key={section} className="border-b px-4 py-3 last:border-b-0">
          <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
            {titles[section]}
          </h3>
          {section === "colours" ? (
            <div className="flex flex-col gap-2">
              <ColorModeSwitch mode={colorMode} onChange={onColorModeChange} />
              <div className="flex flex-col">
                {items.map((field) =>
                  field.token ? <TokenRow key={field.id} draft={draft} mode={colorMode} token={field.token} /> : null,
                )}
              </div>
            </div>
          ) : (
            <div className="flex flex-col gap-4">
              {items.map((field) => (
                <div key={field.id}>{field.render?.()}</div>
              ))}
            </div>
          )}
        </section>
      ))}
    </div>
  )
}
