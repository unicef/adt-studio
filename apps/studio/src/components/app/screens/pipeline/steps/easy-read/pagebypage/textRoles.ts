import { msg } from "@lingui/core/macro"
import type { MessageDescriptor } from "@lingui/core"
import type { PageDetail } from "@/api/client"

/** The few text roles worth a tag on a text card; any other role gets none. */
export function roleTag(role: string | null | undefined): MessageDescriptor | null {
  if (!role) return null
  if (/heading|title/.test(role)) return msg`Heading`
  if (/caption|image_associated|image_overlay/.test(role)) return msg`Caption`
  if (role.startsWith("activity")) return msg`Activity`
  return null
}

interface TreeNode {
  nodeId?: string
  role?: string | null
  children?: TreeNode[]
  nodes?: TreeNode[]
}

/** Each text node's role on a page, from its sectioning tree (`nodeId` → role). */
export function rolesOf(page: PageDetail | undefined): ReadonlyMap<string, string> {
  const roles = new Map<string, string>()
  const tree = page?.sectioningTree as { sections?: TreeNode[] } | null | undefined
  const walk = (node: TreeNode) => {
    if (node.nodeId && node.role) roles.set(node.nodeId, node.role)
    for (const child of node.children ?? []) walk(child)
    for (const child of node.nodes ?? []) walk(child)
  }
  for (const section of tree?.sections ?? []) walk(section)
  return roles
}
