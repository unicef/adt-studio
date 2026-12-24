import { useId } from "react"
import { Link } from "@tanstack/react-router"
import { Trans, useLingui } from "@lingui/react/macro"
import { ArrowLeft, FileWarning, Globe, KeyRound, RefreshCw } from "lucide-react"
import { BrandedSwitch } from "@/components/ui/branded-switch"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { ACCESS_CODE_MAX_LENGTH } from "@/components/pipeline/stages/publish/access-code"
import { includeStage } from "@/components/pipeline/stages/publish/setup/SettingsFields"
import { cn } from "@/lib/utils"
import { SHARING_HEX } from "../sharingStage"
import type { SharingScreenState } from "../useSharingScreen"
import { Block, BlockTitle, ChoiceRow, Note, PanelTitle, PRIMARY, QUIET, Small } from "./parts"
import { useExpiryChoices } from "./useExpiryChoices"

// eslint-disable-next-line lingui/no-unlocalized-strings -- Tailwind classes, not UI text
const SMALL_SWITCH = "h-5 w-9 [&>span]:size-4 [&>span]:data-[state=checked]:translate-x-4"

/** The questions before the first link, every one already answered. */
export function SetupPanel({ screen }: { screen: SharingScreenState }) {
  const { t } = useLingui()
  const { form, backToLink, nothingToShare } = screen
  const id = useId()
  const expiry = useExpiryChoices(t`Never`)
  const blocked = nothingToShare || !form.codeReady
  return (
    <div data-testid="sharing-setup" className="flex flex-col">
      {backToLink && (
        <Block className="gap-2.5">
          <Button variant="ghost" size="sm" className={cn(QUIET, "-ml-2.5 self-start")} onClick={backToLink}>
            <ArrowLeft aria-hidden />
            <Trans>Back to the link you had</Trans>
          </Button>
          <PanelTitle>
            <Trans>Share on a new link</Trans>
          </PanelTitle>
          <Small>
            <Trans>Readers will need the new link — the old one stays closed.</Trans>
          </Small>
        </Block>
      )}
      {nothingToShare && (
        <Block>
          <Note
            tone="attention"
            icon={FileWarning}
            testId="sharing-nothing-yet"
            title={<Trans>There's nothing to share yet</Trans>}
            body={<Trans>No page of this book is built. Build the pages in Storyboard, then come back to share them.</Trans>}
            actions={
              <Button asChild variant="outline" size="sm" className={QUIET}>
                <Link to="/pipeline/$label" params={{ label: screen.label }}>
                  <Trans>Open Storyboard</Trans>
                </Link>
              </Button>
            }
          />
        </Block>
      )}

      <Block>
        <BlockTitle id={`${id}-who`}>
          <Trans>Who can open it</Trans>
        </BlockTitle>
        <ChoiceRow
          labelledBy={`${id}-who`}
          value={form.access}
          onChange={form.setAccess}
          options={[
            { value: "code", label: t`With a code`, icon: KeyRound },
            { value: "open", label: t`Anyone with the link`, icon: Globe },
          ]}
        />
        {form.access === "code" && (
          <>
            <div className="flex items-center gap-2">
              <Input
                data-testid="sharing-code-input"
                value={form.code}
                maxLength={ACCESS_CODE_MAX_LENGTH}
                onChange={(event) => form.setCode(event.target.value)}
                aria-label={t`Access code`}
                aria-invalid={!form.codeValid}
                aria-describedby={`${id}-code`}
                autoComplete="off"
                spellCheck={false}
                className="h-10 min-w-0 flex-1 rounded-lg text-[15px] font-semibold tracking-[0.12em] uppercase"
              />
              <Button variant="ghost" className={cn(QUIET, "h-10")} onClick={form.regenerate}>
                <RefreshCw aria-hidden />
                <Trans>New code</Trans>
              </Button>
            </div>
            <Small id={`${id}-code`} className={form.codeValid ? undefined : "font-medium text-destructive"}>
              <Trans>Use 4 to 12 characters, with no spaces.</Trans>
            </Small>
          </>
        )}
      </Block>

      <Block>
        <BlockTitle id={`${id}-expiry`}>
          <Trans>Link expires</Trans>
        </BlockTitle>
        <ChoiceRow labelledBy={`${id}-expiry`} value={form.expiry} onChange={form.setExpiry} options={expiry} />
        <Small>
          <Trans>You can stop it any time.</Trans>
        </Small>
      </Block>

      {form.includeRows.length > 0 && (
        <Block>
          <BlockTitle id={`${id}-include`}>
            <Trans>What to include</Trans>
          </BlockTitle>
          <ul aria-labelledby={`${id}-include`} className="grid grid-cols-2 gap-x-6 gap-y-1">
            {form.includeRows.map((row) => {
              const Icon = includeStage(row.key).icon
              const field = `${id}-${row.key}`
              return (
                <li key={row.key} className="flex min-h-9 min-w-0 items-center gap-2">
                  <Icon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
                  <label htmlFor={field} className="flex min-w-0 flex-1 cursor-pointer flex-wrap items-baseline gap-x-2 text-[14px] leading-[18px] text-foreground">
                    <span className="min-w-0">{row.label}</span>
                    {row.heavy && (
                      <span className="text-[12px] text-muted-foreground">
                        <Trans>Large</Trans>
                      </span>
                    )}
                  </label>
                  <BrandedSwitch id={field} color={SHARING_HEX} checked={form.include[row.key]} onCheckedChange={() => form.toggleInclude(row.key)} className={SMALL_SWITCH} />
                </li>
              )
            })}
          </ul>
          <Small>
            <Trans>What you turn off is left out of the shared copy only.</Trans>
          </Small>
        </Block>
      )}

      <Block className="flex-row items-center justify-between gap-4">
        <label htmlFor={`${id}-comments`} className="min-w-0 cursor-pointer text-[14.5px] font-semibold text-foreground">
          <Trans>Let readers comment and see each other</Trans>
        </label>
        <BrandedSwitch id={`${id}-comments`} color={SHARING_HEX} checked={form.comments} onCheckedChange={form.toggleComments} className={SMALL_SWITCH} />
      </Block>

      <div className="flex flex-col gap-2.5 pt-4">
        <Button data-testid="sharing-start" className={cn(PRIMARY, "h-11 w-full text-[14.5px]")} disabled={blocked} onClick={screen.share}>
          <Globe aria-hidden />
          <Trans>Share and get a link</Trans>
        </Button>
        <Small className="text-center text-balance">
          <Trans>Readers see the book as it is now.</Trans>
          <br />
          <Trans>The code, end date and comments can change later.</Trans>
        </Small>
      </div>
    </div>
  )
}
