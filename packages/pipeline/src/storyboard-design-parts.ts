import fs from "node:fs"
import path from "node:path"
import {
  PART_STORYBOARD_DESIGN_FILE,
  PartStoryboardDesign,
  STORYBOARD_DESIGN_ITEM_ID,
  STORYBOARD_DESIGN_NODE,
  StoryboardDesign,
} from "@adt/types"
import type { Storage } from "@adt/storage"
import { requiredPartRange } from "./sectioning-window.js"
import { readStoryboardDesign } from "./storyboard-design.js"

function readDistributedDesign(bookDir: string): PartStoryboardDesign | undefined {
  const file = path.join(bookDir, PART_STORYBOARD_DESIGN_FILE)
  if (!fs.existsSync(file)) return undefined
  try {
    return PartStoryboardDesign.safeParse(JSON.parse(fs.readFileSync(file, "utf8"))).data
  } catch (error) {
    if (error instanceof SyntaxError) return undefined
    throw error
  }
}

export function preparePartStoryboardDesign(bookDir: string, storage: Storage): { isPart: boolean } {
  if (!requiredPartRange(bookDir)) return { isPart: false }
  const distributed = readDistributedDesign(bookDir)
  const design = StoryboardDesign.safeParse(distributed?.versions[distributed.selected]).data
  if (!distributed || !design) return { isPart: true }
  storage.transaction(() => {
    const current = readStoryboardDesign(storage)
    if (current?.design.fingerprint === design.fingerprint) return
    const versions = current ? [design] : distributed.versions
    const stored = versions.map((version) => storage.putNodeData(STORYBOARD_DESIGN_NODE, STORYBOARD_DESIGN_ITEM_ID, version))
    storage.setCurrentNodeVersion(STORYBOARD_DESIGN_NODE, STORYBOARD_DESIGN_ITEM_ID, stored[current ? 0 : distributed.selected])
  })
  return { isPart: true }
}

export function observePartStoryboardDesign(bookDir: string, storage: Storage): { design?: StoryboardDesign } | undefined {
  if (!requiredPartRange(bookDir)) return undefined
  const distributed = readDistributedDesign(bookDir)
  const design = StoryboardDesign.safeParse(distributed?.versions[distributed.selected]).data
  return { design: design ?? readStoryboardDesign(storage)?.design }
}
