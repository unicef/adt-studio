import type { ComponentType, ReactNode } from "react"
import * as Menu from "@radix-ui/react-dropdown-menu"
import { useLingui } from "@lingui/react/macro"
import { ArrowDownToLine, ArrowUpToLine, Check, Code, Copy, Eye, EyeOff, ImagePlus, MoreHorizontal, Puzzle, RefreshCw, Trash2 } from "lucide-react"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { cn } from "@/lib/utils"
import { useCanvasEditing } from "../editing/CanvasEditing"
import { MORE_TOOLS_ID } from "./RebuildPageDialog"
import { useStoryboardTools } from "./StoryboardToolsContext"

interface Tool {
  key: string
  icon: ComponentType<{ className?: string }>
  label: string
  detail: string | null
  blocked: string | null
  pressed?: boolean
  danger?: boolean
  run: () => void
}

const shellClass = "flex h-8 items-center gap-0.5 rounded-lg border bg-card/85 p-0.5 shadow-sm backdrop-blur-sm"
const iconButtonClass =
  "grid size-7 place-items-center rounded-md text-muted-foreground transition-[color,background-color,opacity] duration-150 hover:bg-muted hover:text-foreground aria-pressed:bg-amber-100 aria-pressed:text-amber-700 dark:aria-pressed:bg-amber-500/15 dark:aria-pressed:text-amber-300 aria-disabled:cursor-not-allowed aria-disabled:opacity-40 aria-disabled:hover:bg-transparent aria-disabled:hover:text-muted-foreground data-[state=open]:bg-muted data-[state=open]:text-foreground"
export const itemClass =
  "flex cursor-default items-start gap-2.5 rounded-md px-2 py-1.5 text-[13px] outline-none transition-[background-color,opacity] duration-150 data-[highlighted]:bg-muted data-[disabled]:opacity-55"
export const menuClass =
  "z-50 max-h-[var(--radix-dropdown-menu-content-available-height)] w-[300px] overflow-y-auto rounded-xl border bg-popover p-1.5 text-popover-foreground shadow-lg animate-in fade-in zoom-in-95 duration-150 motion-reduce:animate-none"

function useTools() {
  const { t } = useLingui()
  const editing = useCanvasEditing()
  const tools = useStoryboardTools()
  if (!tools) return null
  const { current, currentHasHtml, storyboardRunning, generating, agentAvailable, htmlOpen } = tools
  const sectionNumber = current ? current.sectionIndex + 1 : 0
  const busy = storyboardRunning
    ? t`Wait for the storyboard to finish building`
    : generating
      ? t`Wait for the activity to finish generating`
      : editing.lockReason

  const prune: Tool = {
    key: "prune",
    icon: current?.isPruned ? Eye : EyeOff,
    label: current?.isPruned ? t`Restore section` : t`Prune section`,
    detail: current
      ? current.isPruned
        ? t`Put section ${sectionNumber} back in the reading flow`
        : t`Hide section ${sectionNumber} from the reading flow`
      : null,
    blocked: !current ? t`This page has no sections yet` : tools.fixedPage ?? busy ?? (editing.saving ? t`Saving…` : null),
    pressed: !!current?.isPruned,
    run: () => current && editing.togglePruned(current.sectionIndex),
  }
  const html: Tool = {
    key: "html",
    icon: Code,
    label: t`HTML source`,
    detail: null,
    blocked: htmlOpen ? null : !current || !currentHasHtml ? t`This section has no rendered HTML yet` : busy,
    pressed: htmlOpen,
    run: () => tools.setHtmlOpen(!htmlOpen),
  }
  const rebuild: Tool = {
    key: "rebuild",
    icon: RefreshCw,
    label: t`Rebuild this page…`,
    detail: null,
    blocked: tools.rebuildBlocked,
    run: tools.openRebuild,
  }
  const generate: Tool = {
    key: "generate",
    icon: Puzzle,
    label: t`An activity…`,
    detail: t`Describe it and an agent adds it`,
    blocked: !agentAvailable
      ? t`Connect an AI provider that can run agents in Settings`
      : busy ?? (editing.dirty || editing.saving ? t`Save or discard your changes first` : null),
    run: tools.openGenerate,
  }

  const image: Tool = {
    key: "image",
    icon: ImagePlus,
    label: t`An image…`,
    detail: current ? t`At the end of section ${sectionNumber}` : null,
    blocked: tools.addImageBlocked,
    run: tools.openAddImage,
  }
  const rebuildSection: Tool = {
    key: "rebuild-section",
    icon: RefreshCw,
    label: t`Rebuild this section…`,
    detail: null,
    blocked: tools.sectionRebuildBlocked,
    run: tools.openSectionRebuild,
  }
  const shared = tools.sectionActionsBlocked
  const merges = tools.mergeTargets.map((target): Tool => {
    const up = target.direction === "prev"
    const otherPage = target.page?.pageNumber
    return {
      key: `merge-${target.direction}`,
      icon: up ? ArrowUpToLine : ArrowDownToLine,
      label: !target.page
        ? up
          ? t`Merge with previous`
          : t`Merge with next`
        : up
          ? t`Merge with last section of page ${otherPage}`
          : t`Merge with first section of page ${otherPage}`,
      detail: target.page ? t`Both pages are rebuilt` : null,
      blocked: shared ?? target.blocked ?? null,
      run: () => tools.askMerge(target),
    }
  })
  const duplicate: Tool = { key: "duplicate", icon: Copy, label: t`Duplicate`, detail: null, blocked: shared, run: tools.duplicateSection }
  const remove: Tool = { key: "delete", icon: Trash2, label: t`Delete section…`, detail: null, blocked: shared, danger: true, run: tools.askDelete }

  return {
    prune,
    groups: [
      { key: "page", label: t`This page`, tools: [rebuild], note: null },
      {
        key: "section",
        label: current ? t`Section ${sectionNumber}` : t`This section`,
        // One reason for merge, duplicate and delete: said once, under the group's name.
        note: current ? shared : null,
        tools: [rebuildSection, html, ...merges, ...(current ? [duplicate, remove] : [])],
      },
      { key: "create", label: t`Add to this page`, tools: [image, generate], note: null },
    ],
  }
}

