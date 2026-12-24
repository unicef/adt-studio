import { useState, useEffect, useId, useMemo, useRef, type ReactNode } from "react"
import { Plus } from "lucide-react"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { AddGlossaryDialog } from "@/components/pipeline/stages/glossary/AddGlossaryDialog"
import type { GlossaryItem } from "@/api/client"
import { Trans, useLingui } from "@lingui/react/macro"
import { CustomInstructionsField } from "./ui/CustomInstructionsField"
import { StepLandingShell } from "./StepLandingShell"
import { useLandingRunGate } from "./useLandingRunGate"
import { RunErrorNotice } from "../shared/RunErrorNotice"
import { PrereqGuard } from "@/components/pipeline/components/PrereqGuard"
import {
  SettingsCard,
  SettingsField,
} from "./ui/SettingsCard"
import { guideTextId } from "./guides/guide"
import { SettingGuide } from "./guides/SettingGuide"
import { amountGuide, glossaryNoteGuide, ownWordsGuide } from "./guides/content/glossary"
import { useActiveConfig } from "@/hooks/use-debug"
import { useStageStatus } from "@/hooks/use-stage-status"
import { useApiKey } from "@/hooks/use-api-key"
import { usePersistConfig } from "@/hooks/use-persist-config"
import { useConfigDraft, useSavedBefore } from "@/hooks/config-draft"
import { ChoiceCards } from "./ui/ChoiceCards"
import { NotesField } from "./ui/NotesField"
import { useWasWords } from "./ui/WasChip"
import { useComposeBookContext } from "@/hooks/use-compose-book-context"
import type { AmountKey } from "@/components/pipeline/stages/glossary/components/GlossaryPreview"
import { GlossaryNrCanvas } from "./nr-canvas/stages/Glossary"
import { AmountRow, AMOUNT_OPTIONS } from "@/components/pipeline/stages/glossary/components/AmountRow"
import { SeedTermRow } from "@/components/pipeline/stages/glossary/components/SeedTermRow"
import { useConsentedQueueRun } from "@/components/app/screens/pipeline/runs/ProtectedRunConsent"

