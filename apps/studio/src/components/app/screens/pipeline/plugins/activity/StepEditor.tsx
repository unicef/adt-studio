import { useEffect, useRef, useState, type ReactNode } from "react"
import { plural } from "@lingui/core/macro"
import { Trans, useLingui } from "@lingui/react/macro"
import { ArrowDown, ArrowUp, ChevronRight, ImageIcon, Loader2, Plus, Sparkles, Trash2, TriangleAlert, X } from "lucide-react"
import type { ActivityImage, EditableActivity } from "@adt/types"
import type { ActivityStepEditor } from "@/components/pipeline/stages/storyboard/components/EditableActivityPanel"
import { ColorPicker } from "@/components/pipeline/stages/storyboard/components/style-editor/controls/ColorPicker"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { cn } from "@/lib/utils"

const labelClass = "text-[12px] font-medium text-muted-foreground"
const inputClass = "h-8 bg-card text-[12.5px] md:text-[12.5px]"
const textareaClass = "min-h-0 resize-none bg-card px-3 py-1.5 text-[12.5px] [field-sizing:content] md:text-[12.5px]"
const linkClass =
  "self-start rounded text-[12.5px] font-semibold text-[color-mix(in_srgb,var(--chrome-hex)_85%,var(--foreground))] underline-offset-2 hover:underline dark:text-[color-mix(in_srgb,var(--chrome-hex)_45%,var(--foreground))]"
const smallButtonClass = "grid size-6 shrink-0 place-items-center rounded-md text-muted-foreground transition-colors duration-150 hover:bg-muted hover:text-foreground disabled:pointer-events-none disabled:opacity-35 motion-reduce:transition-none"

type Step = EditableActivity["steps"][number]

/** The step's words in one line, with its blanks as lines. */
function stepSummary(step: Step): string {
  const text = "sentences" in step ? step.sentences.map((sentence) => sentence.text).join(" ") : (step.prompt?.text ?? ("tokens" in step ? step.tokens.map((token) => token.text).join("") : ""))
  return text.replace(/\[\[blank:[^\]]+\]\]/g, "___").replace(/\s+/g, " ").trim()
}

function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <span className="flex items-baseline justify-between gap-2">
        <span className={labelClass}>{label}</span>
        {hint && <span className="text-[11.5px] text-muted-foreground">{hint}</span>}
      </span>
      {children}
    </div>
  )
}

function Choices<T extends string | number>({ label, value, options, onChange }: { label: string; value: T; options: { value: T; label: string }[]; onChange: (value: T) => void }) {
  return (
    <Field label={label}>
      <div role="group" aria-label={label} className="flex rounded-lg bg-muted p-0.5">
        {options.map((option) => (
          <button
            key={option.value}
            type="button"
            aria-pressed={option.value === value}
            onClick={() => onChange(option.value)}
            className={cn("h-7 min-w-0 flex-1 rounded-md px-1 text-[12px] text-foreground/70 hover:text-foreground", option.value === value && "bg-card font-semibold text-foreground shadow-sm ring-1 ring-foreground/45 dark:bg-white/12")}
          >
            {option.label}
          </button>
        ))}
      </div>
    </Field>
  )
}

function TextAndStyle({ editor }: { editor: ActivityStepEditor }) {
  const { t } = useLingui()
  const { draft, accent } = editor
  return (
    <div className="flex flex-col gap-3 rounded-xl border bg-card p-3">
      <Field label={t`Title`}>
        <Input aria-label={t`Title`} value={draft.title?.text ?? ""} onChange={(event) => editor.setText("title", event.target.value)} className={inputClass} />
      </Field>
      <Field label={t`Instructions`}>
        <Textarea rows={1} aria-label={t`Instructions`} value={draft.instructions?.text ?? ""} onChange={(event) => editor.setText("instructions", event.target.value)} className={textareaClass} />
      </Field>
      {draft.kind === "fill-in-the-blank" && (
        <Field label={t`Word bank`}>
          <Textarea
            rows={1}
            aria-label={t`Word bank`}
            placeholder={t`Word bank — words to choose from, separated by commas (shown on every step)`}
            value={draft.wordBank?.text ?? ""}
            onChange={(event) => editor.setWordBank(event.target.value)}
            className={textareaClass}
          />
        </Field>
      )}
      <Field label={t`Accent color`} hint={accent.own ? undefined : t`From book`}>
        <span className="flex items-center gap-2">
          <ColorPicker value={accent.value} onChange={accent.change} align="start" opaqueOnly />
          <span className="min-w-0 flex-1 truncate text-[12px] text-muted-foreground">{accent.label}</span>
          {accent.own && (
            <button type="button" onClick={accent.reset} title={t`Reset to the book's accent`} className={linkClass}>
              <Trans>Reset</Trans>
            </button>
          )}
        </span>
      </Field>
      <Choices
        label={t`Image size`}
        value={draft.theme?.imageSize ?? "medium"}
        options={[
          { value: "small", label: t`Small` },
          { value: "medium", label: t`Medium` },
          { value: "large", label: t`Large` },
        ]}
        onChange={(imageSize) => editor.setTheme({ imageSize })}
      />
      {draft.kind === "multiple-choice" && (
        <Choices
          label={t`Option columns`}
          value={draft.theme?.optionColumns ?? 2}
          options={[1, 2, 3, 4].map((count) => ({ value: count, label: String(count) }))}
          onChange={(optionColumns) => editor.setTheme({ optionColumns })}
        />
      )}
    </div>
  )
}

