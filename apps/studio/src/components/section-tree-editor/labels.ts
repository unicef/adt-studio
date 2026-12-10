import { createContext, useContext } from "react"

/**
 * How the role tree names roles and structures. Default: the technical key (the Sectioning settings and today's
 * page view). The Sectioning page view's "Edit text and roles" passes friendly words (design §1.2, SF15).
 */
export interface TreeLabels {
  role: (key: string) => string
  structure: (key: string) => string
}

const identity: TreeLabels = { role: (key) => key, structure: (key) => key }

export const TreeLabelsContext = createContext<TreeLabels>(identity)

export const useTreeLabels = () => useContext(TreeLabelsContext)
