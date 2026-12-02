import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { within } from "@testing-library/dom";
import { expect, it, vi } from "vitest";
import { i18n } from "@/i18n/i18next";
import { TurnChangesButton } from "./turn-changes-button";

vi.mock("@/styles/syntax-token-styles", () => ({ syntaxTokenStyleFor: () => undefined }));

const codex = {
  diff: "diff --git a/one.ts b/one.ts\n@@ -1 +1 @@\n-first\n+second",
  truncated: false,
};

const gemini = {
  changes: [{ path: "one.ts", before: "second\n", after: "third\n", patch: null }],
};

it("opens each turn's own recorded diff from the Chinese footer action", async () => {
  vi.stubGlobal("React", React);
  await i18n.changeLanguage("zh-CN");
  const element = document.createElement("div");
  document.body.append(element);
  const root = createRoot(element);
  try {
    act(() => root.render(<TurnChangesButton data={codex} />));
    act(() => within(element).getByRole("button", { name: "查看本轮改动" }).click());
    expect(document.body.textContent).toContain("-first");
    expect(document.body.textContent).toContain("+second");
    act(() => root.render(<TurnChangesButton key="second" data={gemini} />));
    act(() => within(element).getByRole("button", { name: "查看本轮改动" }).click());
    expect(document.body.textContent).toContain("-second");
    expect(document.body.textContent).toContain("+third");
    expect(document.body.textContent).not.toContain("-first");
  } finally {
    act(() => root.unmount());
    element.remove();
    vi.unstubAllGlobals();
  }
});
