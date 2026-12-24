import type { ReactNode } from "react"

/** What the guide says about one choice of a setting. */
export interface GuideOption {
  title: ReactNode
  text: ReactNode
  /** One whole sentence with its subject in `<b>`: "Good for <b>storybooks</b>". */
  goodFor?: ReactNode
  /** Marks a choice that is made by AI. */
  ai?: boolean
}

/** The guide of one setting on a start page: a picture and one or two sentences for each of its choices. */
export interface Guide<K extends string = string> {
  /** "<step>.<setting>", unique in the app. */
  id: string
  /** The setting's name, the same words as on its control. */
  name: ReactNode
  options: Readonly<Record<K, GuideOption>>
  /** A pick between options: the guide says whether the one on show is the selected one. */
  choice?: boolean
  picture: (option: K) => ReactNode
}

/** Lets TypeScript read the option names from the object. */
export function defineGuide<K extends string>(guide: Guide<K>): Guide<K> {
  return guide
}

/** The id of a choice's hidden text: its control points at it with `aria-describedby`. */
export function guideTextId<K extends string>(guide: Guide<K>, option: K): string {
  return `guide-${guide.id.replace(".", "-")}-${option}`
}
