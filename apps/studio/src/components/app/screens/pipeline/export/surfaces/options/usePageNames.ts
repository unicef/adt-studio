import { useLingui } from "@lingui/react/macro"
import { usePages } from "@/hooks/use-pages"

export interface PageNames {
  /** "31", or the page's id when the book no longer lists it. */
  number: (pageId: string) => string
  /** "Page 31" */
  page: (pageId: string) => string
  /** "Page 31", or "Pages 31, 32" */
  pages: (pageIds: string[]) => string
  /** "Page 31 · Section 2" */
  section: (sectionId: string) => string
}

/** Pages and sections as a person knows them, for lists that carry the book's internal ids. */
export function usePageNames(label: string): PageNames {
  const { t } = useLingui()
  const { data: pages } = usePages(label)
  const number = (pageId: string) => String(pages?.find((page) => page.pageId === pageId)?.pageNumber ?? pageId)
  const page = (pageId: string) => t`Page ${number(pageId)}`
  return {
    number,
    page,
    pages: (pageIds) => (pageIds.length === 1 ? page(pageIds[0]) : t`Pages ${pageIds.map(number).join(", ")}`),
    section: (sectionId) => {
      const owner = pages?.find((candidate) => candidate.sections.some((section) => section.sectionId === sectionId))
      if (!owner) return sectionId
      const position = owner.sections.findIndex((section) => section.sectionId === sectionId) + 1
      return `${page(owner.pageId)} · ${t`Section ${position}`}`
    },
  }
}
