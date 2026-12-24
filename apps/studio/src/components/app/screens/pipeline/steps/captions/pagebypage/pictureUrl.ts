import { BASE_URL } from "@/api/client"

export function pictureUrl(label: string, imageId: string): string {
  return `${BASE_URL}/books/${label}/images/${imageId}`
}
