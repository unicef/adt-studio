import { i18n } from "@lingui/core"
import { msg } from "@lingui/core/macro"
import { api, type SignLanguageVideo } from "@/api/client"

/**
 * Sign language without uploaded videos (lab `signMock`): `placed` made-up videos on the book's first parts
 * (every `skipEvery`th part left without one) and `unplaced` more not on a page. Moving, removing and Remove all
 * are kept here and never reach the book; uploading is refused. The video files don't exist, so the frames stay
 * empty.
 */
export interface SignMock {
  placed: number
  unplaced: number
  skipEvery: number
}

// eslint-disable-next-line lingui/no-unlocalized-strings -- made-up file names
const NAMES = ["Abertura do capítulo 1", "Experiências vividas", "Rotina da manhã", "Mapa do bairro", "Atividade - o trabalho na cidade", "Leitura em voz alta", "Poema do cordel", "Glossário ilustrado", "Conversa com a turma", "Vamos pensar"]

let videos: SignLanguageVideo[] | null = null

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function seed(book: string, mock: SignMock): Promise<SignLanguageVideo[]> {
  if (videos) return videos
  const pages = (await api.getPages(book)) ?? []
  const parts = pages.flatMap((page) => (page.sections ?? []).filter((section) => !section.isPruned).map((section) => section.sectionId))
  const chosen = parts.filter((_, index) => !(mock.skipEvery > 0 && (index + 1) % mock.skipEvery === 0)).slice(0, mock.placed)
  const make = (index: number, sectionId: string | null): SignLanguageVideo => ({
    videoId: `lab-video-${index + 1}`,
    sectionId,
    // eslint-disable-next-line lingui/no-unlocalized-strings -- a made-up file name
    originalName: `${NAMES[index % NAMES.length]}.mp4`,
    mimeType: "video/mp4",
    sizeBytes: 4_200_000 + index * 310_000,
    createdAt: new Date(0).toISOString(),
  })
  videos = [...chosen.map((sectionId, index) => make(index, sectionId)), ...Array.from({ length: mock.unplaced }, (_, index) => make(chosen.length + index, null))]
  return videos
}

export function signIntercept(book: string, mock: SignMock, path: string, method: string, body?: unknown): Promise<unknown> | null {
  const base = `/books/${book}/sign-language-videos`
  if (!path.startsWith(base)) return null
  if (method === "GET" && path === base) return seed(book, mock).then((list) => ({ videos: list }))
  const assign = path.match(/\/sign-language-videos\/([^/]+)\/assign$/)
  if (method === "PUT" && assign) {
    const parsed = (typeof body === "string" ? JSON.parse(body) : (body ?? {})) as { sectionId?: string | null }
    return seed(book, mock).then(async (list) => {
      await sleep(250)
      videos = list.map((video) => (video.videoId === assign[1] ? { ...video, sectionId: parsed.sectionId ?? null } : video))
      return { ok: true }
    })
  }
  const one = path.match(/\/sign-language-videos\/([^/?]+)$/)
  if (method === "DELETE" && one) {
    return seed(book, mock).then(async (list) => {
      await sleep(250)
      videos = list.filter((video) => video.videoId !== one[1])
      return { ok: true }
    })
  }
  if (method !== "GET") return sleep(500).then(() => Promise.reject(new Error(i18n._(msg`Simulated: videos aren't uploaded in the lab`))))
  return null
}
