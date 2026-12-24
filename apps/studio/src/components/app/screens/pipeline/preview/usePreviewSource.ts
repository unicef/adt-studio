import { getAdtUrl } from "@/api/client"
import { useAdtPages } from "@/hooks/use-adt-pages"
import { previewHrefForSection } from "@/components/app/screens/pipeline/shared/previewTarget"
import { usePreviewPackage, type PreviewPackage } from "./usePreviewPackage"
import { usePreviewRule } from "./usePreviewRule"

export interface PreviewSource {
  pkg: PreviewPackage
  src: string | null
  /** There is no page to show: why, in words. */
  blocked: string | null
}

export function usePreviewSource(label: string, sectionId: string | null, href: string | null): PreviewSource {
  const rule = usePreviewRule(label)
  const pkg = usePreviewPackage(label, !rule.isPending && !rule.block)
  const packaged = pkg.status === "ready" && pkg.version !== null
  const needsManifest = !href && !!sectionId
  const manifestQuery = useAdtPages(label, { enabled: packaged && needsManifest })
  const targetResolved = !needsManifest || manifestQuery.isSuccess || manifestQuery.isError
  const path = href ?? previewHrefForSection(sectionId, manifestQuery.data) ?? ""
  const src = packaged && targetResolved ? `${getAdtUrl(label)}/v-${pkg.version}/${path}` : null
  return { pkg, src, blocked: rule.block ? rule.reason : null }
}
