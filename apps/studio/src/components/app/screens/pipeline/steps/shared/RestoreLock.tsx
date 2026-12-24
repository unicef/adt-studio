import { createContext, useContext, type ReactNode } from "react"
import { EditorBusyBoundary, useVersionRestoreBusy } from "@/components/pipeline/components/version-restore"

type RestoringChange = (restoring: boolean) => boolean | void

const RestoreLockContext = createContext<RestoringChange | undefined>(undefined)

/**
 * Locks the whole step while one of its versions is being restored, as develop's editors do: until the restored
 * data is back, an edit would be made against the version being left. `scope` is the book and step, so a lock
 * never outlives the step it belongs to.
 */
export function RestoreLock({ scope, children }: { scope: string; children: ReactNode }) {
  const { restoring, onRestoringChange } = useVersionRestoreBusy(scope)
  return (
    <RestoreLockContext.Provider value={onRestoringChange}>
      <EditorBusyBoundary busy={restoring}>{children}</EditorBusyBoundary>
    </RestoreLockContext.Provider>
  )
}

/** What a version picker calls as its restore starts and ends (`VersionPicker`'s `onRestoringChange`). */
export function useRestoreLock(): RestoringChange | undefined {
  return useContext(RestoreLockContext)
}
