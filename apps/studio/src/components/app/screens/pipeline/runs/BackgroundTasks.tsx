import { useEffect, useState } from "react"
import { Loader2 } from "lucide-react"
import { Trans, useLingui } from "@lingui/react/macro"
import type { TaskInfoResponse } from "@/api/client"
import { TASK_KIND_LABELS } from "@/lib/task-kind-labels"

/** What a background task is called: its kind, or the server's words for a kind this app doesn't know. */
export function useTaskName() {
  const { i18n } = useLingui()
  return (task: TaskInfoResponse) => {
    const known = TASK_KIND_LABELS[task.kind]
    return known ? i18n._(known) : task.description || task.kind
  }
}

function TaskRow({ task, now }: { task: TaskInfoResponse; now: number }) {
  const { t } = useLingui()
  const nameOf = useTaskName()
  const seconds = task.startedAt ? Math.max(0, Math.round((now - task.startedAt) / 1000)) : 0
  const minutes = Math.floor(seconds / 60)
  return (
    <li className="flex items-center gap-2 px-1 py-1">
      <Loader2 aria-hidden className="size-3.5 shrink-0 animate-spin text-violet-600 motion-reduce:animate-none dark:text-violet-400" />
      <span className="min-w-0 flex-1 truncate text-[12.5px] font-medium">{nameOf(task)}</span>
      {task.progressMessage && <span className="min-w-0 truncate text-[11px] text-muted-foreground tabular-nums">{task.progressMessage}</span>}
      <span className="shrink-0 text-[11px] text-muted-foreground tabular-nums">{seconds < 60 ? t`${seconds}s` : t`${minutes}m ${seconds % 60}s`}</span>
    </li>
  )
}

/** The work outside a step's run (a page built again, a picture made, the book packaged), as develop's task list. */
export function BackgroundTasks({ tasks }: { tasks: readonly TaskInfoResponse[] }) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [])
  if (tasks.length === 0) return null
  return (
    <section>
      <h3 className="pb-1 text-[11px] font-medium text-muted-foreground">
        <Trans>Working in the background</Trans>
      </h3>
      <ul>
        {tasks.map((task) => (
          <TaskRow key={task.taskId} task={task} now={now} />
        ))}
      </ul>
    </section>
  )
}
