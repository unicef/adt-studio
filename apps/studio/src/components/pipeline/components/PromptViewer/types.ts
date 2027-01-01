import type { PromptRevision } from "@adt/types"
import type { PromptTask } from "@/api/client"
import type { ModelGroup } from "../ModelSelect"

export interface PromptViewerBaseProps {
  /** Prompt template name to fetch (e.g. "page_sectioning") */
  promptName: string
  /** Book label for book-scoped prompt overrides */
  bookLabel?: string
  /**
   * SPEC-0011 D: this draft's last Save or Reset was not settled (refused,
   * unknown, or saved while the book's prompt files changed) with `message`. The editor shows it with "Review latest"; the draft and its
   * revision stay until the user explicitly keeps the draft after review.
   */
  conflict?: { message: string } | null
  /**
   * The user reviewed the latest saved prompt and chose to keep `draft` (the
   * exact draft shown): its next Save or Reset uses `revision`, the revision of
   * the latest text that was displayed, and `acceptLegacyChanges` when that
   * review showed outside changes of the book's prompt files. Nothing is written.
   */
  onConflictReviewed?: (draft: PromptDraft, revision: PromptRevision, acceptLegacyChanges: boolean) => void
  /** A Reset of the displayed parent draft was not settled, with `message`. */
  onRevisionConflict?: (draft: PromptDraft, message: string) => void
  /** Human-readable title */
  title: string
  /** Short description shown above the prompt */
  description: string
  /** Draft content owned by the parent so tab remounts keep pending edits. */
  draft?: PromptDraft | null
  /**
   * Called when the user edits the prompt content (null = reverted to original).
   * `revision` (SPEC-0011 D) is the revision the draft was loaded with, where
   * the read carried one: kept for the draft's lifetime, never refreshed from a
   * later read, so a Save of that draft cannot overwrite a newer state.
   */
  onContentChange?: (content: string | null, modelId: string | null, revision?: PromptRevision) => void
  /** Current max retries value (as string for input binding) */
  maxRetries?: string
  /** Called when the user changes the retries value */
  onMaxRetriesChange?: (value: string) => void
  /** Placeholder for the model input */
  modelPlaceholder?: string
  /** Model groups for the dropdown. Defaults to LLM_MODEL_GROUPS. */
  modelGroups?: ModelGroup[]
  /** Whether to fetch the prompt (set false to defer loading) */
  enabled?: boolean
  /** When true, the prompt is shown as a read-only preview (no editing). */
  readOnly?: boolean
  /**
   * Opt-in (book editors only): read the prompt this task executes from the
   * API, with `model` as the unsaved model field (empty: inherit), and target
   * drafts, Save, Versions and Reset at the model the task requests. With
   * `hideModel`, `model` is the owning task's unsaved model field (read only);
   * without `model` no draft model is sent and the persisted config is read.
   */
  task?: PromptTask
  /**
   * With `task="visual_review"`: the render strategy context whose review is
   * read (a mapped section type, or empty for the default strategy), instead
   * of reading `promptName` as the top-level review prompt.
   */
  reviewContext?: string
  /** With `reviewContext`: the Settings' unsaved default render strategy, as Save writes it. */
  draftDefaultStrategy?: string
}

export type PromptViewerProps =
  | (PromptViewerBaseProps & { hideModel: true; model?: string; onModelChange?: never })
  | (PromptViewerBaseProps & { hideModel?: false; model: string; onModelChange: (model: string) => void })

export interface PromptDraft {
  content: string
  modelId: string | null
  /** SPEC-0011 D: the revision this draft was loaded with (absent: the read had none). */
  revision?: PromptRevision
  /**
   * SPEC-0011 D: the user reviewed the outside changes of the read `revision`
   * is from and kept this exact draft: its next Save accepts them. Set only by
   * that explicit Keep; any newer typing, model or revision makes a new draft
   * object without it (see `toPromptDraft`), and a Save that is not settled drops it.
   */
  acceptLegacyChanges?: true
}

export function toPromptDraft(content: string | null, modelId: string | null, revision?: PromptRevision): PromptDraft | null {
  return content == null ? null : revision === undefined ? { content, modelId } : { content, modelId, revision }
}
