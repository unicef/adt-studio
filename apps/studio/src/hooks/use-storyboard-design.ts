import { useQuery } from "@tanstack/react-query"
import { api } from "@/api/client"

export function useStoryboardDesign(label: string) {
  return useQuery({
    queryKey: ["books", label, "storyboard-design"],
    queryFn: () => api.getStoryboardDesign(label),
    enabled: !!label,
  })
}