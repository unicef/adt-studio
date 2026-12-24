import { useCallback, useEffect, useMemo, useState } from "react"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { useLingui } from "@lingui/react/macro"
import { api, BASE_URL, type PageDetail } from "@/api/client"
import { useApiKey } from "@/hooks/use-api-key"
import { useSaveImageClassification } from "@/hooks/use-page-mutations"
import { usePendingChanges } from "@/components/pipeline/components/change-summary"
import type { SegmentRegion } from "@/components/pipeline/stages/storyboard/components/SegmentPreviewDialog"

export type ImageClassData = NonNullable<PageDetail["imageClassification"]>

export interface SegmentPreviewState {
  imageId: string
  imageSrc: string
  imageWidth: number
  imageHeight: number
  regions: SegmentRegion[]
}

/** Append ids not already listed, kept. Returns `data` itself when none are new. */
function appendImages(data: ImageClassData, imageIds: readonly string[]): ImageClassData {
  const present = new Set(data.images.map((img) => img.imageId))
  const added = imageIds.filter((id) => !present.has(id))
  if (added.length === 0) return data
  return { ...data, images: [...data.images, ...added.map((imageId) => ({ imageId, isPruned: false }))] }
}

/** A picture to put on the page: ones the book already has, a file, or a piece cut from the page itself. */
export type AddImageSource = { existing: string[] } | { file: File } | { crop: Blob }

/** The add-a-picture dialog, or the page to cut one from. */
export type AddImageStep = "choose" | "crop"

export function extractedImageUrl(label: string, imageId: string, cacheKey?: number): string {
  // eslint-disable-next-line lingui/no-unlocalized-strings
  const bust = cacheKey ? `?v=${cacheKey}` : ""
  return `${BASE_URL}/books/${label}/images/${imageId}${bust}`
}


