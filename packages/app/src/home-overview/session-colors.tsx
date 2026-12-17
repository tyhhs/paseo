import { useCallback, useMemo } from "react";
import { View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { useToast } from "@/contexts/toast-api-context";
import { getHostRuntimeStore } from "@/runtime/host-runtime";
import { favoriteKey } from "@/hosts/shared-favorites";
import { SESSION_TITLE_COLORS, type SessionTitleColor } from "@/hosts/shared-session-colors";
import { createSessionColorsStore } from "./session-colors-store";
import { useRecentPin } from "./sidebar-pins";

export const useSessionColors = createSessionColorsStore((input) =>
  getHostRuntimeStore().requestSessionColors(input),
);
function useSessionColor(serverId: string, agentId?: string) {
  return useSessionColors(
    (state) =>
      state.document.entries.find(
        (entry) => entry.serverId === serverId && entry.agentId === agentId,
      )?.color ?? null,
  );
}
export function useSessionTitleStyle(serverId: string, agentId?: string) {
  const color = useSessionColor(serverId, agentId);
  // Keep the saved color intact so unpinning restores it, including the default.
  if (useRecentPin(serverId, agentId)) return styles.title("red");
  return color ? styles.title(color) : undefined;
}

export function SessionColorDots({ serverId, agentId }: { serverId: string; agentId: string }) {
  const selected = useSessionColor(serverId, agentId);
  const pending = useSessionColors((state) =>
    state.pending.includes(favoriteKey({ serverId, agentId })),
  );
  if (useRecentPin(serverId, agentId)) return null;
  return (
    <View style={styles.dots} testID="session-title-colors">
      {([null, ...SESSION_TITLE_COLORS] as const).map((color) => (
        <ColorDot
          key={color ?? "default"}
          serverId={serverId}
          agentId={agentId}
          color={color}
          selected={color === selected}
          pending={pending}
        />
      ))}
    </View>
  );
}

function ColorDot({
  serverId,
  agentId,
  color,
  selected,
  pending,
}: {
  serverId: string;
  agentId: string;
  color: SessionTitleColor | null;
  selected: boolean;
  pending: boolean;
}) {
  const toast = useToast();
  const { t } = useTranslation();
  const icon = useMemo(() => <View style={styles.dot(color)} />, [color]);
  const save = useCallback(async () => {
    try {
      await useSessionColors.getState().save({ serverId, agentId, color });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    }
  }, [serverId, agentId, color, toast]);
  return (
    <Button
      accessibilityRole="radio"
      variant="ghost"
      size="xs"
      accessibilityLabel={t(`homeOverview.titleColor.${color ?? "default"}`)}
      aria-checked={selected}
      testID={`session-color-${color ?? "default"}`}
      disabled={pending}
      style={[styles.button, selected && styles.selected]}
      leftIcon={icon}
      onPress={save}
    />
  );
}

const styles = StyleSheet.create((theme) => {
  const colors =
    theme.colorScheme === "dark"
      ? { red: "#e07070", yellow: "#d4a44a", blue: "#6a9de0", green: "#5dba80" }
      : { red: "#b83232", yellow: "#946200", blue: "#2463b8", green: "#20744a" };
  return {
    title: (color: SessionTitleColor) => ({ color: colors[color] }),
    dots: { flexDirection: "row", alignItems: "center", gap: 6 },
    button: { width: 28, height: 28, minHeight: 28, paddingHorizontal: 0, borderRadius: 14 },
    selected: { borderColor: theme.colors.foregroundMuted },
    dot: (color: SessionTitleColor | null) => ({
      width: 14,
      height: 14,
      borderRadius: 7,
      backgroundColor: color ? colors[color] : theme.colors.foreground,
    }),
  };
});
