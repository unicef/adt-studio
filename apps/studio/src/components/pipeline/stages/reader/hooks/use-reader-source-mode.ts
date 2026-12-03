import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { api } from "@/api/client"
import { readerSourceKey, readerSourcePrefix } from "../lib/reader-source"

export function useReaderSourceMode(bookLabel: string) {
  const queryClient = useQueryClient()
  const key = readerSourceKey(bookLabel)
  const tree = useQuery({ queryKey: [...key, "tree"], queryFn: () => api.readerSourceTree(readerSourcePrefix(bookLabel)) })
  const followGlobal = useMutation({
    mutationFn: () => api.followGlobalReader(bookLabel),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: key }),
  })
  return { followsGlobal: tree.data?.followsGlobal, followGlobal }
}
