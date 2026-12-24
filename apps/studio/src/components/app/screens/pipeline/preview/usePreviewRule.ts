import { useLingui } from "@lingui/react/macro"
import { useExportRule, type ExportBlock } from "@/components/app/screens/pipeline/export/useExportRule"

export interface PreviewRule {
  /** Why there is nothing to preview. Null too while the pages load: see `isPending`. */
  block: ExportBlock | null
  isPending: boolean
  /** The block in words. */
  reason: string
}

/** develop's rule: the preview opens from one built page on, whatever the Storyboard's state, unless every page is pruned. */
export function usePreviewRule(label: string): PreviewRule {
  const { t } = useLingui()
  const { block, isPending } = useExportRule(label)
  return {
    block,
    isPending,
    reason: block === "all-pruned" ? t`Every page is pruned, so there is nothing to show yet.` : t`Available once one page is built`,
  }
}
