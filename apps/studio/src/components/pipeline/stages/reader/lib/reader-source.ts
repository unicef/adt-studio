import { apiErrorStatus } from "@/api/client"

export function readerSourcePrefix(label: string): string {
  return `/books/${label}/reader-source`
}

export function readerSourceKey(label: string): string[] {
  return ["books", label, "reader-source"]
}

export function retryUnlessUnavailable(failures: number, error: unknown): boolean {
  return apiErrorStatus(error) !== 503 && failures < 3
}
