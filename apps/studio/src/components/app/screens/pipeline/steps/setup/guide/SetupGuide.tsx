import type { ExtractSetupProps } from "../extract/ExtractSetup"
import type { SectioningSetupProps } from "../sectioning/SectioningSetup"
import { ExtractSetup } from "../extract/ExtractSetup"
import { SectioningSetup } from "../sectioning/SectioningSetup"

export type SetupGuideProps =
  | ({ stage: "extract" } & ExtractSetupProps)
  | ({ stage: "sectioning"; sectioned: boolean } & SectioningSetupProps)

/** Lab `setupux` b: Extract and Sectioning as one Setup guide of seven steps (extract-sectioning design §4). */
export function SetupGuide(props: SetupGuideProps) {
  if (props.stage === "extract") {
    const { stage: _stage, ...rest } = props
    return <ExtractSetup {...rest} />
  }
  const { stage: _stage, sectioned: _sectioned, ...rest } = props
  return <SectioningSetup {...rest} />
}