export function GlossaryLanding({ bookLabel, beforeRun }: { bookLabel: string; beforeRun?: ReactNode }) {
  const { t, i18n } = useLingui()
  const { data: activeConfigData } = useActiveConfig(bookLabel)
  const persist = usePersistConfig(bookLabel)
  const { apiKey } = useApiKey()
  const queueRun = useConsentedQueueRun()
  const status = useStageStatus("glossary")
  const storyboardStatus = useStageStatus("storyboard")
  const storyboardReady = storyboardStatus.isCompleted
  const gate = useLandingRunGate(bookLabel, "glossary", [
    { ok: storyboardReady, reason: <Trans>Run Storyboard first. The glossary is built from the pages it lays out.</Trans> },
  ])
  const { compose: composeBookContext, canAutoFill } = useComposeBookContext(
    bookLabel,
    t`Prefer terms central to the book's subject matter. Skip generic vocabulary and proper nouns that don't carry meaning beyond the page.`,
  )

  const inSettings = useConfigDraft(bookLabel) !== null
  const savedBefore = useSavedBefore(bookLabel)
  const wasWords = useWasWords()
  const [amount, setAmount] = useState<AmountKey>("standard")
  const [userPrompt, setUserPrompt] = useState("")
  const [seedTerms, setSeedTerms] = useState<GlossaryItem[]>([])
  const [showAddDialog, setShowAddDialog] = useState(false)
  /** The term just removed, offered back with "Undo" for a few seconds. */
  const [removed, setRemoved] = useState<{ term: GlossaryItem; index: number } | null>(null)
  const amountLabelId = useId()
  const openerRef = useRef<HTMLButtonElement>(null)
  const emptyOpenerRef = useRef<HTMLButtonElement>(null)
  const listRef = useRef<HTMLUListElement>(null)
  /** Index of the term row whose remove button should take focus once the list re-renders. */
  const pendingFocus = useRef<number | null>(null)

  useEffect(() => {
    if (!activeConfigData) return
    const m = activeConfigData.merged as Record<string, unknown>
    if (
      m.glossary_amount === "concise" ||
      m.glossary_amount === "standard" ||
      m.glossary_amount === "comprehensive"
    ) {
      setAmount(m.glossary_amount)
    }
    if (typeof m.glossary_user_prompt === "string") {
      setUserPrompt(m.glossary_user_prompt)
    }
    if (Array.isArray(m.glossary_seed_terms)) {
      setSeedTerms(m.glossary_seed_terms as GlossaryItem[])
    }
  }, [activeConfigData])

  const handleAmountChange = (value: AmountKey) => {
    setAmount(value)
    persist({ glossary_amount: value })
  }

  const handleSeedTermAdd = (item: GlossaryItem) => {
    const next = [...seedTerms, item]
    setSeedTerms(next)
    persist({ glossary_seed_terms: next })
  }

  const handleSeedTermRemove = (id: string) => {
    const index = seedTerms.findIndex((term) => term.id === id)
    if (index < 0) return
    const next = seedTerms.filter((term) => term.id !== id)
    pendingFocus.current = index
    setRemoved({ term: seedTerms[index], index })
    setSeedTerms(next)
    persist({ glossary_seed_terms: next })
  }

  const handleUndoRemove = () => {
    if (!removed) return
    setRemoved(null)
    if (seedTerms.some((term) => term.id === removed.term.id)) return
    const next = [...seedTerms]
    const index = Math.min(removed.index, next.length)
    next.splice(index, 0, removed.term)
    pendingFocus.current = index
    setSeedTerms(next)
    persist({ glossary_seed_terms: next })
  }

  const focusOpener = () => (openerRef.current ?? emptyOpenerRef.current)?.focus()

  // After a remove (or an undo), keep keyboard focus in the list: the next term's remove button, else the
  // previous one, else the "Add term" button.
  useEffect(() => {
    const index = pendingFocus.current
    if (index == null) return
    pendingFocus.current = null
    const buttons = listRef.current?.querySelectorAll<HTMLButtonElement>(":scope > li button")
    const target = buttons?.[index] ?? buttons?.[index - 1]
    if (target) target.focus()
    else focusOpener()
  }, [seedTerms])

  useEffect(() => {
    if (!removed) return
    const timer = window.setTimeout(() => setRemoved(null), 5000)
    return () => window.clearTimeout(timer)
  }, [removed])

  const handleUserPromptChange = (value: string) => {
    setUserPrompt(value)
    persist({ glossary_user_prompt: value })
  }

  const handleRun = () => {
    if (gate.blocked || status.isRunning) return
    void queueRun({ fromStage: "glossary", toStage: "glossary", apiKey })
  }

  const amountName = (value: unknown) => i18n._((AMOUNT_OPTIONS.find((option) => option.value === value) ?? AMOUNT_OPTIONS[1]).label)
  const amountBefore = savedBefore("glossary_amount")
  const wordsBefore = savedBefore("glossary_seed_terms")
  const wordsOf = (terms: unknown) => (Array.isArray(terms) ? (terms as GlossaryItem[]).map((term) => term.word) : [])

  const highlightTerms = useMemo(() => seedTerms.flatMap((term) => [term.word, ...(term.variations ?? [])]), [seedTerms])
  return (
    <StepLandingShell
      title={<Trans>Glossary</Trans>}
      description={<Trans>Pick how many words to explain. You can edit the list after the run.</Trans>}
      notice={status.hasError ? <RunErrorNotice label={bookLabel} stage="glossary" /> : undefined}
      beforeRun={beforeRun}
      bookLabel={bookLabel}
      stageSlug="glossary"
      nothingFacts={{ amountLabel: amountName(amount) }}
      isRunning={status.isRunning}
      isCompleted={status.isCompleted}
      hasError={status.hasError}
      canRun={true}
      extraDisabled={gate.blocked}
      disabledReason={gate.disabledReason}
      rerunLabel={<Trans>Re-run</Trans>}
      onRun={handleRun}
      canvas={
        <GlossaryNrCanvas bookLabel={bookLabel} concept="a" terms={highlightTerms} amount={amount} />
      }
    >

      <PrereqGuard
        upstreamSlug="storyboard"
        stageSlug="glossary"
        description={
          <Trans>
            The glossary is built from the pages Storyboard lays out. Finish
            Storyboard first.
          </Trans>
        }
      />

      <SettingsCard>
        <SettingGuide guide={amountGuide} value={amount}>
          <SettingsField label={<span id={amountLabelId}><Trans>How many words?</Trans></span>} suggest="glossary.amount" was={amountBefore && wasWords.was(amountName(amountBefore.value))}>
            {inSettings ? (
              <ChoiceCards
                name="glossary-amount"
                labelledBy={amountLabelId}
                value={amount}
                onChange={handleAmountChange}
                options={AMOUNT_OPTIONS.map((option) => ({ value: option.value, Icon: option.Icon, label: i18n._(option.label), description: i18n._(option.description) }))}
              />
            ) : (
            <div role="radiogroup" aria-labelledby={amountLabelId} className="flex flex-col gap-2">
              {AMOUNT_OPTIONS.map((opt) => (
                <AmountRow
                  key={opt.value}
                  option={opt}
                  checked={amount === opt.value}
                  onSelect={() => handleAmountChange(opt.value)}
                  describedBy={guideTextId(amountGuide, opt.value)}
                />
              ))}
            </div>
            )}
          </SettingsField>
        </SettingGuide>
      </SettingsCard>

      <SettingsCard>
        <SettingGuide guide={ownWordsGuide} value="word">
          <SettingsField
            label={<Trans>Words that must be in it (optional)</Trans>}
            was={wordsBefore && wasWords.list(wordsOf(wordsBefore.value), wordsOf(seedTerms))}
            labelAction={
              seedTerms.length > 0 ? (
                <Button
                  ref={openerRef}
                  type="button"
                  variant="ghost"
                  size="sm"
                  aria-describedby={guideTextId(ownWordsGuide, "word")}
                  onClick={() => setShowAddDialog(true)}
                  className={cn("h-7 gap-1 px-2 text-[12px] font-medium text-muted-foreground hover:text-[var(--accent-color,#525252)]", inSettings && "ml-auto text-[13px]")}
                >
                  <Plus className="h-3.5 w-3.5" strokeWidth={2.5} aria-hidden />
                  <Trans>Add term</Trans>
                </Button>
              ) : undefined
            }
            hint={
              <Trans>
                Optional. Words you add here always appear in the glossary, even
                when you build it again.
              </Trans>
            }
          >
            {seedTerms.length === 0 ? (
              <button
                ref={emptyOpenerRef}
                type="button"
                aria-describedby={guideTextId(ownWordsGuide, "word")}
                onClick={() => setShowAddDialog(true)}
                className="flex w-full items-center justify-center gap-1.5 rounded-md border border-dashed border-border bg-muted px-3 py-3 text-[12px] font-medium text-muted-foreground transition-colors hover:border-border hover:bg-muted hover:text-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-ring/40 focus-visible:ring-offset-1"
              >
                <Plus className="h-3.5 w-3.5" strokeWidth={2.25} aria-hidden />
                <Trans>Add your first term</Trans>
              </button>
            ) : (
              <ul ref={listRef} className="flex flex-col gap-1.5">
                {seedTerms.map((term) => (
                  <SeedTermRow
                    key={term.id}
                    term={term}
                    removeShown={inSettings}
                    onRemove={() => handleSeedTermRemove(term.id ?? "")}
                  />
                ))}
              </ul>
            )}
            <div role="status" aria-live="polite">
              {removed && (
                <div className="mt-2 flex items-center justify-between gap-2 rounded-md bg-muted px-3 py-1.5 text-[12px] text-muted-foreground animate-in fade-in-0 duration-150 motion-reduce:animate-none">
                  <span className="min-w-0 truncate">{t`Removed “${removed.term.word}”`}</span>
                  <Button type="button" variant="ghost" size="sm" onClick={handleUndoRemove} className="h-6 shrink-0 px-2 text-[12px] font-semibold text-foreground">
                    <Trans>Undo</Trans>
                  </Button>
                </div>
              )}
            </div>
          </SettingsField>
        </SettingGuide>
      </SettingsCard>

      {inSettings ? (
        <NotesField
          value={userPrompt}
          onChange={handleUserPromptChange}
          compose={composeBookContext}
          canAutoFill={canAutoFill}
          placeholder={t`e.g. include animal names, skip place names, explain every word in italics…`}
          was={savedBefore("glossary_user_prompt") && wasWords.changed}
        />
      ) : (
      <SettingsCard>
        <SettingGuide guide={glossaryNoteGuide} value="note">
          <SettingsField
            label={<Trans>Notes for the AI (optional)</Trans>}
            hint={
              <Trans>
                Optional. Tell the AI which words to include or skip (e.g.
                "skip names of places", "include animal names").
              </Trans>
            }
          >
            <CustomInstructionsField
              value={userPrompt}
              onChange={handleUserPromptChange}
              compose={composeBookContext}
              canAutoFill={canAutoFill}
              accentHex="#65a30d"
              describedBy={guideTextId(glossaryNoteGuide, "note")}
              dialogDescription={t`Optional notes on which words the glossary should include. Auto-fill starts from the book's title, language and summary.`}
              placeholder={t`e.g. include animal names, skip place names, explain every word in italics…`}
            />
          </SettingsField>
        </SettingGuide>
      </SettingsCard>
      )}

      <AddGlossaryDialog
        open={showAddDialog}
        onOpenChange={setShowAddDialog}
        bookLabel={bookLabel}
        existingItems={seedTerms}
        onAdd={handleSeedTermAdd}
        onCloseAutoFocus={(event) => {
          event.preventDefault()
          focusOpener()
        }}
      />
    </StepLandingShell>
  )
}
