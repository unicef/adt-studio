import { createFileRoute } from "@tanstack/react-router"
import { ImportScreen } from "@/components/app/screens/import/ImportScreen"

export const Route = createFileRoute("/_app/books/import")({
  component: ImportScreen,
})
