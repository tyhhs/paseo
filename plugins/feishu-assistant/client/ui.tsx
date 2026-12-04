import {
  useMemo,
  createContext,
  useCallback,
  useContext,
  type ReactNode,
} from "react";
import { StyleSheet, Text, Pressable, View, TextInput } from "react-native";
import type { PluginHostProps } from "@getpaseo/plugin/client";
export const Palette = createContext<PluginHostProps["theme"]["colors"] | null>(
  null
);
export function useColors() {
  return useContext(Palette)!;
}
export function Label({
  children,
  muted = false,
  strong = false,
}: {
  children: ReactNode;
  muted?: boolean;
  strong?: boolean;
}) {
  const c = useColors();
  const textStyle = useMemo(
    () =>
      ({
        color: muted ? c.foregroundMuted : c.foreground,
        fontSize: strong ? 16 : 14,
        fontWeight: strong ? "600" : "400",
      } as const),
    [muted, strong, c]
  );
  return (
    <Text selectable style={textStyle}>
      {children}
    </Text>
  );
}
export function Row({ children }: { children: ReactNode }) {
  return <View style={styles.rowStyle}>{children}</View>;
}
export function Button({
  label,
  onPress,
  active = false,
  disabled = false,
}: {
  label: string;
  onPress: () => void;
  active?: boolean;
  disabled?: boolean;
}) {
  const c = useColors();
  const interaction = useMemo(
    () => ({ disabled, selected: active } as const),
    [disabled, active]
  );
  const buttonStyle = useMemo(
    () =>
      ({
        paddingHorizontal: 12,
        paddingVertical: 8,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: active ? c.accent : c.border,
        backgroundColor: active ? c.accent : c.surface0,
        opacity: disabled ? 0.45 : 1,
      } as const),
    [active, disabled, c]
  );
  const buttonText = useMemo(
    () => ({ color: active ? c.accentForeground : c.foreground } as const),
    [active, c]
  );
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={interaction}
      disabled={disabled}
      onPress={onPress}
      style={buttonStyle}
    >
      <Text style={buttonText}>{label}</Text>
    </Pressable>
  );
}
export function Input({
  value,
  set,
  placeholder,
  multi = false,
}: {
  value: string;
  set: (v: string) => void;
  placeholder: string;
  multi?: boolean;
}) {
  const c = useColors();
  const inputStyle = useMemo(
    () =>
      ({
        color: c.foreground,
        backgroundColor: c.surface0,
        borderColor: c.border,
        borderWidth: 1,
        borderRadius: 8,
        padding: 10,
        minHeight: multi ? 90 : 40,
        textAlignVertical: "top",
      } as const),
    [multi, c]
  );
  return (
    <TextInput
      accessibilityLabel={placeholder}
      placeholder={placeholder}
      placeholderTextColor={c.foregroundMuted}
      multiline={multi}
      value={value}
      onChangeText={set}
      autoCapitalize="none"
      style={inputStyle}
    />
  );
}

export function Choice<T>({
  value,
  choose,
  ...button
}: {
  value: T;
  choose: (value: T) => void;
  label: string;
  active?: boolean;
  disabled?: boolean;
}) {
  const press = useCallback(() => choose(value), [choose, value]);
  return <Button {...button} onPress={press} />;
}

export function NavItem<T>({
  label,
  primary = false,
  disabled = false,
  selected,
  value,
  choose,
}: {
  label: string;
  primary?: boolean;
  disabled?: boolean;
  selected: boolean;
  value: T;
  choose: (v: T) => void;
}) {
  const c = useColors();
  const onPress = useCallback(() => choose(value), [choose, value]);
  const state = useMemo(() => ({ selected, disabled }), [selected, disabled]);
  const box = useMemo(
    () =>
      primary
        ? [
            styles.tab,
            { borderBottomColor: selected ? c.accent : "transparent" },
          ]
        : [
            styles.filter,
            { backgroundColor: selected ? c.surface2 : "transparent" },
          ],
    [primary, selected, c]
  );
  const text = useMemo(
    () => ({
      color: selected ? c.foreground : c.foregroundMuted,
      fontSize: primary ? 16 : 14,
      fontWeight: selected ? ("600" as const) : ("400" as const),
    }),
    [c, primary, selected]
  );
  return (
    <Pressable
      accessibilityRole={primary ? "tab" : "button"}
      accessibilityState={state}
      disabled={disabled}
      onPress={onPress}
      style={box}
    >
      <Text numberOfLines={1} style={text}>
        {label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  tab: { paddingHorizontal: 2, paddingVertical: 10, borderBottomWidth: 2 },
  filter: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: 6 },

  rowStyle: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: 8,
  },
});
