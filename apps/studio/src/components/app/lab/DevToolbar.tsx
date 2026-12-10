import { useEffect, useRef, useState, type ReactNode } from "react"
import { useLingui } from "@lingui/react/macro"
import { ChevronDown, FlaskConical, GripVertical, X } from "lucide-react"
import { createPersistentStore } from "@/hooks/create-persistent-store"
import { useToolbarDrag } from "./useToolbarDrag"

export interface LabOption {
  value: string
  label: ReactNode
  /** Short description, shown as the option's tooltip. */
  hint?: string
}

export interface LabControl {
  key: string
  id?: string
  label: ReactNode
  options: LabOption[]
  cycle?: boolean
}

export interface LabAction {
  key: string
  label: string
  icon?: ReactNode
  onClick: () => void
}

export interface LabGroup {
  key: string
  label: ReactNode
  icon?: ReactNode
  controls: LabControl[]
  note?: ReactNode
  content?: ReactNode
}

export type LabValues = Record<string, string>

export interface LabToggle {
  label: string
  hint: string
  on: boolean
  onChange: (on: boolean) => void
}

const hiddenStore = createPersistentStore<boolean>("adt.lab.toolbar-hidden", false, (value): value is boolean => typeof value === "boolean")
const collapsedStore = createPersistentStore<boolean>("adt.lab.toolbar-collapsed", false, (value): value is boolean => typeof value === "boolean")
const groupStore = createPersistentStore<string>("adt.lab.toolbar-group", "", (value): value is string => typeof value === "string")

function Segment({
  control,
  value,
  onChange,
  targeted = false,
}: {
  control: LabControl
  value: string
  onChange: (value: string) => void
  targeted?: boolean
}) {
  return (
    <div
      role="radiogroup"
      aria-label={typeof control.label === "string" ? control.label : control.key}
      className={
        "flex flex-wrap items-center gap-0.5 rounded-xl bg-white/5 p-1 ring-1 transition-[box-shadow] duration-200 " +
        (targeted ? "ring-white/35" : "ring-transparent")
      }
    >
      <span className="w-full px-1.5 pt-0.5 pb-1 text-[10px] font-semibold uppercase tracking-[0.08em] text-white/45">{control.label}</span>
      {control.options.map((option) => {
        const active = option.value === value
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={() => onChange(option.value)}
            title={option.hint}
            className={
              "h-7 whitespace-nowrap rounded-full px-2.5 text-[12px] font-semibold transition-[background-color,color,transform] duration-150 ease-out active:scale-[0.97] motion-reduce:transition-none " +
              (active ? "bg-white text-zinc-900 shadow-sm" : "text-white/70 hover:bg-white/10 hover:text-white")
            }
          >
            {option.label}
          </button>
        )
      })}
    </div>
  )
}

export function MoveGrip({ drag, label, pointer = true }: { drag: ReturnType<typeof useToolbarDrag>; label: string; pointer?: boolean }) {
  const { t } = useLingui()
  return (
    <button
      type="button"
      {...(pointer ? drag.handleProps : {})}
      {...drag.gripProps}
      aria-label={label}
      title={t`Drag to move · double-click to reset`}
      className="grid h-8 w-5 shrink-0 cursor-grab touch-none place-items-center rounded-[10px] text-white/40 transition-[background-color,color] duration-150 ease-out hover:bg-white/10 hover:text-white/80 in-data-dragging:cursor-grabbing in-data-dragging:text-white"
    >
      <GripVertical className="size-3.5" />
    </button>
  )
}

