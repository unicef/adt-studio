import { useMemo } from "react"
import { plural } from "@lingui/core/macro"
import { useLingui } from "@lingui/react/macro"
import { displayLang } from "@/components/pipeline/stages/languages/lib/display-lang"
import { TileBadge } from "./BuiltPagesWall"
import { TextBlocksCanvas, type TextSlot } from "./TextBlocksCanvas"
import { useTextBlocks } from "./useTextBlocks"

/** Short code shown on a language chip ("FR", "PT-BR"). */
function languageChip(code: string): string {
  return code.toUpperCase()
}

/**
 * Languages' not-run canvas: each real piece of text beside one dashed slot per target language.
 * `targets` must already exclude the book's source language.
 */
export function LanguageTextCanvas({ bookLabel, targets }: { bookLabel: string; targets: readonly string[] }) {
  const { t } = useLingui()
  const data = useTextBlocks(bookLabel)

  const slots = useMemo<TextSlot[]>(
    () =>
      targets.map((code) => ({
        key: code,
        header: (
          <>
            <span className="shrink-0 rounded-md bg-muted px-1.5 py-0.5 font-mono text-[10px] font-semibold text-foreground/80">
              {languageChip(code)}
            </span>
            <span className="truncate">{displayLang(code)}</span>
          </>
        ),
      })),
    [targets],
  )

  const codes = targets.map(languageChip).join(" · ")

  return (
    <TextBlocksCanvas
      bookLabel={bookLabel}
      data={data}
      slots={slots}
      emptySlot={null}
      summary={
        targets.length > 0
          ? t`${plural(data.total, { one: "# piece of text", other: "# pieces of text" })} × ${plural(targets.length, { one: "# language", other: "# languages" })}`
          : t`${plural(data.total, { one: "# piece of text", other: "# pieces of text" })}`
      }
      note={targets.length > 0 ? t`Each one is translated into every language you picked.` : t`Pick a language on the left to see where its translation goes.`}
      noteKey={codes}
      renderPageBadge={codes ? () => <TileBadge hex="var(--tint)">{codes}</TileBadge> : undefined}
    />
  )
}
