import { useEffect, useId, useRef, useState } from "react"
import { plural } from "@lingui/core/macro"
import { Trans, useLingui } from "@lingui/react/macro"
import { Check, Image as ImageIcon, Images, Loader2, Search, Sparkles, Upload } from "lucide-react"
import { BASE_URL } from "@/api/client"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import { Textarea } from "@/components/ui/textarea"
import { useAddImage } from "@/components/pipeline/stages/storyboard/components/AddImageDialog"
import { SegmentedTabs, tabPanelProps, type SegmentedTab } from "@/components/app/screens/pipeline/shared/SegmentedTabs"
import { STORYBOARD_HEX } from "@/components/app/screens/pipeline/shared/plugins"
import { cn } from "@/lib/utils"

type Source = "book" | "upload" | "generate"

export interface NewImage {
  imageId: string
  width?: number
  height?: number
}

export interface AddImageWindowProps {
  label: string
  pageNumber: number
  /** Already in the section: not offered again. */
  excludeImageIds: ReadonlySet<string>
  onPick: (images: NewImage[]) => void
  /** Both answer why it didn't work, or null: the window closes only when it did. */
  onUpload: (file: File) => Promise<string | null>
  /** None: no AI provider that makes pictures. */
  onGenerate?: (prompt: string) => Promise<string | null>
  /** Why the page can't take an image now: something started while the window was open. */
  blocked: string | null
  /** Why the AI can't change the page now. It saves the page itself, so unsaved changes have to go first. */
  generateBlocked: string | null
  onClose: () => void
}

const FOCUS = "outline-none focus-visible:ring-2 focus-visible:ring-[color-mix(in_srgb,var(--chrome-hex)_45%,transparent)]"

function Notice({ children }: { children: string }) {
  return (
    <p role="alert" className="text-[12.5px] leading-snug text-destructive">
      {children}
    </p>
  )
}

