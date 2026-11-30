import { useEffect, useRef, useState, type ReactNode } from "react"
import { Trans, useLingui } from "@lingui/react/macro"
import { LoadingState } from "@/components/pipeline/components/LoadingState"
import { cn } from "@/lib/utils"
import { DEVICE_WIDTHS, type DeviceView } from "../../storyboard/components/style-editor/device-breakpoint"
import { getDeviceFrame, getTargetVisibleWidth } from "../../storyboard/components/style-editor/device-chrome"
import { IPhoneFrame } from "../../storyboard/components/style-editor/device-frames/iphone-frame"
import { IPadFrame } from "../../storyboard/components/style-editor/device-frames/ipad-frame"
import type { ReaderPreview } from "../hooks/use-reader-preview"

interface ReaderPreviewFrameProps {
  preview: ReaderPreview
  device: DeviceView
  overlay?: ReactNode
  className?: string
}

export function ReaderPreviewFrame({ preview, device, overlay, className }: ReaderPreviewFrameProps) {
  const { t } = useLingui()
  const wrapperRef = useRef<HTMLDivElement>(null)
  const [available, setAvailable] = useState({ width: 0, height: 0 })

  useEffect(() => {
    const wrapper = wrapperRef.current
    if (!wrapper) return
    const update = () => setAvailable({ width: wrapper.clientWidth, height: wrapper.clientHeight })
    update()
    const ro = new ResizeObserver(update)
    ro.observe(wrapper)
    return () => ro.disconnect()
  }, [preview.src, device])

  if (!preview.src) {
    return (
      <div className={cn("relative h-full w-full", className)}>
        {preview.loading ? (
          <LoadingState stageSlug="reader" label={<Trans>Loading preview...</Trans>} />
        ) : (
          <p className="p-4 text-sm text-muted-foreground"><Trans>This book has no pages to preview yet.</Trans></p>
        )}
      </div>
    )
  }

  const frame = getDeviceFrame(device, DEVICE_WIDTHS[device])
  const cap = getTargetVisibleWidth(device) / frame.chromeWidth
  const fitScale = Math.min(
    Math.max(0, available.width - 32) / frame.chromeWidth,
    Math.max(0, available.height - 32) / frame.chromeHeight,
  )
  const scale = Number.isFinite(fitScale) ? Math.max(0, Math.min(cap, fitScale)) : 1
  const measured = available.width > 0 && available.height > 0
  const screen = (style?: React.CSSProperties) => (
    <div className="relative h-full w-full" style={style}>
      <iframe
        ref={preview.iframeRef}
        src={preview.src ?? undefined}
        title={t`Reader preview`}
        onLoad={preview.onLoad}
        className="block h-full w-full border-0 bg-white"
      />
      {overlay}
    </div>
  )

  return (
    <div ref={wrapperRef} className={cn("relative flex h-full w-full items-center justify-center overflow-hidden", className)}>
      {device === "desktop" ? (
        screen()
      ) : (
        <div
          className="transition-[transform,opacity] duration-200 ease-out"
          style={{ transform: `scale(${scale})`, transformOrigin: "center", opacity: measured ? 1 : 0 }}
        >
          {device === "mobile" ? (
            <IPhoneFrame width={frame.chromeWidth}>{screen({ width: frame.screenWidth, height: frame.screenHeight })}</IPhoneFrame>
          ) : (
            <IPadFrame screenWidth={frame.screenWidth} screenHeight={frame.screenHeight}>
              {screen({ width: frame.screenWidth, height: frame.screenHeight })}
            </IPadFrame>
          )}
        </div>
      )}
    </div>
  )
}
