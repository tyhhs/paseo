import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { within } from "@testing-library/dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { i18n } from "@/i18n/i18next";
import type { AgentUsageView } from "./model";
import type { UsageWindow } from "./types";
import { AgentUsage } from "./agent-usage";

const state = vi.hoisted(() => ({ view: { kind: "none" } as AgentUsageView, retry: vi.fn() }));
vi.mock("./queries", () => ({
  useAgentUsage: () => state.view,
  useRetryAgentUsage: () => ({ mutate: state.retry, isPending: false }),
  useReportRefresh: () => ({ refresh: vi.fn(), refreshState: "idle" }),
}));
vi.mock("./display", () => ({
  useUsageDisplay: () => ({ display: { displayAs: "used", isPinned: () => false } }),
}));
let container: HTMLDivElement;
let root: Root;
beforeEach(async () => {
  vi.stubGlobal("React", React);
  await i18n.changeLanguage("zh-CN");
  container = document.createElement("div");
  container.style.width = "210px";
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

function renderWindows(windows: UsageWindow[]) {
  state.view = {
    kind: "ready",
    reports: [
      {
        id: "account",
        sourceId: "provider",
        sourceLabel: "Provider",
        account: {},
        fetchedAt: new Date().toISOString(),
        report: { status: "available", windows },
      },
    ],
  };
  act(() => root.render(<AgentUsage serverId="devbox" agentId="captain" refreshable={false} />));
}
const week = { id: "weekly", label: "Weekly", usedPct: 42 };
it("shows both periods on a narrow panel, as remaining quota even under a used-usage preference", () => {
  renderWindows([
    week,
    {
      id: "five_hour",
      label: "Session",
      remainingPct: 100,
      resetsAt: new Date(Date.now() + 9 * 60000).toISOString(),
    },
  ]);
  expect(container.textContent).toMatch(/5h剩余 100%0:09 后重置.*7d剩余 58%/);
  expect(container.scrollWidth).toBeLessThanOrEqual(container.clientWidth);
});
it("shows just the weekly row if the short period is missing or has no reading", () => {
  for (const windows of [[week], [week, { id: "five_hour", label: "Session" }]]) {
    renderWindows(windows);
    expect(within(container).getByText("7d")).toBeTruthy();
    expect(within(container).queryByText("5h")).toBeNull();
  }
});
it("keeps a depleted window visible and uses remaining quota for other periods", () => {
  renderWindows([
    { id: "five_hour", label: "Session", remainingPct: 0 },
    { id: "daily", label: "Daily", usedPct: 70 },
  ]);
  expect(within(container).getByText("剩余 0%")).toBeTruthy();
  expect(within(container).getByText("剩余 30%")).toBeTruthy();
});
it("allows retry in the interactive details if fetching failed", () => {
  state.view = { kind: "error", message: "network" };
  act(() => root.render(<AgentUsage serverId="devbox" agentId="captain" refreshable />));
  act(() => within(container).getByRole("button", { name: "额度暂不可用 · 点击重试" }).click());
  expect(state.retry).toHaveBeenCalledOnce();
});