function StepImage({ editor, index, image }: { editor: ActivityStepEditor; index: number; image: ActivityImage | undefined }) {
  if (!image)
    return (
      <button type="button" onClick={() => editor.pickImage(index)} className={cn(linkClass, "flex items-center gap-1.5")}>
        <ImageIcon aria-hidden className="size-3.5" />
        <Trans>Add image</Trans>
      </button>
    )
  return (
    <div className="flex items-center gap-3">
      <img src={editor.imageSrc(image)} alt={image.alt ?? ""} className="max-h-20 max-w-32 rounded-md border bg-white object-contain" />
      <span className="flex flex-col gap-1.5">
        <button type="button" onClick={() => editor.pickImage(index)} className={linkClass}>
          <Trans>Replace image</Trans>
        </button>
        <button type="button" onClick={() => editor.removeImage(index)} className="self-start rounded text-[12.5px] font-medium text-destructive underline-offset-2 hover:underline">
          <Trans>Remove image</Trans>
        </button>
      </span>
    </div>
  )
}

function StepFields({ editor, index, name }: { editor: ActivityStepEditor; index: number; name: string }) {
  const { t } = useLingui()
  const { draft } = editor
  const step = draft.steps[index]
  const number = index + 1
  return (
    <div className="flex flex-col gap-3 px-3 pb-3">
      {draft.kind === "fill-in-the-blank" ? (
        draft.steps[index].sentences.map((sentence, sentenceIndex) => (
          <Field key={sentenceIndex} label={t`Sentence`}>
            <Textarea rows={1} aria-label={t`Sentence with blank markers`} value={sentence.text} onChange={(event) => editor.setSentence(index, sentenceIndex, event.target.value)} className={textareaClass} />
          </Field>
        ))
      ) : (
        <Field label={draft.kind === "underline-text" ? t`Prompt (optional)` : t`Question`}>
          <Textarea
            rows={1}
            aria-label={draft.kind === "underline-text" ? t`Prompt (optional)` : t`Question`}
            value={draft.steps[index].prompt?.text ?? ""}
            onChange={(event) => editor.setPrompt(index, event.target.value)}
            className={textareaClass}
          />
        </Field>
      )}
      <StepImage editor={editor} index={index} image={step.image} />

      {draft.kind === "fill-in-the-blank" && draft.steps[index].blanks.length > 0 && (
        <Field label={draft.steps[index].blanks.length === 1 ? t`Answer` : t`Answers`} hint={t`Separate others with |`}>
          {draft.steps[index].blanks.map((blank) => (
            <Input
              key={blank.itemId}
              aria-label={t`Correct answer`}
              title={blank.itemId}
              value={blank.answers.join(" | ")}
              onChange={(event) => editor.setBlankAnswers(index, blank.itemId, event.target.value)}
              className={inputClass}
            />
          ))}
          {draft.steps[index].blanks.some((blank) => blank.answers.length === 0) && (
            <span className="flex items-center gap-1.5 text-[12px] font-medium">
              <span aria-hidden className="size-1.5 rounded-full bg-amber-500" />
              <Trans>No answer set</Trans>
            </span>
          )}
        </Field>
      )}

      {draft.kind === "multiple-choice" && (
        <Field label={t`Options`} hint={t`The dot marks the answer`}>
          {draft.steps[index].options.map((option, optionIndex) => (
            <div key={option.itemId} className="group/option flex items-center gap-2">
              <input
                type="radio"
                name={`${name}-${step.id}`}
                aria-label={t`Option ${optionIndex + 1} is the answer`}
                checked={option.correct}
                onChange={() => editor.markCorrect(index, optionIndex)}
                className="size-4 shrink-0 cursor-pointer accent-[var(--chrome-hex)]"
              />
              {option.image && <img src={editor.imageSrc(option.image)} alt={option.image.alt ?? ""} className="size-8 shrink-0 rounded border bg-white object-cover" />}
              <Input
                aria-label={t`Option ${optionIndex + 1}`}
                placeholder={t`Option text`}
                value={option.text?.text ?? ""}
                onChange={(event) => editor.setOptionText(index, optionIndex, event.target.value)}
                className={cn(inputClass, "min-w-0 flex-1")}
              />
              {draft.steps[index].options.length > 2 && (
                <button type="button" aria-label={t`Delete option ${optionIndex + 1}`} title={t`Delete option`} onClick={() => editor.removeOption(index, optionIndex)} className={cn(smallButtonClass, "-mr-1.5 opacity-60 hover:opacity-100 focus-visible:opacity-100")}>
                  <X className="size-3.5" />
                </button>
              )}
            </div>
          ))}
          <button type="button" onClick={() => editor.addOption(index)} className={cn(linkClass, "mt-0.5")}>
            <Trans>Add option</Trans>
          </button>
        </Field>
      )}

      {draft.kind === "underline-text" && (
        <Field label={t`Tap the words to underline`}>
          <div className="flex flex-wrap items-baseline gap-1">
            {draft.steps[index].tokens.map((token, tokenIndex) =>
              token.itemId ? (
                <button
                  key={tokenIndex}
                  type="button"
                  aria-pressed={token.correct ?? false}
                  onClick={() => editor.toggleWord(index, token.itemId!)}
                  className={cn(
                    "rounded-md border bg-card px-1.5 py-0.5 text-[12.5px] hover:border-foreground/40",
                    token.correct && "border-[var(--chrome-hex)] bg-[color-mix(in_srgb,var(--chrome-hex)_10%,transparent)] font-semibold underline underline-offset-2",
                  )}
                >
                  {token.text}
                </button>
              ) : token.text.trim() ? (
                <span key={tokenIndex} className="text-[12.5px] text-muted-foreground">
                  {token.text}
                </span>
              ) : null,
            )}
          </div>
        </Field>
      )}

      {draft.kind === "open-ended" && (
        <p className="text-[12px] text-muted-foreground">
          <Trans>Open-ended — learners write a free response; there is no fixed answer.</Trans>
        </p>
      )}

      <Field label={t`When the answer is right`}>
        <Textarea
          rows={1}
          aria-label={t`When the answer is right, question ${number}`}
          placeholder={t`Message, may include the answer`}
          value={step.feedback?.correct ?? ""}
          onChange={(event) => editor.setFeedback(index, "correct", event.target.value)}
          className={textareaClass}
        />
      </Field>
      <Field label={t`When it is wrong`}>
        <Textarea
          rows={1}
          aria-label={t`When it is wrong, question ${number}`}
          placeholder={t`A hint, without the answer`}
          value={step.feedback?.incorrect ?? ""}
          onChange={(event) => editor.setFeedback(index, "incorrect", event.target.value)}
          className={textareaClass}
        />
      </Field>
    </div>
  )
}

