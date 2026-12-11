import { ViewportToggle } from "../../storyboard/components/style-editor/ViewportToggle"
import type { DeviceView } from "../../storyboard/components/style-editor/device-breakpoint"

interface HeaderControlsProps {
  device: DeviceView
  onDeviceChange: (next: DeviceView) => void
}

export function HeaderControls({ device, onDeviceChange }: HeaderControlsProps) {
  return <ViewportToggle value={device} onChange={onDeviceChange} />
}
