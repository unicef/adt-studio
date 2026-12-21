import { Link } from "@tanstack/react-router"
import { plural } from "@lingui/core/macro"
import { Trans, useLingui } from "@lingui/react/macro"
import { ArrowUpRight, FolderUp, KeyRound, Loader2 } from "lucide-react"
import { BASE_URL, type BookDetail } from "@/api/client"
import { Button } from "@/components/ui/button"
import { BookModelSettings } from "@/components/pipeline/stages/book/BookModelSettings"
import { HistoryRecoveryPanel } from "@/components/pipeline/stages/book/HistoryRecoveryPanel"
import { ScreenFallback } from "@/components/app/ui/ScreenFallback"
import { SETTINGS_PATHS } from "@/components/app/screens/settings/nav"
import { SettingRow, SettingsCard, SettingsHeading, SettingsLead } from "@/components/app/screens/settings/ui"
import { useExportWatcher } from "@/hooks/use-export-watcher"
import { useSourcePdfInfo } from "@/hooks/use-source-pdf-info"
import { BookInfoSection } from "./BookInfoSection"
import { BookLanguagesSection } from "./BookLanguagesSection"

export interface BookSettingsBodyProps {
  label: string
  book: BookDetail | undefined
  bookError: Error | null
  section: string
}

const LINK_BUTTON = "flex h-9 shrink-0 items-center gap-2 rounded-lg border bg-card px-3 text-[13px] font-medium transition-colors hover:bg-muted"

export function BookSettingsBody({ label, book, bookError, section }: BookSettingsBodyProps) {
  if (section === "source-pdf") return <SourcePdfSection label={label} />
  if (section === "languages") return <BookLanguagesSection label={label} book={book} />
  if (section === "models") return <ModelsSection label={label} />
  if (section === "book-file") return <BookFileSection label={label} />
  if (!book) return <ScreenFallback error={bookError} />
  return <BookInfoSection label={label} book={book} />
}

function SourcePdfSection({ label }: { label: string }) {
  const { t } = useLingui()
  const { data, isError } = useSourcePdfInfo(label)
  return (
    <>
      <SettingsHeading>
        <Trans>Source PDF</Trans>
      </SettingsHeading>
      <SettingsLead>
        <Trans>The file this book was made from. It never changes.</Trans>
      </SettingsLead>
      <SettingsCard>
        <SettingRow
          title={<Trans>Original file</Trans>}
          subtitle={data ? t`${plural(data.pageCount, { one: "# page", other: "# pages" })}` : isError ? <Trans>The PDF could not be read.</Trans> : <Trans>Reading the PDF…</Trans>}
        >
          <a href={`${BASE_URL}/books/${label}/source-pdf`} target="_blank" rel="noreferrer" className={LINK_BUTTON}>
            <Trans>Open the PDF</Trans>
            <ArrowUpRight aria-hidden className="size-3.5 text-muted-foreground" />
          </a>
        </SettingRow>
      </SettingsCard>
    </>
  )
}

function ModelsSection({ label }: { label: string }) {
  return (
    <>
      <SettingsHeading>
        <Trans>AI access and models</Trans>
      </SettingsHeading>
      <SettingsLead>
        <Trans>The credentials and models ADT Studio uses when it runs AI steps for this book.</Trans>
      </SettingsLead>
      <SettingsCard className="mb-7">
        <SettingRow
          title={<Trans>Provider credentials</Trans>}
          subtitle={<Trans>Keys are shared by every book on this machine and are sent only with run requests.</Trans>}
        >
          <Link to={SETTINGS_PATHS.providers} className={LINK_BUTTON}>
            <KeyRound aria-hidden className="size-4" />
            <Trans>Open AI providers</Trans>
          </Link>
        </SettingRow>
      </SettingsCard>
      <BookModelSettings bookLabel={label} compact />
    </>
  )
}

function BookFileSection({ label }: { label: string }) {
  const watcher = useExportWatcher()
  const exporting = watcher.isPreparing && watcher.preparingFormat === "project"
  return (
    <>
      <SettingsHeading>
        <Trans>Book file</Trans>
      </SettingsHeading>
      <SettingsLead>
        <Trans>Everything for this book is in one folder.</Trans>
      </SettingsLead>
      <SettingsCard className="mb-7">
        <SettingRow
          title={<Trans>Export the project</Trans>}
          subtitle={<Trans>A .zip with the PDF, every step's output and every version.</Trans>}
        >
          <Button type="button" variant="outline" disabled={watcher.isPreparing} onClick={() => watcher.startExport("project")} className="h-9 rounded-lg px-3 text-[13px] font-medium">
            {exporting ? <Loader2 aria-hidden className="size-4 animate-spin" /> : <FolderUp aria-hidden className="size-4" />}
            <Trans>Export .zip</Trans>
          </Button>
        </SettingRow>
        <SettingRow title={<Trans>Folder</Trans>} subtitle={<Trans>Its name in your books folder.</Trans>}>
          <span className="max-w-[300px] text-[13px] font-medium break-all">{label}</span>
        </SettingRow>
      </SettingsCard>
      {/* Develop's repair tool for damaged history; its "Inspect history" links open this section. */}
      <HistoryRecoveryPanel bookLabel={label} />
    </>
  )
}