/** The steps of a step-by-step activity: one open at a time, with its question, answers and messages. */
export function StepEditor({ editor, name }: { editor: ActivityStepEditor; /** Tells its radio buttons from another activity's. */ name: string }) {
  const { t } = useLingui()
  const { draft, activity, feedback } = editor
  const [styling, setStyling] = useState(false)
  const [open, setOpen] = useState<string | null>(draft.steps[0]?.id ?? null)
  const list = useRef<HTMLOListElement>(null)
  const count = draft.steps.length
  // Rebuilt from the page, the steps are new ones: the first shows open.
  const openId = open !== null && !draft.steps.some((step) => step.id === open) ? draft.steps[0]?.id : open

  // A step just added opens, ready to type in.
  const ids = useRef(draft.steps.map((step) => step.id))
  const added = useRef(false)
  useEffect(() => {
    const before = ids.current
    ids.current = draft.steps.map((step) => step.id)
    if (!added.current) return
    added.current = false
    const fresh = ids.current.find((id) => !before.includes(id))
    if (!fresh) return
    setOpen(fresh)
    requestAnimationFrame(() => list.current?.lastElementChild?.querySelector<HTMLElement>("textarea")?.focus())
  }, [draft.steps])

  return (
    <div className="flex flex-col gap-3">
      {activity.extractionWarnings && activity.extractionWarnings.length > 0 && (
        <div className="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-2 text-[12px] leading-snug text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200">
          <TriangleAlert aria-hidden className="mt-px size-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
          <div className="flex min-w-0 flex-col gap-1">
            <p className="font-semibold">
              <Trans>Extraction notes</Trans>
            </p>
            {activity.extractionWarnings.map((warning, index) => (
              <p key={index}>{warning}</p>
            ))}
          </div>
        </div>
      )}
      <div className="flex items-center justify-between gap-2">
        <h4 className="text-[12.5px] font-semibold">{t`${plural(count, { one: "# step", other: "# steps" })}`}</h4>
        <button type="button" aria-expanded={styling} onClick={() => setStyling(!styling)} className={linkClass}>
          <Trans>Text and style</Trans>
        </button>
      </div>
      {styling && <TextAndStyle editor={editor} />}
      <ol ref={list} className="flex flex-col gap-2">
        {draft.steps.map((step, index) => {
          const on = step.id === openId
          const number = index + 1
          return (
            <li key={step.id} className="rounded-xl border bg-card">
              <div className="flex items-center gap-0.5 pr-1.5">
                <button type="button" aria-expanded={on} onClick={() => setOpen(on ? null : step.id)} className="flex h-10 min-w-0 flex-1 items-center gap-2 rounded-xl px-3 text-left text-[12.5px]">
                  <ChevronRight aria-hidden className={cn("size-3.5 shrink-0 text-muted-foreground transition-transform duration-150 motion-reduce:transition-none", on && "rotate-90")} />
                  <span className="font-semibold tabular-nums">{number}</span>
                  <span className="truncate text-muted-foreground">{stepSummary(step) || t`Empty`}</span>
                </button>
                {on && (
                  <>
                    <button type="button" aria-label={t`Move step ${number} up`} title={t`Move up`} disabled={index === 0} onClick={() => editor.moveStep(index, -1)} className={smallButtonClass}>
                      <ArrowUp className="size-3.5" />
                    </button>
                    <button type="button" aria-label={t`Move step ${number} down`} title={t`Move down`} disabled={index === count - 1} onClick={() => editor.moveStep(index, 1)} className={smallButtonClass}>
                      <ArrowDown className="size-3.5" />
                    </button>
                    <button
                      type="button"
                      aria-label={t`Delete step ${number}`}
                      title={t`Delete step`}
                      disabled={count <= 1}
                      onClick={() => {
                        editor.deleteStep(index)
                        const next = draft.steps[index + 1] ? index + 1 : index - 1
                        setOpen(draft.steps[next]?.id ?? null)
                        // The button went away with its step: the step that opens instead gets the focus.
                        requestAnimationFrame(() => list.current?.children[Math.min(index, count - 2)]?.querySelector("button")?.focus())
                      }}
                      className={cn(smallButtonClass, "hover:text-destructive")}
                    >
                      <Trash2 className="size-3.5" />
                    </button>
                  </>
                )}
              </div>
              {on && <StepFields editor={editor} index={index} name={name} />}
            </li>
          )
        })}
      </ol>
      <div className="flex gap-2">
        {editor.addStep && (
          <Button
            variant="quiet"
            size="compact"
            className="min-w-0 flex-1"
            onClick={() => {
              added.current = true
              editor.addStep?.()
            }}
          >
            <Plus />
            <span className="truncate">{draft.kind === "fill-in-the-blank" ? t`Add step` : t`Add question`}</span>
          </Button>
        )}
        <Button
          variant="quiet"
          size="compact"
          className="min-w-0 flex-1"
          disabled={!feedback.available || feedback.running}
          title={feedback.available ? t`Write correct/incorrect feedback for every step with AI` : t`Add your OpenAI API key first`}
          onClick={feedback.run}
        >
          {feedback.running ? <Loader2 className="animate-spin motion-reduce:animate-none" /> : <Sparkles />}
          <span className="truncate">{feedback.running ? t`Generating…` : t`AI feedback`}</span>
        </Button>
      </div>
    </div>
  )
}
