import { useQuery, useQueryClient } from "@tanstack/react-query"
import { collectLeafIdsInSubtree, collectPrunedLeafIds, findNode, setLeafRole } from "@adt/types"
import { api, BASE_URL } from "@/api/client"
import { toast } from "@/components/ui/sonner"
import { useApiKey, useBookStructuredTextAvailability } from "@/hooks/use-api-key"
import { useBookRun } from "@/hooks/use-book-run"
import { bookTasksKey } from "@/hooks/use-book-tasks"
import { usePage } from "@/hooks/use-pages"
import { useSectionElementActions } from "@/components/pipeline/stages/storyboard/components/useSectionElementActions"
import { selectedElementInfo, withSectionNodes, type SectioningData } from "@/components/pipeline/stages/storyboard/lib/section-element-edits"
import type { StyleEditorElementProps } from "@/components/pipeline/stages/storyboard/components/style-editor/ElementActions"
import { useCanvasEditing } from "../CanvasEditing"
import { useStoryboardTools } from "../../tools/StoryboardToolsContext"
import type { SectioningTree } from "../sectioningDraft"

export function useCanvasElementActions(label: string, remove: (dataId: string) => void) {
  const { selection, pageId, locked, sectionHtml, recordEdit, pendingSectioning, updateSectioning, select, hideLeaves, drawnFromPdf } = useCanvasEditing()
  const page = usePage(label, pageId ?? "")
  const { apiKey, hasImageProvider } = useApiKey()
  const hasStructuredTextProvider = useBookStructuredTextAvailability(label)
  const { stageState } = useBookRun()
  const storyboardRunning = stageState("storyboard") === "running" || stageState("storyboard") === "queued"
  const config = useQuery({
    queryKey: ["books", label, "config", "active"],
    queryFn: () => api.getActiveConfig(label),
    staleTime: 5 * 60 * 1000,
  })
  const textTypes = config.data?.merged?.role_types as Record<string, string> | undefined
  const queryClient = useQueryClient()
  const tools = useStoryboardTools()
  const sectionIndex = selection?.sectionIndex ?? 0
  // A page drawn from the PDF: its own pieces, to read only.
  const drawn = page.data?.renderTree?.status === "positioned" ? page.data.renderTree : null
  const tree = (drawnFromPdf ? drawn : (pendingSectioning ?? page.data?.sectioningTree ?? null)) as Pick<SectioningData, "sections"> | null
  const nodes = selection ? (tree?.sections[selection.sectionIndex]?.nodes ?? null) : null

  const hiddenIds = new Set(nodes ? collectPrunedLeafIds(nodes) : [])
  const leavesOf = (dataId: string) => {
    const node = nodes ? findNode(nodes, dataId) : null
    return node ? collectLeafIdsInSubtree(node) : []
  }
  const isHidden = (dataId: string) => {
    const leaves = leavesOf(dataId)
    return leaves.length > 0 && leaves.every((id) => hiddenIds.has(id))
  }
  const sectionHidden = !!tree?.sections[sectionIndex]?.isPruned

  const editNodes = (dataId: string, edit: (nodes: SectioningData["sections"][number]["nodes"]) => SectioningData["sections"][number]["nodes"]) =>
    updateSectioning((base) => {
      const sectioning = base as SectioningData
      const target = sectioning.sections[sectionIndex]
      if (!target) return base
      const nextNodes = edit(target.nodes)
      return nextNodes === target.nodes ? base : (withSectionNodes(sectioning, sectionIndex, nextNodes) as SectioningTree)
    })

  const actions = useSectionElementActions({
    bookLabel: label,
    pageId: pageId ?? "",
    sectionIndex,
    imagesMeta: page.data?.imagesMeta ?? [],
    apiKey,
    storyboardRunning: storyboardRunning || locked,
    hasImageProvider,
    hasStructuredTextProvider,
    updateSectioning: (updater) => updateSectioning((base) => updater(base as SectioningData) as SectioningTree),
    updateSectionHtml: (updater) => {
      const html = sectionHtml(sectionIndex)
      if (html != null) recordEdit(sectionIndex, updater(html), { reload: true })
    },
    onError: (message) => toast.error(message),
    onCropped: () => select(null),
    // The canvas follows the task: progress, the new picture, or why it failed.
    onAiImageSubmitted: () => void queryClient.invalidateQueries({ queryKey: bookTasksKey(label) }),
    onAiImageFailed: (error) => tools?.reportImageFailure(error),
    // As the eye in the layers: a picture of a hidden group comes back alone, the rest of the group stays hidden.
    toggleLeafPruned: (dataId) => hideLeaves(sectionIndex, new Set(leavesOf(dataId)), !isHidden(dataId)),
    setLeafRole: (dataId, role) => editNodes(dataId, (current) => setLeafRole(current, dataId, role)),
    deleteElement: remove,
  })

  const info = selection && tree ? selectedElementInfo(selection, nodes, (id) => `${BASE_URL}/books/${label}/images/${id}`) : null
  const elementProps: StyleEditorElementProps | null = info ? { ...actions.elementProps({ ...info, isPruned: sectionHidden || isHidden(selection!.dataId) }), ancestorPruned: sectionHidden, textTypes, ...(drawnFromPdf ? { onTogglePrune: undefined, onChangeTextType: undefined } : {}) } : null
  const panelProps: { elementProps?: StyleEditorElementProps | null } = elementProps ? { elementProps } : {}
  return { elementProps, panelProps, actions }
}
