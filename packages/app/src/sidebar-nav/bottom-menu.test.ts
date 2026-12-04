import { describe, expect, it } from "vitest";
import { BOTTOM_MENU_IDS, resolveBottomMenuItems } from "./bottom-menu";
import { moveSidebarNavItem, setSidebarNavItemVisible } from "./model";

describe("bottom menu preferences", () => {
  it("places a toolbar plugin after hosts and restores its position and visibility on re-enable", () => {
    const group = {
      kind: "item" as const,
      key: "feishu",
      pluginId: "feishu-assistant",
      contributionId: "inbox",
      title: "飞书助手",
      targets: [],
    };
    const empty = { sidebarNavItems: [], bottomMenuItems: [] };
    const key = "plugin:feishu-assistant:inbox";
    expect(
      resolveBottomMenuItems(empty, [group])
        .map((i) => i.key)
        .slice(-2),
    ).toEqual(["hosts", key]);
    const saved = { ...empty, bottomMenuItems: [{ key, visible: false }] };
    expect(resolveBottomMenuItems(saved).some((i) => i.key === key)).toBe(false);
    expect(resolveBottomMenuItems(saved, [group])[0]).toMatchObject({ key, visible: false });
  });
  it("shows all seven icons by default and migrates the old navigation order", () => {
    expect(resolveBottomMenuItems({ bottomMenuItems: [], sidebarNavItems: [] })).toEqual(
      BOTTOM_MENU_IDS.map((key) => ({ key, visible: true })),
    );
    const items = resolveBottomMenuItems({
      bottomMenuItems: [],
      sidebarNavItems: [
        { key: "search", visible: false },
        { key: "plugin:offline:item", visible: true },
        { key: "history", visible: true },
      ],
    });
    expect(items.map((item) => item.key)).toEqual([
      "search",
      "history",
      "new-workspace",
      "schedules",
      "add-project",
      "usage",
      "hosts",
    ]);
    expect(items[0].visible).toBe(false);
  });

  it("reorders across the old section boundary and keeps hidden items on reload", () => {
    const settings = { bottomMenuItems: [], sidebarNavItems: [] };
    let preferences = moveSidebarNavItem({
      items: resolveBottomMenuItems(settings),
      previous: [],
      key: "add-project",
      direction: "up",
    });
    preferences = setSidebarNavItemVisible({
      items: resolveBottomMenuItems({ ...settings, bottomMenuItems: preferences }),
      previous: preferences,
      key: "hosts",
      visible: false,
    });
    const reloaded = resolveBottomMenuItems({
      sidebarNavItems: [{ key: "hosts", visible: true }],
      bottomMenuItems: JSON.parse(JSON.stringify(preferences)),
    });
    expect(reloaded.map((item) => item.key)).toEqual([
      "new-workspace",
      "history",
      "search",
      "add-project",
      "schedules",
      "usage",
      "hosts",
    ]);
    expect(reloaded.at(-1)).toEqual({ key: "hosts", visible: false });
  });

  it("deduplicates stored keys and keeps every icon hidden when requested", () => {
    const bottomMenuItems = BOTTOM_MENU_IDS.map((key) => ({ key, visible: false }));
    bottomMenuItems.push({ key: "hosts", visible: true });
    const items = resolveBottomMenuItems({ sidebarNavItems: [], bottomMenuItems });
    expect(items).toHaveLength(7);
    expect(items.every((item) => !item.visible)).toBe(true);
  });
});
