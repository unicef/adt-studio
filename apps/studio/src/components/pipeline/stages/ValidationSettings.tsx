import { ValidationSettingsPanel } from "@/components/validation/settings/ValidationSettingsPanel"

/**
 * Accessibility check settings. Both levels (options and the reviewer checklist) share one
 * draft, so moving between them keeps unsaved changes and Save writes them together.
 */
export function ValidationSettings({
  bookLabel,
  tab,
}: {
  bookLabel: string
  headerTarget?: HTMLDivElement | null
  tab?: string
}) {
  return <ValidationSettingsPanel label={bookLabel} tab={tab} />
}
