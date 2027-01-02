import type { PromptTask } from "@/api/client"
import type { ModelGroup } from "../ModelSelect"

export interface PromptViewerBaseProps {
  /** Prompt template name to fetch (e.g. "page_sectioning") */
  promptName: string
  /** Book label for book-scoped prompt overrides */
  bookLabel?: string
  /** Human-readable title */
  title: string
  /** Short description shown above the prompt */
  description: string
  /** Draft content owned by the parent so tab remounts keep pending edits. */
  draft?: PromptDraft | null
  /** Called when the user edits the prompt content (null = reverted to original) */
  onContentChange?: (content: string | null, modelId: string | null) => void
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
   * "dialog": the step settings dialog layout (model bar on top, the editor fills the rest).
   * Title, description and Reset move to the dialog's header and footer.
   */
  variant?: "page" | "dialog"
  /** Dialog layout: the model select can't be changed (it follows another instruction's model). */
  modelReadOnly?: boolean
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
}

export function toPromptDraft(content: string | null, modelId: string | null): PromptDraft | null {
  return content == null ? null : { content, modelId }
}
