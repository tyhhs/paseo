import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { within } from "@testing-library/dom";
import { expect, it, vi } from "vitest";
import { CombinedModelSelector } from "./combined-model-selector";
import { DesktopControlSlot } from "@/composer/agent-controls/desktop-control-slot";

vi.mock("@/components/ui/combobox", () => ({ Combobox: () => null }));
vi.mock("@/components/model-browser", () => ({
  ModelBrowser: () => null,
  ModelProviderGlyph: () => null,
  useModelBrowser: () => ({ header: {} }),
}));
vi.mock("@/screens/workspace/model-host-picker", () => ({ ModelHostActions: () => null }));
vi.mock("@/screens/workspace/use-execution-model-selection", () => ({
  useExecutionModelSelection: (args: { model: string }) => ({
    ...args,
    currentModelLabel: args.model,
  }),
}));
vi.mock("@/contexts/toast-api-context", () => ({ useToast: () => ({}) }));
vi.mock("@/composer/agent-controls/reasoning-panel", () => ({ ReasoningPanel: () => null }));
vi.mock("@/composer/agent-controls/mode-control", () => ({ AgentModeControl: () => null }));
vi.mock("@/composer/agent-controls/control", () => ({ AgentControlTrigger: () => null }));

const noop = () => {};
const toolbar = { glyphSize: 16, showCaret: true };
const micStyle = { flex: "0 0 28px" };

it.each([
  [500, "Gemini 4 Neon (High)", false],
  [140, "Gemini 4 Neon (High)", true],
  [140, "vendor/verylongunbrokenmodelidentifier", true],
] as const)("shows the full label at %i px for %s", (width, name, wraps) => {
  vi.stubGlobal("React", React);
  const container = document.createElement("div");
  container.style.cssText = `width:${width}px;display:flex;align-items:center`;
  document.body.append(container);
  const root = createRoot(container);
  try {
    act(() =>
      root.render(
        <>
          <DesktopControlSlot role="model">
            <CombinedModelSelector
              providers={[]}
              selectedProvider="antigravity"
              selectedModel={name}
              onSelect={noop}
              isLoading={false}
              toolbar={toolbar}
            />
          </DesktopControlSlot>
          <button type="button" style={micStyle}>
            Mic
          </button>
        </>,
      ),
    );
    const ui = within(container);
    const label = ui.getByText(name);
    const trigger = ui.getByTestId("combined-model-selector").getBoundingClientRect();
    const range = document.createRange();
    range.selectNodeContents(label);
    const lines = Array.from(range.getClientRects());
    expect(lines.length > 1).toBe(wraps);
    expect(lines.length).toBeGreaterThan(0);
    for (const line of lines) {
      expect(line.left).toBeGreaterThanOrEqual(trigger.left - 1);
      expect(line.right).toBeLessThanOrEqual(trigger.right + 1);
      expect(line.bottom).toBeLessThanOrEqual(trigger.bottom + 1);
    }
    expect(trigger.right).toBeLessThanOrEqual(ui.getByText("Mic").getBoundingClientRect().left + 1);
  } finally {
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  }
});