function GroupLabel({ children }: { children: ReactNode }) {
  return <Menu.Label className="px-2 pb-1 pt-2 text-[10.5px] font-semibold uppercase tracking-[0.09em] text-muted-foreground">{children}</Menu.Label>
}

function ToolItem({ tool, said }: { tool: Tool; /** The reason already written above the group. */ said: string | null }) {
  const note = tool.blocked && tool.blocked === said ? null : tool.blocked ?? tool.detail
  return (
    <Menu.Item className={itemClass} disabled={!!tool.blocked} title={tool.blocked ?? undefined} onSelect={tool.run}>
      <tool.icon className={cn("mt-0.5 size-3.5 shrink-0", tool.danger ? "text-destructive" : "text-muted-foreground")} />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className={cn(tool.danger && "text-destructive")}>{tool.label}</span>
        {note && (
          <span
            className={cn(
              "text-[11.5px] leading-snug",
              tool.blocked ? "text-amber-700 dark:text-amber-400" : "text-muted-foreground",
            )}
          >
            {note}
          </span>
        )}
      </span>
      {tool.pressed && <Check className="mt-0.5 size-3.5 shrink-0 text-foreground" />}
    </Menu.Item>
  )
}

export function StoryboardTools() {
  const { t } = useLingui()
  const tools = useTools()
  if (!tools) return null
  const { prune, groups } = tools
  return (
    <div role="toolbar" aria-label={t`Storyboard tools`} className={shellClass}>
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            aria-label={prune.label}
            aria-pressed={prune.pressed}
            aria-disabled={!!prune.blocked || undefined}
            onClick={() => {
              if (!prune.blocked) prune.run()
            }}
            className={iconButtonClass}
          >
            <prune.icon className="size-3.5" />
          </button>
        </TooltipTrigger>
        <TooltipContent side="bottom" className="flex max-w-[240px] flex-col items-start gap-0.5">
          <span className="font-medium">{prune.label}</span>
          {(prune.blocked ?? prune.detail) && <span className="opacity-75">{prune.blocked ?? prune.detail}</span>}
        </TooltipContent>
      </Tooltip>
      <Menu.Root modal={false}>
        <Menu.Trigger asChild>
          <button id={MORE_TOOLS_ID} type="button" aria-label={t`More storyboard tools`} title={t`More tools`} className={iconButtonClass}>
            <MoreHorizontal className="size-4" />
          </button>
        </Menu.Trigger>
        <Menu.Portal>
          <Menu.Content
            side="bottom"
            align="start"
            sideOffset={8}
            collisionPadding={12}
            collisionBoundary={typeof document === "undefined" ? undefined : document.getElementById("pipeline-canvas")}
            className={menuClass}
          >
            {groups.map((group, index) => (
              <Menu.Group key={group.key}>
                {index > 0 && <Menu.Separator className="my-1 h-px bg-border" />}
                <GroupLabel>{group.label}</GroupLabel>
                {group.note && <p className="px-2 pb-1 text-[11.5px] leading-snug text-amber-700 dark:text-amber-400">{group.note}</p>}
                {group.tools.map((tool) => (
                  <ToolItem key={tool.key} tool={tool} said={group.note ?? null} />
                ))}
              </Menu.Group>
            ))}
          </Menu.Content>
        </Menu.Portal>
      </Menu.Root>
    </div>
  )
}
