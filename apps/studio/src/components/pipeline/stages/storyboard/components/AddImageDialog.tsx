import { useState, useRef, useEffect } from "react"
import * as DialogPrimitive from "@radix-ui/react-dialog"
import { useQuery } from "@tanstack/react-query"
import { Check, Crop, ImagePlus, Upload, Sparkles, X, ArrowLeft, Search, Loader2 } from "lucide-react"
import { api, BASE_URL } from "@/api/client"
import { useLingui } from "@lingui/react/macro"
import { useFocusOpener } from "@/components/ui/use-focus-opener"

type Step = "choose" | "pick" | "upload" | "generate"

interface AddImageDialogProps {
  bookLabel: string
  onSelectExisting: (imageIds: string[]) => void
  onUpload: (file: File) => void
  onGenerate?: (prompt: string) => void
  /** When set, offers "Crop from page"; the caller opens its own crop dialog. */
  onCropFromPage?: () => void
  /** Images hidden from "Pick from book" (e.g. ones already on the page). */
  excludeImageIds?: ReadonlySet<string>
  onClose: () => void
}

/** What is picked, chosen or typed for a new image, whatever the window looks like. */
export function useAddImage({ bookLabel, picking, excludeImageIds }: { bookLabel: string; picking: boolean; excludeImageIds?: ReadonlySet<string> }) {
  const [filter, setFilter] = useState("")
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set())
  const [prompt, setPrompt] = useState("")
  const [uploadFile, setUploadFile] = useState<File | null>(null)
  const [uploadPreview, setUploadPreview] = useState<string | null>(null)

  // Revoke the object URL when it is replaced and on unmount, to avoid memory leaks
  useEffect(() => {
    return () => {
      if (uploadPreview) URL.revokeObjectURL(uploadPreview)
    }
  }, [uploadPreview])

  const imagesQuery = useQuery({
    queryKey: ["books", bookLabel, "images"],
    queryFn: () => api.listBookImages(bookLabel),
    enabled: picking,
    staleTime: 30_000,
  })
  // Page renders are whole pages, not pictures: only extracted, cropped, generated and uploaded ones are offered.
  const images = imagesQuery.data?.images.filter(
    (img) => (!filter || img.imageId.toLowerCase().includes(filter.toLowerCase())) && img.source !== "page" && img.imageId !== `${img.pageId}_page` && !excludeImageIds?.has(img.imageId),
  )

  return {
    filter,
    setFilter,
    selected,
    toggle: (imageId: string) =>
      setSelected((prev) => {
        const next = new Set(prev)
        if (!next.delete(imageId)) next.add(imageId)
        return next
      }),
    prompt,
    setPrompt,
    uploadFile,
    uploadPreview,
    takeFile: (file: File) => {
      setUploadFile(file)
      setUploadPreview(URL.createObjectURL(file))
    },
    clearFile: () => {
      setUploadFile(null)
      setUploadPreview(null)
    },
    imagesQuery,
    images,
  }
}

/**
 * Wizard dialog for adding an image to a section or a page extraction.
 * Modes: pick from existing book images, upload a file, and — when the caller
 * supports them — crop a region from the page or generate with AI.
 */
