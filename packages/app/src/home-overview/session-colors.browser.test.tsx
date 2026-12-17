import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { within } from "@testing-library/dom";
import { userEvent } from "vitest/browser";
import { expect, it, vi } from "vitest";
import { i18n } from "@/i18n/i18next";
import { ActiveSessionSidebarView } from "./sidebar-view";
import { SidebarConversationList } from "@/components/sidebar/sidebar-conversation-list";
import { useSessionColors } from "./session-colors";
import type { HomeSession } from "./model";
import type { SessionColorMutation } from "@/hosts/shared-session-colors";

const mocks = vi.hoisted(() => ({ request: vi.fn(), toast: { error: vi.fn() } }));
vi.mock("@/stores/workspace-layout-store", () => ({
  useWorkspaceLayoutStore: (
    selector: (state: { activeConversationByWorkspace: Record<string, string> }) => unknown,
  ) => selector({ activeConversationByWorkspace: {} }),
  collectAllTabs: () => [],
}));
vi.mock("expo-router", () => ({ router: { push: vi.fn(), replace: vi.fn() } }));
vi.mock("@/runtime/host-runtime", () => ({
  useHostRuntimeClient: () => null,
  useHosts: () => [{ serverId: "srv_mac", label: "Mac" }],
  getHostRuntimeStore: () => ({ requestSessionColors: mocks.request }),
}));
vi.mock("@/components/rename-modal", () => ({ AdaptiveRenameModal: () => null }));
vi.mock("@/utils/navigate-to-agent", () => ({ navigateToAgent: vi.fn() }));
vi.mock("@/utils/confirm-dialog", () => ({ confirmDialog: vi.fn() }));
vi.mock("@/contexts/toast-api-context", () => ({ useToast: () => mocks.toast }));
vi.mock("./favorites", () => ({
  FavoriteButton: () => null,
  useFavorites: { getState: () => ({ refresh: vi.fn() }) },
}));
vi.mock("@/components/ui/hover-card", () => {
  const Content = ({ children }: { children: React.ReactNode }) => <div>{children}</div>;
  return { HoverCard: Content, HoverCardTrigger: Content, HoverCardContent: Content };
});

it("colors recent, favorites, workspace and hover titles together; dots have no visible labels; default resets", async () => {
  vi.stubGlobal("React", React);
  await i18n.changeLanguage("zh-CN");
  useSessionColors.setState({ document: { revision: 0, entries: [] }, pending: [], error: null });
  let revision = 0;
  mocks.request.mockImplementation(async (input: SessionColorMutation) => ({
    revision: ++revision,
    entries: input.color ? [input] : [],
  }));
  const container = document.createElement("div");
  container.style.cssText = "display:flex;flex-direction:column;width:700px;height:1000px";
  document.body.appendChild(container);
  const root = createRoot(container);
  const session = {
    state: "idle",
    agent: {
      id: "agent-1",
      serverId: "srv_mac",
      serverLabel: "Mac",
      title: "目标会话",
      provider: "codex",
      cwd: "/repo",
      lastActivityAt: new Date(),
    },
  } as HomeSession;
  const open = vi.fn();
  try {
    act(() =>
      root.render(
        <>
          <ActiveSessionSidebarView
            sessions={[session]}
            selectedKey='["srv_mac","agent-1"]'
            loading={false}
            openSession={open}
            favorites={[
              {
                serverId: "srv_mac",
                agentId: "agent-1",
                title: "目标会话",
                hostLabel: "Mac",
                addedAt: 1,
              },
            ]}
          />
          <SidebarConversationList
            serverId="srv_mac"
            workspaceId="w"
            rows={[
              {
                id: "row-1",
                agentId: "agent-1",
                serverId: "srv_mac",
                title: "目标会话",
                ended: false,
              },
            ]}
            workspaceSelected={false}
            onOpenWorkspace={open}
          />
        </>,
      ),
    );
    const ui = within(container);
    const recentTitle = ui.getByTestId("sidebar-active-title");
    const workspaceTitle = within(ui.getByTestId("sidebar-conversation-row-1")).getByText(
      "目标会话",
    );
    const initial = getComputedStyle(recentTitle).color;
    const dots = ui.getAllByTestId("session-title-colors")[0]!;
    expect(dots.textContent).toBe("");
    expect(within(dots).getAllByRole("radio")).toHaveLength(5);
    act(() => within(dots).getByTestId("session-color-red").click());
    await vi.waitFor(() => expect(getComputedStyle(recentTitle).color).not.toBe(initial));
    const red = getComputedStyle(recentTitle).color;
    act(() => within(dots).getByTestId("session-color-blue").click());
    await vi.waitFor(() => expect(getComputedStyle(recentTitle).color).not.toBe(red));
    const blue = getComputedStyle(recentTitle).color;
    expect(getComputedStyle(workspaceTitle).color).toBe(blue);
    for (const title of ui.getAllByText("目标会话"))
      expect(getComputedStyle(title).color).toBe(blue);
    expect(within(dots).getByTestId("session-color-blue").getAttribute("aria-checked")).toBe(
      "true",
    );
    await userEvent.hover(recentTitle);
    act(() => ui.getByRole("button", { name: "置顶 目标会话" }).click());
    expect(ui.queryByTestId("session-title-colors")).toBeNull();
    for (const title of ui.getAllByText("目标会话")) {
      expect(getComputedStyle(title).color).toBe(red);
    }
    act(() => ui.getByTestId("sidebar-tab-favorites").click());
    expect(getComputedStyle(ui.getByTestId("sidebar-active-title")).color).toBe(red);
    expect(ui.queryByTestId("session-title-colors")).toBeNull();
    act(() => ui.getByTestId("sidebar-tab-recent").click());
    await userEvent.hover(ui.getByTestId("sidebar-active-title"));
    act(() => ui.getByRole("button", { name: "取消置顶 目标会话" }).click());
    expect(getComputedStyle(ui.getByTestId("sidebar-active-title")).color).toBe(blue);
    expect(getComputedStyle(workspaceTitle).color).toBe(blue);
    expect(mocks.request).toHaveBeenCalledTimes(2);
    act(() => ui.getByTestId("sidebar-tab-favorites").click());
    await vi.waitFor(() => expect(ui.getByTestId("sidebar-active-title")).toBeTruthy());
    expect(getComputedStyle(ui.getByTestId("sidebar-active-title")).color).toBe(blue);
    const favoriteDots = ui.getAllByTestId("session-title-colors")[0]!;
    act(() => within(favoriteDots).getByTestId("session-color-default").click());
    await vi.waitFor(() => expect(getComputedStyle(workspaceTitle).color).toBe(initial));
    expect(mocks.request).toHaveBeenLastCalledWith({
      serverId: "srv_mac",
      agentId: "agent-1",
      color: null,
    });
  } finally {
    act(() => root.unmount());
    container.remove();
  }
});
