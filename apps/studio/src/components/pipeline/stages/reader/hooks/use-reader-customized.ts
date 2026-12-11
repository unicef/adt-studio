import { useQuery } from "@tanstack/react-query"
import { api } from "@/api/client"
import { readerSourceKey, readerSourcePrefix, retryUnlessUnavailable } from "../lib/reader-source"

export function useReaderCustomized(bookLabel: string): boolean {
  const tree = useQuery({
    queryKey: [...readerSourceKey(bookLabel), "tree"],
    queryFn: () => api.readerSourceTree(readerSourcePrefix(bookLabel)),
    retry: retryUnlessUnavailable,
  })
  return tree.data?.followsGlobal === false
}
