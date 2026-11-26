import { msg } from "@lingui/core/macro"
import type { MessageDescriptor } from "@lingui/core"

/**
 * Settings tab names of Extract and Sectioning in plain words (extract-sectioning design §2.7), lab `setupux` a/b.
 * `ai: true` tabs go under the group heading **AI instructions (advanced)**. Tab keys never change.
 */
export const PLAIN_TABS: Record<string, Record<string, { label: MessageDescriptor; ai?: boolean }>> = {
  extract: {
    general: { label: msg`Pictures` },
    "metadata-prompt": { label: msg`Book details`, ai: true },
    "meaningfulness-prompt": { label: msg`Which pictures matter`, ai: true },
    "cropping-prompt": { label: msg`Trimming pictures`, ai: true },
    "segmentation-prompt": { label: msg`Separating pictures`, ai: true },
  },
  sectioning: {
    "section-types": { label: msg`Kinds of parts` },
    "sectioning-prompt": { label: msg`Splitting`, ai: true },
    "refinement-prompt": { label: msg`Checking the split`, ai: true },
    "container-types": { label: msg`Kinds of blocks`, ai: true },
    "text-types": { label: msg`Kinds of text`, ai: true },
  },
}
