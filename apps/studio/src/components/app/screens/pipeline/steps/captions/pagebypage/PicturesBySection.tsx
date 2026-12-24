import { Fragment, useEffect, useId, useMemo, useState, type ReactNode } from "react"
import { plural } from "@lingui/core/macro"
import { Trans, useLingui } from "@lingui/react/macro"
import type { PageDetail } from "@/api/client"
import { StepFilterTabs } from "../../shared/StepFilterTabs"
import { ALL_SECTIONS, buildImageSectionMap } from "../sectionGroups"
import type { Picture } from "./bookPictures"
import { imageIdOf } from "./pictureKey"

interface PicturesBySectionProps {
  page: PageDetail
  /** The pictures the search and the filters show. */
  pictures: readonly Picture[]
  /** Every picture of the page. */
  all: readonly Picture[]
  selectedKey: string | null
  renderPicture: (picture: Picture) => ReactNode
}

/** A page's pictures under the section each one is on, with tabs to see one section; a page with one section has neither. */
export function PicturesBySection({ page, pictures, all, selectedKey, renderPicture }: PicturesBySectionProps) {
  const { t } = useLingui()
  const id = useId()
  const [tab, setTab] = useState(ALL_SECTIONS)
  const sectionOf = useMemo(() => buildImageSectionMap(page), [page])
  const placeOf = (picture: Picture) => String(sectionOf.get(picture.id) ?? -1)
  const tree = page.sectioningTree?.sections ?? []

  // A picture picked on the page or in the list can be in another section: it has to show.
  const selected = selectedKey === null ? null : String(sectionOf.get(imageIdOf(selectedKey)) ?? -1)
  useEffect(() => {
    if (selected !== null) setTab((now) => (now === ALL_SECTIONS || now === selected ? now : ALL_SECTIONS))
  }, [selected, selectedKey])

  // A section taken out of the book shows only while pictures of it are listed.
  const sections = [
    ...tree.flatMap((section, index) => {
      const value = String(index)
      return !section.isPruned || all.some((picture) => placeOf(picture) === value) ? [{ value, name: t`Section ${index + 1}` }] : []
    }),
    ...(all.some((picture) => placeOf(picture) === "-1") ? [{ value: "-1", name: t`Other images` }] : []),
  ]
  if (sections.length < 2) return pictures.map(renderPicture)

  const open = sections.some((section) => section.value === tab) ? tab : ALL_SECTIONS
  const shown = open === ALL_SECTIONS ? sections : sections.filter((section) => section.value === open)
  return (
    <>
      <StepFilterTabs
        look="plain"
        ariaLabel={t`Show section`}
        value={open}
        onChange={setTab}
        options={[{ value: ALL_SECTIONS, label: t`All` }, ...sections.map(({ value, name }) => ({ value, label: name }))]}
        className="mx-3 mb-2 flex-wrap"
      />
      {shown.map(({ value, name }) => {
        const here = pictures.filter((picture) => placeOf(picture) === value)
        const total = all.filter((picture) => placeOf(picture) === value).length
        const headingId = `${id}${value}`
        if (open !== ALL_SECTIONS)
          return (
            <Fragment key={value}>
              {here.length > 0 ? here.map(renderPicture) : <p className="px-3.5 py-3 text-[13.5px] text-muted-foreground">{total === 0 ? <Trans>No images in this section</Trans> : <Trans>No pictures in this section match.</Trans>}</p>}
            </Fragment>
          )
        // The search or a filter hides all of its pictures: the section doesn't have none.
        if (here.length === 0 && total > 0) return null
        return (
          <section key={value} aria-labelledby={headingId}>
            <h3 id={headingId} className="flex items-baseline gap-2 px-3.5 pt-2 pb-1 text-[14px]">
              <span className="font-semibold text-foreground">{name}</span>
              <span className="text-[13.5px] text-muted-foreground tabular-nums">{here.length === 0 ? <Trans>No pictures</Trans> : t`${plural(here.length, { one: "# picture", other: "# pictures" })}`}</span>
            </h3>
            {here.map(renderPicture)}
          </section>
        )
      })}
    </>
  )
}
