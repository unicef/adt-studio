import { Trans } from "@lingui/react/macro"
import { CreateFailed } from "./shared/Create"
import type { CreateRun } from "./shared/useCreateRun"

/** The Create step's bubble: what's happening, then that it's done (or why it isn't). */
export function CreateSays({ run, onRetry, onRename }: { run: CreateRun; onRetry: () => void; onRename: () => void }) {
  const name = run.name
  if (run.status === "failed") return <CreateFailed run={run} current onRetry={onRetry} onRename={onRename} />
  if (run.status === "done")
    return (
      <p>
        {/* Why the conversion did or didn't start: it starts here unless the book is split or no AI provider is set up. */}
        {run.extract && !run.warning ? (
          <Trans>
            <strong className="font-semibold">Done.</strong> “{name}” is set up. Open it to start the conversion.
          </Trans>
        ) : run.warning ? (
          <Trans>
            <strong className="font-semibold">Done.</strong> “{name}” is set up, but I couldn&apos;t get its pages ready. You can do it from the book page.
          </Trans>
        ) : run.split ? (
          <Trans>
            <strong className="font-semibold">Done.</strong> “{name}” is set up and split into parts. Open it to share the parts; each person converts their own pages.
          </Trans>
        ) : (
          <Trans>
            <strong className="font-semibold">Done.</strong> “{name}” is set up. Set up an AI provider in Settings, then start the conversion from the book page.
          </Trans>
        )}
      </p>
    )
  return (
    <p>
      {run.status === "saving" ? <Trans>Setting up “{name}”. This takes a moment.</Trans> : <Trans>Saved. Almost done.</Trans>}
    </p>
  )
}
