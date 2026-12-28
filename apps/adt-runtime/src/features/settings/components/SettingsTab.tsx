import { useAtom, useAtomValue } from "jotai";
import { ToggleRow } from "@/features/settings/components/ToggleRow";
import { SegmentedRow } from "@/features/settings/components/SegmentedRow";
import { TextSizeRow } from "@/features/settings/components/TextSizeRow";
import { SettingsSection } from "@/features/settings/components/SettingsSection";
import { DockLayoutPicker } from "@/features/settings/components/DockLayoutPicker";
import { KeyboardShortcutsSection } from "@/features/settings/components/KeyboardShortcutsSection";
import { ReviewingSection } from "@/features/settings/components/ReviewingSection";
import { appConfigAtom, isSettingLocked } from "@/shared/state/config.atoms";
import {
  autoplayModeAtom,
  describeImagesModeAtom,
  readAloudModeAtom,
  wordHighlightModeAtom,
} from "@/features/audio/state/audio.atoms";
import {
  easyReadModeAtom,
  iconSizeAtom,
  reduceMotionAtom,
  stateModeAtom,
  textSizeAtom,
  themeAtom,
  type IconSize,
  type Theme,
} from "@/shared/state/ui.atoms";
import { useTranslation } from "@/features/language/hooks/useTranslation";
import {
  audioVoicesAtom,
  narratorVoiceAtom,
  type NarratorVoiceSlot,
} from "@/features/language/state/language.atoms";
import { useIsMobile } from "@/shared/hooks/use-is-mobile";
import { trackToggleEvent } from "@/shared/lib/analytics";

