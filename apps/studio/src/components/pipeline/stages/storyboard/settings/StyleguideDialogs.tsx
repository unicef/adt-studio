import { useState } from "react"
import { Check, Loader2, Wand2 } from "lucide-react"
import { Trans, useLingui } from "@lingui/react/macro"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { useApiKey, useBookStructuredTextAvailability } from "@/hooks/use-api-key"
import { useGenerateStyleguide, useStyleguidePreview } from "@/hooks/use-presets"
import { usePageImage, usePages } from "@/hooks/use-pages"

/** Shows what a style guide looks like (its HTML/CSS patterns). */
export function StyleguidePreviewDialog({
  bookLabel,
  name,
  open,
  onOpenChange,
}: {
  bookLabel: string
  name: string | null
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const { t } = useLingui()
  const { data, isLoading } = useStyleguidePreview(open ? name : null, bookLabel)
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-4xl h-[80vh] flex flex-col p-0">
        <DialogHeader className="px-6 pt-6 pb-0">
          <DialogTitle>{t`Styleguide Preview — ${name ?? ""}`}</DialogTitle>
          <DialogDescription>
            <Trans>Preview of the HTML/CSS patterns used for LLM-generated pages.</Trans>
          </DialogDescription>
        </DialogHeader>
        <div className="flex-1 min-h-0 px-6 pb-6">
          {isLoading ? (
            <div className="flex items-center justify-center h-full text-sm text-muted-foreground">
              <Trans>Loading preview...</Trans>
            </div>
          ) : (
            <iframe
              srcDoc={data?.html ?? ""}
              className="w-full h-full rounded-md border"
              sandbox="allow-scripts"
              title={t`Styleguide Preview`}
            />
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}

const MAX_PAGES = 5

/** Picks up to five pages and asks the AI to write a style guide from them. */
export function GenerateStyleguideDialog({
  bookLabel,
  open,
  onOpenChange,
  onGenerated,
}: {
  bookLabel: string
  open: boolean
  onOpenChange: (open: boolean) => void
  onGenerated: (name: string) => void
}) {
  const { t } = useLingui()
  const { apiKey } = useApiKey()
  const hasStructuredTextProvider = useBookStructuredTextAvailability(bookLabel)
  const { data: pagesData } = usePages(bookLabel)
  const generate = useGenerateStyleguide()
  const [selected, setSelected] = useState<Set<string>>(new Set())

  const toggle = (pageId: string) => {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(pageId)) next.delete(pageId)
      else if (next.size < MAX_PAGES) next.add(pageId)
      return next
    })
  }

  const handleGenerate = () => {
    if (selected.size === 0 || !hasStructuredTextProvider) return
    generate.mutate(
      { label: bookLabel, pageIds: Array.from(selected), apiKey },
      {
        onSuccess: (data) => {
          onGenerated(data.name)
          onOpenChange(false)
          setSelected(new Set())
        },
      },
    )
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (generate.isPending) return
        if (next) setSelected(new Set())
        onOpenChange(next)
      }}
    >
      <DialogContent className="max-w-3xl max-h-[80vh] flex flex-col">
        <DialogHeader>
          <DialogTitle>
            <Trans>Generate Styleguide from Pages</Trans>
          </DialogTitle>
          <DialogDescription>
            <Trans>Select up to 5 pages to use as visual references. The LLM will analyze them and generate a styleguide.</Trans>
          </DialogDescription>
        </DialogHeader>
        <div className="flex-1 min-h-0 overflow-y-auto">
          <div className="grid grid-cols-4 sm:grid-cols-5 gap-2 p-1">
            {(pagesData ?? []).map((page) => {
              const isSelected = selected.has(page.pageId)
              return (
                <PageThumb
                  key={page.pageId}
                  bookLabel={bookLabel}
                  page={page}
                  selected={isSelected}
                  disabled={!isSelected && selected.size >= MAX_PAGES}
                  onClick={() => toggle(page.pageId)}
                />
              )
            })}
          </div>
        </div>
        <DialogFooter className="flex items-center justify-between sm:justify-between">
          <div className="flex flex-col gap-1">
            <span className="text-xs text-muted-foreground">
              {t`${String(selected.size)}/5 pages selected`}
            </span>
            {generate.isError && (
              <span className="text-xs text-red-500">
                {generate.error instanceof Error ? (
                  generate.error.message
                ) : (
                  <Trans>Generation failed. Please try again.</Trans>
                )}
              </span>
            )}
          </div>
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => onOpenChange(false)} disabled={generate.isPending}>
              <Trans>Cancel</Trans>
            </Button>
            <Button
              onClick={handleGenerate}
              disabled={selected.size === 0 || !hasStructuredTextProvider || generate.isPending}
            >
              {generate.isPending ? (
                <>
                  <Loader2 className="h-4 w-4 mr-1.5 animate-spin" />
                  <Trans>Generating...</Trans>
                </>
              ) : (
                <>
                  <Wand2 className="h-4 w-4 mr-1.5" />
                  <Trans>Generate</Trans>
                </>
              )}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function PageThumb({
  bookLabel,
  page,
  selected,
  disabled,
  onClick,
}: {
  bookLabel: string
  page: { pageId: string; pageNumber: number }
  selected: boolean
  disabled: boolean
  onClick: () => void
}) {
  const { t } = useLingui()
  const { data: imageData } = usePageImage(bookLabel, page.pageId)

  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-pressed={selected}
      className={`relative flex flex-col rounded-md border overflow-hidden transition-colors text-left ${
        selected
          ? "border-blue-500 ring-2 ring-blue-500/30"
          : disabled
            ? "opacity-40 cursor-not-allowed border-border"
            : "hover:border-blue-300 cursor-pointer border-border"
      }`}
    >
      <div className="w-full bg-muted/30">
        {imageData ? (
          <img
            src={`data:image/png;base64,${imageData.imageBase64}`}
            alt={t`Page ${String(page.pageNumber)}`}
            className="w-full h-auto block"
          />
        ) : (
          <div className="flex aspect-[3/4] items-center justify-center text-[10px] text-muted-foreground">
            ...
          </div>
        )}
      </div>
      <div className="px-1.5 py-1 border-t text-center">
        <span className="text-[10px] font-medium">{t`Page ${String(page.pageNumber)}`}</span>
      </div>
      {selected && (
        <div className="absolute top-1 right-1 w-5 h-5 rounded-full bg-blue-500 flex items-center justify-center">
          <Check className="h-3 w-3 text-white" />
        </div>
      )}
    </button>
  )
}
