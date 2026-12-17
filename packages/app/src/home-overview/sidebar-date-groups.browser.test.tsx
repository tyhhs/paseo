import { useDismissedSessions } from "./sidebar-dismissed";
import { useRecentPins } from "./sidebar-pins";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { activeSessionHeightStore } from "./sidebar-height";
import { ActiveSessionSidebarView } from "./sidebar-view";
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { within } from "@testing-library/dom";
import { page, userEvent } from "vitest/browser";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { i18n } from "@/i18n/i18next";
import type { AggregatedAgent } from "@/hooks/use-aggregated-agents";
import { buildHomeSessions } from "./model";
vi.mock("@/runtime/host-runtime", () => ({
  useHostRuntimeClient: () => null,
  getHostRuntimeStore: vi.fn(),
}));
vi.mock("@/components/rename-modal", () => ({ AdaptiveRenameModal: () => null }));
vi.mock("./favorites", () => ({
  FavoriteButton: () => null,
  useFavorites: { getState: () => ({ refresh: vi.fn() }) },
}));
vi.mock("@/components/session-hover-card", () => ({
  SessionHoverCard: ({ children }: { children: React.ReactNode }) => children,
}));
beforeEach(async () => {
  vi.stubGlobal("React", React);
  activeSessionHeightStore.setState({ height: 300 });
  useDismissedSessions.setState({ day: "", hidden: [] });
  useRecentPins.setState({ keys: [] });
  await i18n.changeLanguage("zh-CN");
});
let root: Root | undefined;
let container: HTMLDivElement;
afterEach(() => {
  if (root) act(() => root?.unmount());
  container?.remove();
});
function agent(input: Partial<AggregatedAgent>): AggregatedAgent {
  return {
    id: "same",
    serverId: "mac",
    serverLabel: "Mac",
    title: "Mac task",
    provider: "codex",
    status: "running",
    turn: { phase: "idle", cancellationRequestId: null },
    cwd: "/repo",
    createdAt: new Date(0),
    lastActivityAt: new Date(1000),
    lastUserMessageAt: null,
    requiresAttention: false,
    attentionReason: null,
    labels: {},
    ...input,
  };
}
it("groups recent activity by day and scrolls through every batch without losing selection or tabs", async () => {
  const today = new Date();
  today.setHours(12, 0, 0, 0);
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  const older = new Date(today.getFullYear() - 1, 0, 2, 12);
  const sessions = buildHomeSessions(
    Array.from({ length: 75 }, (_, index) =>
      agent({
        id: `paged-${String(index).padStart(2, "0")}`,
        title: `Paged conversation ${index}`,
        lastUserMessageAt: [today, yesterday, older][Math.floor(index / 35)]!,
        status: "idle",
      }),
    ),
    [{ serverId: "mac", label: "Mac", fresh: true, connected: true }],
  );
  const open = vi.fn();
  container = document.createElement("div");
  container.style.cssText = "display:flex;flex-direction:column;width:360px;height:600px";
  document.body.appendChild(container);
  root = createRoot(container);
  act(() =>
    root?.render(
      <ActiveSessionSidebarView
        sessions={sessions}
        selectedKey='["mac","paged-74"]'
        loading={false}
        openSession={open}
      />,
    ),
  );
  const ui = within(container);
  await vi.waitFor(() => expect(ui.getByText("今天")).toBeTruthy());
  expect(ui.queryByText("Paged conversation 74")).toBeNull();
  const list = ui.getByTestId("recent-sessions-list");
  const tabTop = ui.getByTestId("sidebar-tab-recent").getBoundingClientRect().top;
  const observed = new Set<string>();
  for (let index = 0; index < 30; index++) {
    list.scrollTop += 220;
    await new Promise((resolve) => setTimeout(resolve, 100));
    for (const header of ui.queryAllByTestId("recent-date-header"))
      observed.add(header.textContent ?? "");
    if (ui.queryByText("Paged conversation 74") && !ui.queryByTestId("recent-load-more")) break;
  }
  await vi.waitFor(() => expect(ui.getByText("Paged conversation 74")).toBeTruthy());
  const yesterdayLabel = yesterday.toLocaleDateString("zh-CN", {
    year: yesterday.getFullYear() === today.getFullYear() ? undefined : "numeric",
    month: "long",
    day: "numeric",
  });
  expect(observed.has(yesterdayLabel)).toBe(true);
  expect([...observed].some((text) => text.includes(String(older.getFullYear())))).toBe(true);
  expect(ui.getByTestId("sidebar-tab-recent").getBoundingClientRect().top).toBe(tabTop);
  expect(list.scrollTop).toBeGreaterThan(1000);
  expect(ui.queryByTestId("recent-load-more")).toBeNull();
  act(() => ui.getByText("Paged conversation 74").click());
  expect(open).toHaveBeenCalledExactlyOnceWith("mac", "paged-74");
  await page.screenshot({ path: "/private/tmp/paseo-recent-date-groups.png" });
});