export function AddImageDialog({
  bookLabel,
  onSelectExisting,
  onUpload,
  onGenerate,
  onCropFromPage,
  excludeImageIds,
  onClose,
}: AddImageDialogProps) {
  const { t } = useLingui()
  const focusOpener = useFocusOpener()
  const [step, setStep] = useState<Step>("choose")
  const { filter, setFilter, selected, toggle, prompt, setPrompt, uploadFile, uploadPreview, takeFile, clearFile, imagesQuery, images: selectableImages } =
    useAddImage({ bookLabel, picking: step === "pick", excludeImageIds })
  const fileInputRef = useRef<HTMLInputElement>(null)

  // Read by the screens' own keys: while a dialog is open they stay off, and Esc closes the dialog, not the page.
  const close = useRef(onClose)
  close.current = onClose
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return
      event.preventDefault()
      event.stopPropagation()
      close.current()
    }
    window.addEventListener("keydown", onKey, true)
    return () => window.removeEventListener("keydown", onKey, true)
  }, [])

  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ""
    if (file) takeFile(file)
  }

  const handleUploadConfirm = () => {
    if (!uploadFile) return
    onUpload(uploadFile)
  }

  const handleGenerateSubmit = () => {
    if (!prompt.trim() || !onGenerate) return
    onGenerate(prompt.trim())
  }

  return (
    <DialogPrimitive.Root open onOpenChange={(open) => !open && onClose()}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Content
          aria-label={t`Add Image`}
          aria-describedby={undefined}
          onInteractOutside={(event) => event.preventDefault()}
          onCloseAutoFocus={focusOpener}
          className="fixed inset-0 z-[100] bg-black/60 flex items-center justify-center p-8 outline-none"
        >
      <div className="bg-background rounded-xl shadow-2xl w-full max-w-lg flex flex-col overflow-hidden max-h-[80vh]">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-3.5 border-b shrink-0">
          <div className="flex items-center gap-2">
            {step !== "choose" && (
              <button
                type="button"
                onClick={() => {
                  setStep("choose")
                  clearFile()
                }}
                aria-label={t`Back`}
                className="p-1 rounded hover:bg-accent transition-colors cursor-pointer"
              >
                <ArrowLeft className="h-4 w-4" />
              </button>
            )}
            <ImagePlus className="h-4 w-4 text-blue-500" />
            <DialogPrimitive.Title className="text-sm font-semibold">
              {step === "choose" && t`Add Image`}
              {step === "pick" && t`Pick from Book`}
              {step === "upload" && t`Upload Image`}
              {step === "generate" && t`Generate with AI`}
            </DialogPrimitive.Title>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t`Close`}
            className="p-1 rounded hover:bg-accent transition-colors cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto">
          {/* Step: Choose method */}
          {step === "choose" && (
            <div className="p-5 space-y-2">
              <MethodCard
                icon={<ImagePlus className="h-4 w-4" />}
                title={t`Pick from book`}
                description={t`Choose an existing image from this project`}
                onClick={() => setStep("pick")}
              />
              <MethodCard
                icon={<Upload className="h-4 w-4" />}
                title={t`Upload image`}
                description={t`Upload a new image file from your computer`}
                onClick={() => setStep("upload")}
              />
              {onCropFromPage && (
                <MethodCard
                  icon={<Crop className="h-4 w-4" />}
                  title={t`Crop from page`}
                  description={t`Cut a region out of this page`}
                  onClick={onCropFromPage}
                />
              )}
              {onGenerate && (
                <MethodCard
                  icon={<Sparkles className="h-4 w-4" />}
                  title={t`Generate with AI`}
                  description={t`Create a new image from a text description`}
                  onClick={() => setStep("generate")}
                />
              )}
            </div>
          )}

          {/* Step: Pick from existing */}
          {step === "pick" && (
            <div className="p-4 space-y-3">
              <div className="relative">
                <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
                <input
                  type="text"
                  value={filter}
                  onChange={(e) => setFilter(e.target.value)}
                  placeholder={t`Filter by image ID...`}
                  className="w-full text-sm border rounded-lg pl-8 pr-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
                  autoFocus
                />
              </div>

              {imagesQuery.isLoading && (
                <div className="flex items-center justify-center py-8">
                  <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
                </div>
              )}

              {selectableImages && selectableImages.length === 0 && (
                <p className="text-center text-sm text-muted-foreground py-8">
                  {filter ? t`No images match your filter` : t`No images in this book`}
                </p>
              )}

              {selectableImages && selectableImages.length > 0 && (
                <div className="grid grid-cols-3 gap-2">
                  {selectableImages.map((img) => {
                    const isSelected = selected.has(img.imageId)
                    return (
                      <button
                        key={img.imageId}
                        type="button"
                        onClick={() => toggle(img.imageId)}
                        className={`group relative rounded border overflow-hidden bg-card flex flex-col items-center min-h-[60px] transition-all cursor-pointer ${
                          isSelected
                            ? "ring-2 ring-blue-500 border-blue-500"
                            : "hover:ring-2 hover:ring-blue-500/50"
                        }`}
                      >
                        {isSelected && (
                          <div className="absolute top-1 right-1 z-10 h-5 w-5 rounded-full bg-blue-500 flex items-center justify-center">
                            <Check className="h-3 w-3 text-white" />
                          </div>
                        )}
                        <img
                          src={`${BASE_URL}/books/${bookLabel}/images/${img.imageId}`}
                          alt={img.imageId}
                          className="max-w-full h-auto block"
                          loading="lazy"
                        />
                        <div className="px-1.5 py-0.5 border-t bg-muted/30 w-full mt-auto">
                          <span className="text-[9px] text-muted-foreground truncate block">
                            {img.imageId}
                          </span>
                        </div>
                      </button>
                    )
                  })}
                </div>
              )}
            </div>
          )}

          {/* Step: Upload */}
          {step === "upload" && (
            <div className="p-5 space-y-4">
              <input
                ref={fileInputRef}
                type="file"
                accept="image/png,image/jpeg"
                className="hidden"
                onChange={handleFileSelect}
              />

              {!uploadPreview ? (
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="w-full flex flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed border-muted-foreground/30 hover:border-muted-foreground/60 py-12 transition-colors cursor-pointer"
                >
                  <Upload className="h-8 w-8 text-muted-foreground" />
                  <span className="text-sm text-muted-foreground">
                    {t`Click to select an image`}
                  </span>
                </button>
              ) : (
                <div className="space-y-3">
                  <img
                    src={uploadPreview}
                    alt={t`Preview`}
                    className="max-w-full max-h-[300px] mx-auto rounded-lg border object-contain"
                  />
                  <div className="flex items-center justify-between">
                    <span className="text-xs text-muted-foreground truncate">
                      {uploadFile?.name}
                    </span>
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="text-xs text-blue-500 hover:text-blue-400 cursor-pointer"
                    >
                      {t`Change`}
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Step: Generate with AI */}
          {step === "generate" && (
            <div className="p-5 space-y-4">
              <div>
                <label className="text-[10px] font-medium text-muted-foreground uppercase tracking-wider block mb-1">
                  {t`Describe the image`}
                </label>
                <textarea
                  value={prompt}
                  onChange={(e) => setPrompt(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey) {
                      e.preventDefault()
                      handleGenerateSubmit()
                    }
                  }}
                  placeholder={t`e.g., A cheerful leopard family in a green forest, children's book style...`}
                  rows={4}
                  autoFocus
                  className="w-full text-sm border rounded-lg px-3 py-2 resize-none focus:outline-none focus:ring-2 focus:ring-purple-500/30"
                />
                <p className="text-[10px] text-muted-foreground mt-1">
                  {t`Be descriptive — include style, colors, mood, and composition.`}
                </p>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        {(step === "pick" || step === "upload" || step === "generate") && (
          <div className="flex items-center justify-between px-5 py-3.5 border-t shrink-0">
            <p className="text-[10px] text-muted-foreground">
              {step === "pick" && selected.size > 0
                ? (selected.size === 1 ? t`1 image selected` : t`${String(selected.size)} images selected`)
                : step === "pick"
                  ? t`Click images to select`
                  : step === "generate"
                    ? t`Runs in background — you can keep editing`
                    : ""}
            </p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="text-xs font-medium rounded px-3 py-1.5 bg-muted hover:bg-accent transition-colors cursor-pointer"
              >
                {t`Cancel`}
              </button>
              {step === "pick" && (
                <button
                  type="button"
                  onClick={() => onSelectExisting(Array.from(selected))}
                  disabled={selected.size === 0}
                  className="flex items-center gap-1 text-xs font-medium rounded px-3 py-1.5 bg-blue-600 hover:bg-blue-500 text-white cursor-pointer transition-colors disabled:opacity-50"
                >
                  <ImagePlus className="h-3 w-3" />
                  {selected.size <= 1 ? t`Add Image` : t`Add ${String(selected.size)} Images`}
                </button>
              )}
              {step === "upload" && (
                <button
                  type="button"
                  onClick={handleUploadConfirm}
                  disabled={!uploadFile}
                  className="flex items-center gap-1 text-xs font-medium rounded px-3 py-1.5 bg-blue-600 hover:bg-blue-500 text-white cursor-pointer transition-colors disabled:opacity-50"
                >
                  <Upload className="h-3 w-3" />
                  {t`Add Image`}
                </button>
              )}
              {step === "generate" && (
                <button
                  type="button"
                  onClick={handleGenerateSubmit}
                  disabled={!prompt.trim()}
                  className="flex items-center gap-1 text-xs font-medium rounded px-3 py-1.5 bg-purple-600 hover:bg-purple-500 text-white cursor-pointer transition-colors disabled:opacity-50"
                >
                  <Sparkles className="h-3 w-3" />
                  {t`Generate`}
                </button>
              )}
            </div>
          </div>
        )}
      </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  )
}

function MethodCard({
  icon,
  title,
  description,
  onClick,
}: {
  icon: React.ReactNode
  title: string
  description: string
  onClick: () => void
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="w-full flex items-start gap-3 rounded-lg border p-3.5 text-left hover:border-blue-500/50 hover:bg-blue-50/50 dark:hover:bg-blue-500/5 transition-colors cursor-pointer"
    >
      <div className="mt-0.5 text-muted-foreground">{icon}</div>
      <div>
        <p className="text-xs font-semibold">{title}</p>
        <p className="text-[10px] text-muted-foreground mt-0.5">{description}</p>
      </div>
    </button>
  )
}