export function DevToolbar({
  controls,
  groups = [],
  values,
  onChange,
  actions = [],
  note,
  toggle,
}: {
  controls: LabControl[]
  groups?: LabGroup[]
  values: LabValues
  onChange: (key: string, value: string) => void
  actions?: LabAction[]
  note?: ReactNode
  toggle?: LabToggle
}) {
  const { t } = useLingui()
  const [hidden, setHidden] = hiddenStore.use()
  const [groupKey, setGroupKey] = groupStore.use()
  const [collapsed, setCollapsed] = collapsedStore.use()
  const [shown, setShown] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const frame = useRef<HTMLDivElement>(null)
  const drag = useToolbarDrag(frame, "adt.lab.toolbar-offset", "right")
  const group = groups.find((candidate) => candidate.key === groupKey) ?? groups[0]
  const groupControls = group?.controls ?? []
  const cycled = groupControls.find((control) => control.cycle) ?? controls.find((control) => control.cycle) ?? groupControls[0] ?? controls[0]
  const [targetIndex, setTargetIndex] = useState(0)
  const targeted = groupControls.length > 0 ? groupControls[targetIndex % groupControls.length] : undefined

  useEffect(() => {
    const id = requestAnimationFrame(() => setShown(true))
    return () => cancelAnimationFrame(id)
  }, [])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.altKey && !event.metaKey && !event.ctrlKey && event.key.startsWith("Arrow") && targeted) {
        const field = event.target instanceof HTMLElement && event.target.closest("input, textarea, select, [contenteditable=true]")
        if (field) return
        event.preventDefault()
        event.stopPropagation()
        if (event.key === "ArrowUp" || event.key === "ArrowDown") {
          const step = event.key === "ArrowDown" ? 1 : -1
          setTargetIndex((current) => (current + step + groupControls.length) % groupControls.length)
          setCollapsed(false)
          return
        }
        const options = targeted.options
        const index = Math.max(0, options.findIndex((option) => option.value === values[targeted.key]))
        const next = options[(index + (event.key === "ArrowRight" ? 1 : -1) + options.length) % options.length]
        onChange(targeted.key, next.value)
        return
      }
      if (event.metaKey || event.ctrlKey || event.altKey) return
      const target = event.target as Node | null
      const free = target === document.body || target === document.documentElement || (target !== null && root.current?.contains(target))
      if (!free) return
      if (event.key === "`") {
        event.preventDefault()
        setHidden((current) => !current)
        return
      }
      if (!cycled || (event.key !== "ArrowLeft" && event.key !== "ArrowRight")) return
      event.preventDefault()
      const options = cycled.options
      const index = Math.max(0, options.findIndex((option) => option.value === values[cycled.key]))
      const next = options[(index + (event.key === "ArrowRight" ? 1 : -1) + options.length) % options.length]
      onChange(cycled.key, next.value)
    }
    window.addEventListener("keydown", onKey, true)
    return () => window.removeEventListener("keydown", onKey, true)
  }, [cycled, targeted, groupControls.length, values, onChange, setHidden, setCollapsed])

  if (new URLSearchParams(window.location.search).get("toolbar") === "0") return null

  return (
    <div
      ref={frame}
      data-lab-toolbar=""
      data-dragging={drag.dragging || undefined}
      style={drag.style}
      className="group/labbar pointer-events-none fixed right-4 bottom-4 z-[2147483000] flex justify-end data-dragging:select-none"
    >
      {hidden ? (
        <button
          type="button"
          onClick={() => setHidden(false)}
          {...drag.handleProps}
          aria-label={t`Show lab toolbar`}
          title={t`Click to open, drag to move`}
          className="pointer-events-auto flex h-8 cursor-grab touch-none items-center gap-1.5 rounded-full bg-zinc-900/90 px-3 text-[11px] font-semibold uppercase tracking-[0.08em] text-white/70 shadow-[0_12px_32px_rgba(0,0,0,0.28)] ring-1 ring-white/10 backdrop-blur-md transition-[color,transform,box-shadow] duration-150 ease-out hover:text-white active:scale-[0.97] group-data-dragging/labbar:cursor-grabbing group-data-dragging/labbar:scale-[1.03] group-data-dragging/labbar:shadow-[0_18px_44px_rgba(0,0,0,0.36)]"
        >
          <FlaskConical className="size-3.5" />
          {t`Lab`}
        </button>
      ) : (
        <div
          ref={root}
          className={
            "pointer-events-auto flex max-h-[calc(100dvh-32px)] w-[min(400px,calc(100vw-32px))] flex-col items-stretch gap-1 rounded-2xl bg-zinc-900/90 p-1.5 text-white shadow-[0_12px_32px_rgba(0,0,0,0.28)] ring-1 ring-white/10 backdrop-blur-md transition-[opacity,transform,box-shadow] duration-200 group-data-dragging/labbar:shadow-[0_18px_44px_rgba(0,0,0,0.4)] group-data-dragging/labbar:ring-white/20 ease-[cubic-bezier(0.23,1,0.32,1)] motion-reduce:transition-none " +
            (shown ? "translate-y-0 opacity-100" : "translate-y-2 opacity-0")
          }
        >
          {group && (
            <>
              <div role="tablist" aria-label={t`Lab groups`} className="flex flex-wrap items-center gap-0.5 rounded-xl bg-white/5 p-1">
                <MoveGrip drag={drag} label={t`Move lab toolbar`} />
                {groups.map((candidate) => {
                  const active = candidate.key === group.key
                  return (
                    <button
                      key={candidate.key}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => {
                        setGroupKey(candidate.key)
                        setCollapsed(false)
                      }}
                      className={
                        "flex h-8 items-center gap-1.5 whitespace-nowrap rounded-[10px] px-3 text-[12.5px] font-semibold transition-[background-color,color,transform] duration-150 ease-out active:scale-[0.97] motion-reduce:transition-none " +
                        (active ? "bg-white text-zinc-900 shadow-sm" : "text-white/65 hover:bg-white/10 hover:text-white")
                      }
                    >
                      {candidate.icon}
                      {candidate.label}
                    </button>
                  )
                })}
                {toggle && (
                  <button
                    type="button"
                    role="switch"
                    aria-checked={toggle.on}
                    title={toggle.hint}
                    onClick={() => {
                      toggle.onChange(!toggle.on)
                      setCollapsed(false)
                    }}
                    className={
                      "ml-auto flex h-8 items-center gap-1.5 rounded-[10px] pr-2 pl-2.5 text-[12px] font-semibold transition-[background-color,color] duration-150 ease-out " +
                      (toggle.on ? "bg-emerald-500/20 text-emerald-200" : "text-white/65 hover:bg-white/10 hover:text-white")
                    }
                  >
                    {toggle.label}
                    <span className={"relative h-4 w-7 rounded-full transition-colors duration-200 " + (toggle.on ? "bg-emerald-500" : "bg-white/20")}>
                      <span className={"absolute top-0.5 left-0.5 size-3 rounded-full bg-white shadow-sm transition-transform duration-200 ease-out motion-reduce:transition-none " + (toggle.on ? "translate-x-3" : "translate-x-0")} />
                    </span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setCollapsed((current) => !current)}
                  aria-expanded={!collapsed}
                  aria-label={collapsed ? t`Expand the lab toolbar` : t`Collapse the lab toolbar`}
                  title={collapsed ? t`Expand` : t`Collapse`}
                  className={(toggle ? "" : "ml-auto ") + "grid size-8 shrink-0 place-items-center rounded-[10px] text-white/60 transition-[background-color,color] duration-150 ease-out hover:bg-white/10 hover:text-white"}
                >
                  <ChevronDown className={"size-4 transition-transform duration-300 ease-[cubic-bezier(0.23,1,0.32,1)] motion-reduce:transition-none " + (collapsed ? "rotate-180" : "rotate-0")} />
                </button>
              </div>
            </>
          )}
          <div
            className={
              "grid min-h-0 transition-[grid-template-rows,opacity] duration-300 ease-[cubic-bezier(0.23,1,0.32,1)] motion-reduce:transition-none " +
              (group && collapsed ? "grid-rows-[0fr] opacity-0" : "grid-rows-[1fr] opacity-100")
            }
            inert={!!group && collapsed}
          >
          <div className="flex min-h-0 flex-col gap-1 overflow-x-hidden overflow-y-auto overscroll-contain [scrollbar-width:thin]!">
          {group && (
            <>
              <div key={group.key} role="tabpanel" className="flex flex-col gap-1 animate-in fade-in slide-in-from-bottom-1 duration-200 ease-out motion-reduce:animate-none">
                {group.controls.map((control) => (
                  <Segment
                    key={control.id ?? control.key}
                    control={control}
                    value={values[control.key]}
                    onChange={(value) => onChange(control.key, value)}
                    targeted={control === targeted}
                  />
                ))}
                {group.controls.length > 0 && (
                  <p className="px-2 pt-0.5 text-[11px] leading-snug text-white/45">
                    {t`⌥↑↓ picks a row, ⌥←→ changes it. Works with dialogs open.`}
                  </p>
                )}
                {group.content}
                {group.note !== undefined && <p className="px-2 pt-0.5 pb-1 text-[11.5px] leading-snug text-white/55">{group.note}</p>}
              </div>
              {controls.length > 0 && <div className="mx-2 my-0.5 h-px bg-white/10" />}
            </>
          )}
          {controls.map((control) => (
            <Segment key={control.id ?? control.key} control={control} value={values[control.key]} onChange={(value) => onChange(control.key, value)} />
          ))}
          {note !== undefined && <span className="shrink-0 px-2 text-[12px] font-medium text-white/70">{note}</span>}
          <div className="flex items-center justify-end gap-0.5">
          {!group && <MoveGrip drag={drag} label={t`Move lab toolbar`} />}
          {actions.map((action) => (
            <button
              key={action.key}
              type="button"
              onClick={action.onClick}
              aria-label={action.icon ? action.label : undefined}
              title={action.icon ? action.label : undefined}
              className={
                "h-8 shrink-0 whitespace-nowrap rounded-full text-[12px] font-medium transition-[background-color,color,transform] duration-150 ease-out active:scale-[0.97] " +
                (action.icon ? "grid w-8 place-items-center text-white/70 hover:bg-white/10 hover:text-white" : "bg-white/10 px-3 hover:bg-white/20")
              }
            >
              {action.icon ?? action.label}
            </button>
          ))}
          <button
            type="button"
            onClick={() => setHidden(true)}
            aria-label={t`Hide lab toolbar`}
            title={t`Hide (\`)`}
            className="grid size-8 shrink-0 place-items-center rounded-full text-white/60 transition-[background-color,color] duration-150 ease-out hover:bg-white/10 hover:text-white"
          >
            <X className="size-4" />
          </button>
          </div>
          </div>
          </div>
        </div>
      )}
    </div>
  )
}
