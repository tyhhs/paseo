import { useCallback, type ComponentProps } from "react";
import { Button } from "./button";

const SELECTED = { selected: true };
const UNSELECTED = { selected: false };

export function ChoiceButton<T extends string | null>({
  value,
  selected,
  onChoose,
  children,
  size,
}: Pick<ComponentProps<typeof Button>, "children" | "size"> & {
  value: T;
  selected: boolean;
  onChoose: (value: T) => void;
}) {
  const choose = useCallback(() => onChoose(value), [onChoose, value]);
  return (
    <Button
      size={size}
      variant={selected ? "secondary" : "ghost"}
      accessibilityState={selected ? SELECTED : UNSELECTED}
      onPress={choose}
    >
      {children}
    </Button>
  );
}
