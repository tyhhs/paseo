import type { AgentFeature } from "@getpaseo/protocol/agent-types";
import { Zap } from "lucide-react-native";
import type { Theme } from "@/styles/theme";
import { withUnistyles } from "react-native-unistyles";
import { isFeatureActive } from "./utils";
import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";

export function ComposerToolbarGlyph({ children, size }: { children: ReactNode; size: number }) {
  return (
    <View
      style={size >= 20 ? styles.native : styles.web}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      pointerEvents="none"
    >
      {children}
    </View>
  );
}

const ThemedZap = withUnistyles(Zap);
const activeGlyph = (theme: Theme) => ({
  color: theme.colors.palette.blue[400],
  fill: theme.colors.palette.blue[400],
});
const idleGlyph = (theme: Theme) => ({ color: theme.colors.foregroundMuted, fill: "none" });

export function ComposerSpeedGlyph({
  speed,
  indicator = false,
}: {
  speed?: AgentFeature;
  indicator?: boolean;
}) {
  const active = speed && isFeatureActive(speed);
  if (indicator && !active) return null;
  return <ThemedZap size={indicator ? 14 : 16} uniProps={active ? activeGlyph : idleGlyph} />;
}

const styles = StyleSheet.create({
  web: {
    width: 16,
    height: 16,
    flexShrink: 0,
    alignItems: "center",
    justifyContent: "center",
  },
  native: {
    width: 20,
    height: 20,
    flexShrink: 0,
    alignItems: "center",
    justifyContent: "center",
  },
});