it("pins above Today without duplicating a row or pinning the same ID on another host", async () => {
  const sessions = buildHomeSessions(
    [
      agent({ title: "今天的任务", lastUserMessageAt: new Date() }),
      agent({
        serverId: "remote",
        serverLabel: "Remote",
        title: "旧任务",
        lastUserMessageAt: new Date(1000),
      }),
    ],
    ["mac", "remote"].map((serverId) => ({
      serverId,
      label: serverId,
      fresh: true,
      connected: true,
    })),
  );
  const open = vi.fn();
  container = document.createElement("div");
  container.style.cssText = "display:flex;flex-direction:column;width:340px;height:600px";
  document.body.appendChild(container);
  root = createRoot(container);
  act(() =>
    root?.render(
      <ActiveSessionSidebarView sessions={sessions} loading={false} openSession={open} />,
    ),
  );
  const ui = within(container);
  const titles = () => ui.getAllByTestId("sidebar-active-title").map((node) => node.textContent);
  const titleColor = () => getComputedStyle(ui.getByText("旧任务")).color;
  const originalColor = titleColor();
  expect(titles()).toEqual(["今天的任务", "旧任务"]);
  const pin = ui.getByRole("button", { name: "置顶 旧任务" });
  expect(pin.checkVisibility({ checkOpacity: true })).toBe(false);
  await userEvent.hover(ui.getByText("旧任务"));
  expect(pin.checkVisibility({ checkOpacity: true })).toBe(true);
  act(() => pin.click());
  expect(titles()).toEqual(["旧任务", "今天的任务"]);
  expect(titleColor()).not.toBe(originalColor);
  expect(getComputedStyle(ui.getByText("今天的任务")).color).toBe(originalColor);
  expect(ui.getAllByRole("heading").map((node) => node.textContent)).toEqual(["置顶", "今天"]);
  await act(async () => {
    await useRecentPins.persist.rehydrate();
  });
  expect(titles()).toEqual(["旧任务", "今天的任务"]);
  await userEvent.hover(ui.getByText("今天的任务"));
  const unpin = ui.getByRole("button", { name: "取消置顶 旧任务" });
  expect(unpin.checkVisibility({ checkOpacity: true })).toBe(false);
  await userEvent.hover(ui.getByText("旧任务"));
  expect(unpin.checkVisibility({ checkOpacity: true })).toBe(true);
  await page.elementLocator(container).screenshot({ path: "/private/tmp/paseo-recent-pinned.png" });
  act(() => unpin.click());
  expect(ui.queryByText("置顶")).toBeNull();
  expect(titleColor()).toBe(originalColor);
  expect(titles()).toEqual(["今天的任务", "旧任务"]);
  expect(open).not.toHaveBeenCalled();
});

it("loads saved pins before paging and orders them by the last user message", async () => {
  const now = new Date();
  const sessions = buildHomeSessions(
    Array.from({ length: 45 }, (_, i) =>
      agent({
        id: String(i),
        title: `任务 ${i}`,
        lastUserMessageAt: new Date(now.getTime() - i * 1000),
        lastActivityAt: new Date(now.getTime() + i * 1000),
      }),
    ),
    [{ serverId: "mac", label: "Mac", fresh: true, connected: true }],
  );
  await AsyncStorage.setItem(
    "recent-session-pins",
    JSON.stringify({ state: { keys: ['["mac","44"]', '["mac","41"]'] }, version: 0 }),
  );
  await useRecentPins.persist.rehydrate();
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() =>
    root?.render(
      <ActiveSessionSidebarView sessions={sessions} loading={false} openSession={vi.fn()} />,
    ),
  );
  const ui = within(container);
  expect(
    ui
      .getAllByTestId("sidebar-active-title")
      .slice(0, 3)
      .map((node) => node.textContent),
  ).toEqual(["任务 41", "任务 44", "任务 0"]);
  expect(ui.getByTestId("recent-load-more")).toBeTruthy();
});

it("replaces Today with the calendar date when the open sidebar crosses midnight", async () => {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
  try {
    vi.setSystemTime(new Date(2026, 11, 31, 23, 59, 59));
    const sessions = buildHomeSessions(
      [agent({ lastUserMessageAt: new Date() })],
      [{ serverId: "mac", label: "Mac", fresh: true, connected: true }],
    );
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() =>
      root?.render(
        <ActiveSessionSidebarView sessions={sessions} loading={false} openSession={vi.fn()} />,
      ),
    );
    const header = () => within(container).getByTestId("recent-date-header").textContent;
    expect(header()).toBe("今天");
    await act(() => vi.advanceTimersByTimeAsync(1100));
    expect(header()).toBe("2026年12月31日");
  } finally {
    vi.useRealTimers();
  }
});

it("keeps running rows in place until a user sends another message", () => {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  const first = agent({ id: "a", lastUserMessageAt: new Date(1000) });
  const second = agent({ id: "b", lastUserMessageAt: new Date(2000) });
  const empty = agent({ id: "empty", lastActivityAt: new Date(10000) });
  const renderOrder = () => {
    const sessions = buildHomeSessions(
      [first, second, empty],
      [{ serverId: "mac", label: "Mac", connected: true, fresh: true }],
    );
    act(() =>
      root?.render(
        <ActiveSessionSidebarView sessions={sessions} loading={false} openSession={vi.fn()} />,
      ),
    );
    return within(container)
      .getAllByTestId(/^sidebar-active-session-mac-/)
      .map((el) => el.getAttribute("data-testid")?.replace("sidebar-active-session-mac-", ""));
  };
  expect(renderOrder()).toEqual(["b", "a", "empty"]);
  first.lastActivityAt = new Date(3000);
  expect(renderOrder()).toEqual(["b", "a", "empty"]);
  expect(within(container).getByText("暂无发言时间")).toBeTruthy();
  first.lastUserMessageAt = new Date(4000);
  expect(renderOrder()).toEqual(["a", "b", "empty"]);
});
