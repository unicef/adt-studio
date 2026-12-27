import { useQuery } from "@tanstack/react-query"
import { api } from "@/api/client"
import { readerSourceKey, readerSourcePrefix } from "../lib/reader-source"

export interface ReaderStatus {
  customized: boolean
  hidden: boolean
}

export function useReaderStatus(bookLabel: string): ReaderStatus {
  const status = useQuery({
    queryKey: [...readerSourceKey(bookLabel), "status"],
    queryFn: () => api.readerSourceStatus(readerSourcePrefix(bookLabel)),
  })
  const customized = status.data?.followsGlobal === false
  return { customized, hidden: status.data?.available === false && !customized }
}
