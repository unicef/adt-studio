import { CHECKLIST_TAB, ValidationSettingsPanel } from "./settings/ValidationSettingsPanel"

/** The reviewer checklist editor on its own (see `settings/ChecklistLevel.tsx`). */
export function ReviewerChecklistSettingsTab({ label }: { label: string }) {
  return <ValidationSettingsPanel label={label} tab={CHECKLIST_TAB} />
}