export function SettingsTab() {
  const { t } = useTranslation();
  const isMobile = useIsMobile();
  const config = useAtomValue(appConfigAtom);
  const features = config.features;
  const dockLayoutLocked = isSettingLocked(config, "dockLayout");
  const themeLocked = isSettingLocked(config, "theme");
  const iconSizeLocked = isSettingLocked(config, "iconSize");
  const reduceMotionLocked = isSettingLocked(config, "reduceMotion");
  // The text size cannot be locked, so a reflowable book always has this
  // section. A fixed-layout book has no text-size row (SPEC-0028).
  const showTextSize = config.fixedLayout !== true;
  const showAccessibilitySection =
    showTextSize || !themeLocked || !iconSizeLocked || !reduceMotionLocked;
  const [textSize, setTextSize] = useAtom(textSizeAtom);
  const [easyRead, setEasyRead] = useAtom(easyReadModeAtom);
  const [stateMode, setStateMode] = useAtom(stateModeAtom);
  const [readAloud, setReadAloud] = useAtom(readAloudModeAtom);
  const [autoplay, setAutoplay] = useAtom(autoplayModeAtom);
  const [describeImages, setDescribeImages] = useAtom(describeImagesModeAtom);
  const [wordHighlight, setWordHighlight] = useAtom(wordHighlightModeAtom);
  const [iconSize, setIconSize] = useAtom(iconSizeAtom);
  const [reduceMotion, setReduceMotion] = useAtom(reduceMotionAtom);
  const [theme, setTheme] = useAtom(themeAtom);
  const audioVoices = useAtomValue(audioVoicesAtom);
  const [narratorVoice, setNarratorVoice] = useAtom(narratorVoiceAtom);
  // Offer the picker only when there are genuinely two voices to pick between.
  // A manifest can carry a slot with no audio at all (every clip for it failed
  // to generate), and rendering that as an option gives the reader a choice
  // that plays silence under an untranslated placeholder name.
  const hasNarratorChoice = (["primary", "secondary"] as const).every(
    (slot) => Object.keys(audioVoices?.voices[slot]?.audios ?? {}).length > 0,
  );

  const wrap =
    (name: string, setter: (v: boolean) => void) => (next: boolean) => {
      trackToggleEvent(name, next);
      setter(next);
    };

  const showReadingSection = features.readAloud || !!features.easyRead;
  const showTtsSubsettings = readAloud;

  return (
    <div className="flex flex-col gap-1 px-4 pb-6">
      {showReadingSection ? (
        <SettingsSection title={t("settings-section-reading", {}, "Reading")}>
          {features.easyRead ? (
            <ToggleRow
              label={t("easy-read-label", {}, "Easy Read")}
              checked={easyRead}
              onChange={wrap("EasyRead", setEasyRead)}
            />
          ) : null}
          {features.readAloud ? (
            <>
              <ToggleRow
                label={t("tts-label", {}, "Text to speech")}
                checked={readAloud}
                onChange={wrap("ReadAloud", setReadAloud)}
              />
              {hasNarratorChoice && audioVoices ? (
                <SegmentedRow<NarratorVoiceSlot>
                  label={t("narrator-voice-label", {}, "Narrator voice")}
                  value={
                    narratorVoice === "secondary" ? "secondary" : "primary"
                  }
                  onChange={(voice) => {
                    trackToggleEvent(`NarratorVoice:${voice}`, true);
                    setNarratorVoice(voice);
                  }}
                  options={[
                    {
                      value: "primary",
                      label: audioVoices.voices.primary.label,
                    },
                    {
                      value: "secondary",
                      label: audioVoices.voices.secondary.label,
                    },
                  ]}
                />
              ) : null}
              {showTtsSubsettings ? (
                <>
                  {features.autoplay ? (
                    <ToggleRow
                      label={t("autoplay-label", {}, "Autoplay")}
                      checked={autoplay}
                      onChange={wrap("Autoplay", setAutoplay)}
                    />
                  ) : null}
                  {features.describeImages ? (
                    <ToggleRow
                      label={t("describe-images-label", {}, "Describe images")}
                      checked={describeImages}
                      onChange={wrap("DescribeImages", setDescribeImages)}
                    />
                  ) : null}
                  <SegmentedRow<"word" | "sentence">
                    label={t("highlight-mode-label", {}, "Highlight")}
                    value={wordHighlight ? "word" : "sentence"}
                    onChange={(v) => {
                      const next = v === "word";
                      trackToggleEvent("WordHighlight", next);
                      setWordHighlight(next);
                    }}
                    options={[
                      { value: "word", label: t("highlight-word", {}, "Word") },
                      {
                        value: "sentence",
                        label: t("highlight-sentence", {}, "Sentence"),
                      },
                    ]}
                  />
                </>
              ) : null}
            </>
          ) : null}
        </SettingsSection>
      ) : null}

      {!dockLayoutLocked ? (
        <SettingsSection title={t("settings-section-toolbar", {}, "Toolbar")}>
          <DockLayoutPicker />
        </SettingsSection>
      ) : null}

      {showAccessibilitySection ? (
        <SettingsSection
          title={t("settings-section-accessibility", {}, "Accessibility")}
        >
          {showTextSize ? (
            <TextSizeRow
              value={textSize}
              onChange={(size) => {
                trackToggleEvent(`TextSize:${size}`, true);
                setTextSize(size);
              }}
            />
          ) : null}
          {!themeLocked ? (
            <SegmentedRow<Theme>
              label={t("theme-label", {}, "Theme")}
              value={theme as Theme}
              onChange={(v) => {
                trackToggleEvent(`Theme:${v}`, true);
                setTheme(v);
              }}
              options={[
                { value: "light", label: t("theme-light", {}, "Light") },
                { value: "dark", label: t("theme-dark", {}, "Dark") },
                { value: "system", label: t("theme-system", {}, "System") },
              ]}
            />
          ) : null}
          {!iconSizeLocked ? (
            <SegmentedRow<IconSize>
              label={t("icon-size-label", {}, "Icon size")}
              value={iconSize as IconSize}
              onChange={(v) => {
                trackToggleEvent(`IconSize:${v}`, true);
                setIconSize(v);
              }}
              options={[
                { value: "sm", label: t("icon-size-sm", {}, "Small") },
                { value: "md", label: t("icon-size-md", {}, "Medium") },
                { value: "lg", label: t("icon-size-lg", {}, "Large") },
              ]}
            />
          ) : null}
          {!reduceMotionLocked ? (
            <ToggleRow
              label={t("reduce-motion-label", {}, "Reduce motion")}
              description={
                t("reduce-motion-description", {}, "Disable animations and transitions across the reader.")
              }
              checked={reduceMotion}
              onChange={(v) => {
                trackToggleEvent("ReduceMotion", v);
                setReduceMotion(v);
              }}
            />
          ) : null}
        </SettingsSection>
      ) : null}

      {features.showAutoHideButton !== false ? (
        <SettingsSection title={t("settings-section-behavior", {}, "Behavior")}>
          <ToggleRow
            label={t("state-label", {}, "Auto-hide menus")}
            checked={stateMode}
            onChange={(v) => {
              trackToggleEvent("HideMenus", v);
              setStateMode(v);
            }}
          />
        </SettingsSection>
      ) : null}

      <ReviewingSection />

      {!isMobile ? <KeyboardShortcutsSection /> : null}
    </div>
  );
}
