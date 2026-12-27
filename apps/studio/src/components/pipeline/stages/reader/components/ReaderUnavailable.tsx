import { useState } from "react"
import { Trans } from "@lingui/react/macro"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { Loader2, Palette } from "lucide-react"
import { api } from "@/api/client"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { readerSourceKey, readerSourcePrefix } from "../lib/reader-source"

export function ReaderUnavailable({ bookLabel, customized }: { bookLabel: string; customized: boolean }) {
  const queryClient = useQueryClient()
  const [confirming, setConfirming] = useState(false)
  const reset = useMutation({
    mutationFn: () => api.followGlobalReader(readerSourcePrefix(bookLabel)),
    onSuccess: async () => {
      setConfirming(false)
      await queryClient.invalidateQueries({ queryKey: readerSourceKey(bookLabel) })
    },
  })

  return (
    <div role="status" className="flex h-full items-center justify-center p-8">
      <div className="flex max-w-md flex-col items-center gap-3 text-center">
        <Palette className="h-8 w-8 text-muted-foreground" />
        <h3 className="text-sm font-semibold"><Trans>Reader design is not available in this version</Trans></h3>
        {reset.isSuccess ? (
          <p className="text-sm text-muted-foreground"><Trans>This book now uses the default reader.</Trans></p>
        ) : customized ? (
          <>
            <p className="text-sm text-muted-foreground">
              <Trans>This book has its own reader design, made in another installation of ADT Studio. This installation cannot change it or export the book with it. Reset to default to export the book with the default reader.</Trans>
            </p>
            <Button size="sm" variant="outline" onClick={() => setConfirming(true)}>
              <Trans>Reset to default</Trans>
            </Button>
          </>
        ) : (
          <p className="text-sm text-muted-foreground">
            <Trans>This installation of ADT Studio cannot change the reader yet. Books use the default reader. A book whose reader was designed in another installation cannot be exported here.</Trans>
          </p>
        )}
      </div>

      <AlertDialog open={confirming} onOpenChange={(open) => !reset.isPending && setConfirming(open)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle><Trans>Reset this book to the default reader?</Trans></AlertDialogTitle>
            <AlertDialogDescription>
              <Trans>The book will be previewed and exported with the default reader. Its own design is kept in the book file, but ADT Studio cannot bring it back yet.</Trans>
            </AlertDialogDescription>
          </AlertDialogHeader>
          {reset.isError ? (
            <p role="alert" className="text-sm text-red-600">
              <Trans>The reset did not go through. Nothing was changed.</Trans> {reset.error instanceof Error ? reset.error.message : null}
            </p>
          ) : null}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={reset.isPending}><Trans>Cancel</Trans></AlertDialogCancel>
            <AlertDialogAction
              disabled={reset.isPending}
              onClick={(event) => {
                event.preventDefault()
                reset.mutate()
              }}
            >
              {reset.isPending ? <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden="true" /> : null}
              <Trans>Reset to default</Trans>
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
