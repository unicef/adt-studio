import { useLingui } from "@lingui/react/macro"
import {
  suggestedTypesFor,
  useActivityTypeDescription,
  useActivityTypeLabel,
  type ActivityReviewItem,
} from "./activity-labels"

/** `type: null` is "Not an activity". */
export interface ActivityTypeChoice { type: string | null; label: string; description: string }

/**
 * The types one page can be given, in groups and filtered by what was typed: "Not an activity" on its own, types that
 * fit the controls found, then every other type. A page whose type is accepted but fails its checks offers
 * "Keep {type}" first. Suggestions are marked by their group, never preselected (#1155).
 */
export function useActivityTypeChoices({ item, options, keepType, query }: {
  item: ActivityReviewItem
  options: string[]
  keepType?: string
  query: string
}) {
  const { t } = useLingui()
  const typeLabel = useActivityTypeLabel()
  const typeDescription = useActivityTypeDescription()
  const needle = query.trim().toLocaleLowerCase()
  const matches = ({ label, description }: Omit<ActivityTypeChoice, "type">) => !needle
    || label.toLocaleLowerCase().includes(needle)
    || description.toLocaleLowerCase().includes(needle)
  const choice = (type: string): ActivityTypeChoice => ({ type, label: typeLabel(type), description: typeDescription(type) })

  const fitting = suggestedTypesFor(item.controls).filter((type) => options.includes(type) && type !== keepType)
  const rest = options.filter((type) => !fitting.includes(type) && type !== keepType)
  const keepChoice: ActivityTypeChoice[] = keepType
    ? [{ type: keepType, label: t`Keep ${typeLabel(keepType)}`, description: t`Import it with this type. The accessibility problems stay as they are.` }]
    : []
  const notActivityChoice: ActivityTypeChoice = {
    type: null,
    label: t`Not an activity`,
    description: t`Keep it as reading content. Its controls stay as they are.`,
  }

  // The kept type is left out of the lists below, so its own label and description are matched here too.
  const keep = keepChoice.filter((entry) => matches(entry) || (keepType && matches(choice(keepType))))
  const notActivity = [notActivityChoice].filter(matches)
  const suggested = fitting.map(choice).filter(matches)
  const others = rest.map(choice).filter(matches)
  return {
    keep,
    notActivity,
    suggested,
    others,
    hasSuggestions: fitting.length > 0,
    empty: keep.length + notActivity.length + suggested.length + others.length === 0,
  }
}