/** Develop's "Add Image", its three ways side by side in one window. */
export function AddImageWindow({ label, pageNumber, excludeImageIds, onPick, onUpload, onGenerate, blocked, generateBlocked, onClose }: AddImageWindowProps) {
  const { t } = useLingui()
  const idBase = useId()
  const promptId = useId()
  const hintId = useId()
  const [source, setSource] = useState<Source>("book")
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const draft = useAddImage({ bookLabel: label, picking: source === "book", excludeImageIds })
  const { filter, selected, prompt, uploadFile, uploadPreview, imagesQuery, images } = draft
  const count = selected.size

  const icon = { book: Images, upload: Upload, generate: Sparkles }
  const names: Record<Source, string> = { book: t`From the book`, upload: t`Upload`, generate: t`Generate with AI` }
  const sources: Source[] = onGenerate ? ["book", "upload", "generate"] : ["book", "upload"]
  const tabs = sources.map((value): SegmentedTab<Source> => {
    const Icon = icon[value]
    return {
      value,
      disabled: busy,
      label: (
        <>
          <Icon aria-hidden className="size-3.5 shrink-0" />
          <span className="truncate">{names[value]}</span>
        </>
      ),
    }
  })

  // Closed while it was sending: the answer must not close a window opened since.
  const open = useRef(true)
  useEffect(() => {
    open.current = true
    return () => {
      open.current = false
    }
  }, [])
  const send = (work: Promise<string | null>) => {
    setBusy(true)
    setFailure(null)
    void work.then((reason) => {
      if (!open.current) return
      setBusy(false)
      setFailure(reason)
      if (!reason) onClose()
    })
  }
  const held = blocked ?? (source === "generate" ? generateBlocked : null)
  const canGenerate = !!onGenerate && !!prompt.trim() && !held && !busy
  const generate = () => canGenerate && send(onGenerate(prompt.trim()))
  const pick = () => {
    const sizes = new Map(imagesQuery.data?.images.map((image) => [image.imageId, image]))
    onClose()
    onPick([...selected].map((imageId) => ({ imageId, width: sizes.get(imageId)?.width, height: sizes.get(imageId)?.height })))
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        aria-describedby={undefined}
        style={{ ["--chrome-hex" as string]: STORYBOARD_HEX }}
        className={cn("flex max-h-[min(720px,calc(100vh-4rem))] flex-col gap-3.5 p-5 sm:rounded-2xl", source === "book" ? "max-w-[760px]" : "max-w-[620px]")}
      >
        <DialogTitle className="pr-10 text-[17px]">{t`Add an image to page ${pageNumber}`}</DialogTitle>
        <SegmentedTabs
          tabs={tabs}
          value={source}
          onChange={(next) => {
            setSource(next)
            setFailure(null)
          }}
          idBase={idBase}
          label={t`Where the image comes from`}
          className="h-9 shrink-0 text-[13px] [&>[role=tab]]:basis-0"
        />

        <div {...tabPanelProps(idBase, source)} tabIndex={-1} className="-mx-1 flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-1 py-0.5 outline-none [scrollbar-width:thin]">
          {source === "book" && (
            <>
              <div className="relative w-[300px] max-w-full shrink-0">
                <Search aria-hidden className="absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
                <input
                  type="text"
                  value={filter}
                  onChange={(event) => draft.setFilter(event.target.value)}
                  aria-label={t`Filter by image ID`}
                  placeholder={t`Filter by image ID`}
                  className={cn("h-8 w-full rounded-lg border bg-card pr-3 pl-8 text-[13px] placeholder:text-muted-foreground", FOCUS)}
                />
              </div>
              {imagesQuery.isLoading && (
                <div role="status" aria-label={t`Loading images...`} className="grid min-h-40 place-items-center">
                  <Loader2 className="size-5 animate-spin text-muted-foreground motion-reduce:animate-none" />
                </div>
              )}
              {imagesQuery.isError && (
                <div className="flex min-h-40 flex-col items-center justify-center gap-2.5">
                  <Notice>{t`The book's images couldn't be loaded.`}</Notice>
                  <Button variant="quiet" size="compact" onClick={() => void imagesQuery.refetch()}>
                    <Trans>Try again</Trans>
                  </Button>
                </div>
              )}
              {images?.length === 0 && (
                <p className="grid min-h-40 place-items-center text-[13px] text-muted-foreground">{filter ? t`No images match your filter` : t`No other images in this book`}</p>
              )}
              {!!images?.length && (
                <div role="group" aria-label={t`Images in this book`} className="grid grid-cols-5 gap-3">
                  {images.map(({ imageId }) => {
                    const on = selected.has(imageId)
                    return (
                      <button key={imageId} type="button" role="checkbox" aria-checked={on} aria-label={imageId} onClick={() => draft.toggle(imageId)} className="group flex min-w-0 flex-col gap-1.5 text-left outline-none">
                        <span
                          className={cn(
                            "relative block aspect-[8/7] w-full overflow-hidden rounded-lg border bg-muted/40 transition-shadow duration-150 group-hover:ring-2 group-hover:ring-foreground/15 group-focus-visible:ring-2 group-focus-visible:ring-foreground/60 motion-reduce:transition-none",
                            on && "border-[var(--chrome-hex)] ring-2 ring-[var(--chrome-hex)] group-hover:ring-[var(--chrome-hex)]",
                          )}
                        >
                          <img src={`${BASE_URL}/books/${label}/images/${imageId}`} alt="" loading="lazy" className="size-full object-contain" />
                          <span className={cn("absolute top-1.5 right-1.5 grid size-[18px] place-items-center rounded-[5px] border bg-white text-white shadow-sm", on ? "border-transparent bg-[var(--chrome-hex)]" : "border-neutral-300")}>
                            {on && <Check aria-hidden className="size-3" strokeWidth={3} />}
                          </span>
                        </span>
                        <span className="w-full truncate text-[11.5px] text-muted-foreground">{imageId}</span>
                      </button>
                    )
                  })}
                </div>
              )}
            </>
          )}

          {source === "upload" && (
            <>
              <input
                ref={fileInput}
                type="file"
                accept="image/png,image/jpeg"
                className="hidden"
                onChange={(event) => {
                  const file = event.target.files?.[0]
                  event.target.value = ""
                  if (!file) return
                  setFailure(null)
                  draft.takeFile(file)
                }}
              />
              {uploadPreview && uploadFile ? (
                <>
                  <div className="grid h-[300px] shrink place-items-center overflow-hidden rounded-xl border bg-muted/40 p-3.5">
                    <img src={uploadPreview} alt={t`Preview`} className="max-h-full max-w-full rounded-md object-contain" />
                  </div>
                  <div className="flex items-center gap-2 text-[13px]">
                    <ImageIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
                    <span className="truncate font-medium">{uploadFile.name}</span>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => fileInput.current?.click()}
                      className={cn("shrink-0 rounded px-1.5 font-semibold text-[color-mix(in_srgb,var(--chrome-hex)_80%,var(--foreground))] hover:underline disabled:opacity-50 dark:text-[color-mix(in_srgb,var(--chrome-hex)_45%,var(--foreground))]", FOCUS)}
                    >
                      <Trans>Change</Trans>
                    </button>
                    <span className="ml-auto shrink-0 text-[12px] text-muted-foreground">
                      <Trans>PNG or JPEG</Trans>
                    </span>
                  </div>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => fileInput.current?.click()}
                  className={cn("flex h-[220px] w-full flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-foreground/25 bg-muted/30 transition-colors duration-150 hover:bg-muted/60 motion-reduce:transition-none", FOCUS)}
                >
                  <Upload aria-hidden className="size-6 text-muted-foreground" />
                  <span className="text-[13px] font-medium">{t`Click to select an image`}</span>
                  <span className="text-[12px] text-muted-foreground">
                    <Trans>PNG or JPEG</Trans>
                  </span>
                </button>
              )}
            </>
          )}

          {source === "generate" && (
            <div className="flex flex-col gap-2">
              <label htmlFor={promptId} className="text-[13px] font-medium">{t`Describe the image`}</label>
              <Textarea
                id={promptId}
                aria-describedby={hintId}
                value={prompt}
                rows={5}
                onChange={(event) => draft.setPrompt(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return
                  event.preventDefault()
                  generate()
                }}
                placeholder={t`e.g., A cheerful leopard family in a green forest, children's book style...`}
                className="resize-none text-[13px]"
              />
              <p id={hintId} className="text-[12.5px] text-muted-foreground">
                <Trans>Include the style, colours, mood and what is where.</Trans>
              </p>
            </div>
          )}
        </div>

        {held && (
          <p role="status" className="text-[12.5px] leading-snug text-amber-700 dark:text-amber-400">
            {held}
          </p>
        )}
        {failure && <Notice>{failure}</Notice>}
        <div className="flex shrink-0 items-center gap-2">
          <p aria-live="polite" className="min-w-0 flex-1 text-[12.5px] text-muted-foreground">
            {source === "book" && (count > 0 ? t`${plural(count, { one: "# image selected", other: "# images selected" })}` : t`Click images to select`)}
            {source === "generate" && <Trans>Runs in the background. You can keep working.</Trans>}
          </p>
          <Button variant="ghost" size="compact" onClick={onClose}>
            <Trans>Cancel</Trans>
          </Button>
          {source === "book" && (
            <Button variant="stage" size="compact" disabled={count === 0 || !!held} onClick={pick}>
              {count > 1 ? t`${plural(count, { one: "Add # image", other: "Add # images" })}` : t`Add image`}
            </Button>
          )}
          {source === "upload" && (
            <Button variant="stage" size="compact" disabled={!uploadFile || busy || !!held} onClick={() => uploadFile && send(onUpload(uploadFile))}>
              {busy && <Loader2 className="animate-spin motion-reduce:animate-none" />}
              <Trans>Add image</Trans>
            </Button>
          )}
          {source === "generate" && (
            <Button variant="stage" size="compact" disabled={!canGenerate} onClick={generate}>
              {busy ? <Loader2 className="animate-spin motion-reduce:animate-none" /> : <Sparkles />}
              <Trans>Generate</Trans>
            </Button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