export function useExtractImages(
  label: string,
  pageId: string,
  page: PageDetail | undefined,
  blocked: boolean,
  options: { autoSave?: boolean } = {},
) {
  const autoSave = options.autoSave === true
  const { t } = useLingui()
  const { apiKey } = useApiKey()
  const queryClient = useQueryClient()
  const [pendingImageData, setPendingImageData] = useState<ImageClassData | null>(null)
  const [cropTargetId, setCropTargetId] = useState<string | null>(null)
  const [segmentPreview, setSegmentPreview] = useState<SegmentPreviewState | null>(null)
  const [segmentError, setSegmentError] = useState<string | null>(null)
  const [cacheKey, setCacheKey] = useState(0)
  const [addStep, setAddStep] = useState<AddImageStep | null>(null)

  const serverData = page?.imageClassification ?? null
  const effective = pendingImageData ?? serverData

  const pending = usePendingChanges({
    prev: serverData?.images ?? [],
    next: pendingImageData?.images,
    keyOf: (i) => i.imageId,
    isEqual: (a, b) => !!a.isPruned === !!b.isPruned,
    classifyChanged: (before, after) =>
      after.isPruned && !before.isPruned ? "pruned" : "restored",
    includeAddRemove: false,
    noun: { one: t`image`, other: t`images` },
  })

  const invalidatePage = async () => {
    await queryClient.invalidateQueries({ queryKey: ["books", label, "pages", pageId] })
    void queryClient.invalidateQueries({ queryKey: ["books", label, "pages"] })
  }

  const save = useSaveImageClassification(label, pageId)

  // Results view a/b (auto-save): keep / leave out saves at once, with Undo until the next change.
  const [lastSnapshot, setLastSnapshot] = useState<{ at: number; before: ImageClassData } | null>(null)
  const saveChanges = () => {
    if (!pendingImageData || blocked) return
    const before = serverData
    save.mutate(pendingImageData, {
      onSuccess: () => {
        setPendingImageData(null)
        if (autoSave && before) setLastSnapshot({ at: Date.now(), before })
      },
    })
  }
  const { mutate: saveMutate, isPending: savePending, isError: saveFailed } = save

  // Adding saves a new version of the list, the record Recrop and Split write. A file or a cut piece is created and
  // listed in one request (`addToPage`): a failure leaves nothing behind, so a retry never doubles the picture.
  const add = useMutation({
    mutationFn: async (source: AddImageSource): Promise<string[]> => {
      if (blocked || savePending) throw new Error(t`Please wait for the current operation to finish`)
      if ("file" in source) return [(await api.uploadNewImage(label, pageId, source.file, { addToPage: true })).imageId]
      // The page id is the piece's source: stored as `{pageId}_crop{N}`.
      if ("crop" in source) return [(await api.uploadCroppedImage(label, pageId, pageId, source.crop, { addToPage: true })).imageId]
      if (!serverData) return []
      const next = appendImages(serverData, source.existing)
      if (next !== serverData) await api.updateImageClassification(label, pageId, next)
      return source.existing
    },
    onSuccess: async (imageIds) => {
      // A choice still to save, and Undo, keep the new picture.
      setPendingImageData((prev) => prev && appendImages(prev, imageIds))
      setLastSnapshot((prev) => prev && { ...prev, before: appendImages(prev.before, imageIds) })
      setAddStep(null)
      await invalidatePage()
      void queryClient.invalidateQueries({ queryKey: ["books", label, "images"] })
    },
  })
  const adding = add.isPending
  useEffect(() => {
    if (!autoSave || !pendingImageData || blocked || savePending || saveFailed || adding) return
    const before = serverData
    saveMutate(pendingImageData, {
      onSuccess: () => {
        setPendingImageData(null)
        if (before) setLastSnapshot({ at: Date.now(), before })
      },
    })
  }, [autoSave, pendingImageData, blocked, savePending, saveFailed, adding, saveMutate, serverData])
  const lastChange = useMemo(
    () =>
      // Undo stays until the next edit: a new pending change hides it, its save replaces it.
      lastSnapshot && !pendingImageData
        ? {
            at: lastSnapshot.at,
            kind: "saved" as const,
            undo: () => {
              setLastSnapshot(null)
              setPendingImageData(lastSnapshot.before)
            },
          }
        : null,
    [lastSnapshot, pendingImageData],
  )

  const discardChanges = useCallback(() => setPendingImageData(null), [])
  const openCrop = useCallback((imageId: string) => setCropTargetId(imageId), [])
  const closeCrop = useCallback(() => setCropTargetId(null), [])

  const togglePrune = useCallback(
    (imageId: string) => {
      setPendingImageData((prev) => {
        const base = prev ?? serverData
        if (!base) return prev
        return {
          ...base,
          images: base.images.map((img) =>
            img.imageId === imageId
              ? { ...img, isPruned: !img.isPruned, reason: img.isPruned ? undefined : "manual" }
              : img,
          ),
        }
      })
    },
    [serverData],
  )

  const recrop = useMutation({
    mutationFn: async ({ imageId, blob }: { imageId: string; blob: Blob }) => {
      const result = await api.uploadCroppedImage(label, pageId, imageId, blob)
      const base = pendingImageData ?? serverData
      if (base) {
        await api.updateImageClassification(label, pageId, {
          ...base,
          images: base.images.map((img) =>
            img.imageId === imageId ? { ...img, imageId: result.imageId } : img,
          ),
        })
      }
    },
    onSuccess: async () => {
      await invalidatePage()
      setPendingImageData(null)
      setCacheKey((n) => n + 1)
      setCropTargetId(null)
    },
  })

  const segment = useMutation({
    mutationFn: async (imageId: string) => {
      const result = await api.segmentImage(label, imageId, pageId, apiKey)
      const width = result.imageWidth
      const height = result.imageHeight
      if (!width || !height) throw new Error(t`Could not read image dimensions`)
      const regions: SegmentRegion[] =
        result.regions && result.regions.length > 0
          ? result.regions
          : [{ label: t`Region`, cropLeft: 0, cropTop: 0, cropRight: width, cropBottom: height }]
      return { imageId, imageWidth: width, imageHeight: height, regions }
    },
    onMutate: () => setSegmentError(null),
    onSuccess: (data) =>
      setSegmentPreview({ ...data, imageSrc: extractedImageUrl(label, data.imageId) }),
    onError: (err) =>
      setSegmentError(err instanceof Error ? err.message : t`Segmentation failed`),
  })

  const applySegmentation = useMutation({
    mutationFn: async ({
      imageId,
      regions,
    }: {
      imageId: string
      regions: SegmentRegion[]
    }) => {
      const result = await api.applySegmentation(label, imageId, pageId, regions)
      if (!result.segments || result.segments.length === 0) {
        throw new Error(t`Segmentation produced no valid segments`)
      }
      const base = pendingImageData ?? serverData
      if (base) {
        await api.updateImageClassification(label, pageId, {
          ...base,
          images: base.images.flatMap((img) =>
            img.imageId === imageId
              ? [
                  { ...img, isPruned: true, reason: "segmented" },
                  ...result.segments.map((seg) => ({ imageId: seg.imageId, isPruned: false })),
                ]
              : [img],
          ),
        })
      }
    },
    onMutate: () => setSegmentError(null),
    onSuccess: async () => {
      await invalidatePage()
      setPendingImageData(null)
      setCacheKey((n) => n + 1)
      setSegmentPreview(null)
    },
    onError: (err) =>
      setSegmentError(err instanceof Error ? err.message : t`Segmentation apply failed`),
  })

  return {
    effective,
    pendingImageData,
    lastChange,
    pendingLabel: pending.label,
    pendingLabelKey: pending.labelKey,
    isDirty: pending.hasChanges,
    cacheKey,
    save,
    saveChanges,
    discardChanges,
    togglePrune,
    cropTargetId,
    openCrop,
    closeCrop,
    recrop,
    add,
    addStep,
    setAddStep,
    segment,
    segmentingId: segment.isPending ? (segment.variables ?? null) : null,
    segmentPreview,
    closeSegmentPreview: () => setSegmentPreview(null),
    applySegmentation,
    segmentError,
    dismissSegmentError: () => setSegmentError(null),
  }
}

export type ExtractImagesApi = ReturnType<typeof useExtractImages>
