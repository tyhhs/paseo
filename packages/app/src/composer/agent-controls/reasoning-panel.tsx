import {
  useState,
  useRef,
  useEffect,
  useId,
  useCallback,
  type ComponentProps,
  type FormEvent,
  type KeyboardEvent,
  type Ref,
} from "react";
import { Pressable, Text, View } from "react-native";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { useTranslation } from "react-i18next";
import { ChevronRight, RotateCcw } from "lucide-react-native";
import type { AgentFeature, AgentSelectOption } from "@getpaseo/protocol/agent-types";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ComposerSpeedGlyph } from "./glyph";

const ThemedChevron = withUnistyles(ChevronRight, (theme) => ({
  color: theme.colors.foregroundMuted,
}));
const ThemedReset = withUnistyles(RotateCcw, (theme) => ({ color: theme.colors.foregroundMuted }));

function RangeInput({
  inputRef,
  rangeStyle,
  ...props
}: ComponentProps<"input"> & {
  inputRef: Ref<HTMLInputElement>;
  rangeStyle?: ComponentProps<"input">["style"];
}) {
  return <input {...props} style={rangeStyle} ref={inputRef} />;
}
const ThemedRange = withUnistyles(RangeInput, (theme) => ({
  rangeStyle: {
    width: "100%",
    margin: "6px 0",
    accentColor: theme.colors.palette.blue[400],
    colorScheme: theme.colorScheme,
  },
}));
function handleRangeKey(event: KeyboardEvent<HTMLInputElement>) {
  if (event.key.startsWith("Arrow")) event.stopPropagation();
}

function SpeedTierItem({
  option,
  selected,
  onSelect,
}: {
  option: AgentSelectOption;
  selected: boolean;
  onSelect: (id: string) => void;
}) {
  const select = useCallback(() => onSelect(option.id), [onSelect, option.id]);

  return (
    <DropdownMenuItem
      selected={selected}
      description={option.description}
      onSelect={select}
      testID={`composer-speed-option-${option.id}`}
    >
      {option.label}
    </DropdownMenuItem>
  );
}

export interface ReasoningSettings {
  options: { id: string; label: string; isDefault?: boolean }[];
  selected?: string;
  label: string;
  onSelect: (id: string) => void;
  speed?: AgentFeature;
  onSetFeature?: (id: string, value: unknown) => void;
}

export function ReasoningPanel({
  settings,
  model,
  openModels,
  disabled,
}: {
  settings: ReasoningSettings;
  model: string;
  openModels: () => void;
  disabled: boolean;
}) {
  const { t } = useTranslation();
  const stops = useId();
  const input = useRef<HTMLInputElement>(null);
  const { options, selected, onSelect, speed } = settings;
  const [preview, setPreview] = useState<number | null>(null);
  const selectedIndex = Math.max(
    0,
    options.findIndex((option) => option.id === selected),
  );
  const index = preview !== null && options[preview] ? preview : selectedIndex;
  // Native range change fires at commit; input previews each drag step without sending RPCs.
  useEffect(() => {
    const range = input.current;
    if (!range) return;
    const commit = () => {
      const option = options[range.valueAsNumber];
      if (!disabled && option && option.id !== selected) onSelect(option.id);
      setPreview(null);
    };
    range.addEventListener("change", commit);
    return () => range.removeEventListener("change", commit);
  }, [options, selected, onSelect, disabled]);
  const normal = options.find((option) => option.isDefault);
  const hasSpeedOptions = speed?.type === "select" && speed.options.length > 1;
  const setSpeed = settings.onSetFeature;
  const selectSpeed = useCallback(
    (id: string) => {
      if (speed && id !== speed.value) setSpeed?.(speed.id, id);
    },
    [setSpeed, speed],
  );
  const reset = useCallback(() => {
    if (normal) onSelect(normal.id);
  }, [normal, onSelect]);
  const previewInput = useCallback(
    (event: FormEvent<HTMLInputElement>) => setPreview(event.currentTarget.valueAsNumber),
    [],
  );
  const cancelPreview = useCallback(() => setPreview(null), []);
  return (
    <View style={styles.panel}>
      <View style={styles.header}>
        <View style={styles.icon}>
          {hasSpeedOptions && (
            <DropdownMenu>
              <DropdownMenuTrigger
                accessibilityRole="button"
                accessibilityLabel={t("agentControls.features.selectSpeed")}
                disabled={disabled || !settings.onSetFeature}
                style={styles.iconButton}
                testID="composer-speed-selector"
              >
                <ComposerSpeedGlyph speed={speed} />
              </DropdownMenuTrigger>
              <DropdownMenuContent side="right" align="start" width={278}>
                {speed.options.map((option) => (
                  <SpeedTierItem
                    key={option.id}
                    option={option}
                    selected={option.id === speed.value}
                    onSelect={selectSpeed}
                  />
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </View>
        <Text style={styles.value}>{options[index]?.label}</Text>
        <View style={styles.icon}>
          {normal && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("settings.shortcuts.actions.reset")}
              disabled={disabled}
              onPress={reset}
            >
              <ThemedReset size={16} />
            </Pressable>
          )}
        </View>
      </View>
      <Pressable
        accessibilityRole="button"
        onPress={openModels}
        style={styles.model}
        testID="composer-open-model-list"
      >
        <Text numberOfLines={1} style={styles.label}>
          {model}
        </Text>
        <ThemedChevron size={14} />
      </Pressable>
      <ThemedRange
        type="range"
        list={stops}
        inputRef={input}
        aria-label={t("agentControls.thinking.title")}
        aria-valuetext={options[index]?.label}
        min={0}
        max={options.length - 1}
        step={1}
        value={index}
        disabled={disabled || options.length < 2}
        onInput={previewInput}
        onPointerCancel={cancelPreview}
        onKeyDown={handleRangeKey}
      />
      <datalist id={stops}>
        {options.map((option, i) => (
          <option key={option.id} value={i} />
        ))}
      </datalist>
    </View>
  );
}
const styles = StyleSheet.create((theme) => ({
  panel: { padding: 14, gap: 6 },
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  icon: { width: 28, height: 28, alignItems: "center", justifyContent: "center" },
  iconButton: { width: "100%", height: "100%", alignItems: "center", justifyContent: "center" },
  value: {
    color: theme.colors.palette.blue[400],
    fontSize: theme.fontSize.base,
    fontWeight: "600",
  },
  model: { flexDirection: "row", alignSelf: "center", alignItems: "center", gap: 4 },
  label: { fontSize: theme.fontSize.base, color: theme.colors.foregroundMuted, flexShrink: 1 },
}));
