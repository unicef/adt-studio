import type { MessageDescriptor } from "@lingui/core"
import { msg } from "@lingui/core/macro"

/** The name of a background task, by kind. */
export const TASK_KIND_LABELS: Record<string, MessageDescriptor> = {
  "package-adt": msg`Packaging`,
  "image-generate": msg`Image Generation`,
  "re-render": msg`Re-render`,
  "ai-edit": msg`AI Edit`,
  "prepare-export": msg`Export`,
  "transcribe-timestamps": msg`Timestamps`,
  "book-summary": msg`Book Summary`,
  "book-outline": msg`Book Outline`,
  "font-assignment": msg`Font Analysis`,
  "layout-mirror": msg`Layout Mirroring`,
  "generate-activity": msg`Activity Generation`,
  "translation-evaluation": msg`Translation Review`,
}
