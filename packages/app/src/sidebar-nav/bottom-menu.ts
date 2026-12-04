import type { PluginSidebarGroup } from "@/plugins/sidebar-groups";
import { pluginSidebarNavKey, builtinSidebarNavLabelKey, type SidebarNavPreference } from "./model";

export const BOTTOM_MENU_IDS = [
  "new-workspace",
  "history",
  "search",
  "schedules",
  "add-project",
  "usage",
  "hosts",
] as const;
export type BottomMenuId = (typeof BOTTOM_MENU_IDS)[number];
export type BottomMenuItem =
  | (SidebarNavPreference & { key: BottomMenuId })
  | (SidebarNavPreference & { group: PluginSidebarGroup });

export function bottomMenuLabelKey(id: BottomMenuId): string {
  if (id === "add-project") return "sidebar.actions.addProject";
  if (id === "hosts") return "sidebar.actions.hosts";
  return builtinSidebarNavLabelKey(id);
}

export function resolveBottomMenuItems(
  settings: {
    bottomMenuItems: readonly SidebarNavPreference[];
    sidebarNavItems: readonly SidebarNavPreference[];
  },
  groups: readonly PluginSidebarGroup[] = [],
): BottomMenuItem[] {
  // Preserve the old navigation order. The old footer preference controlled a summary,
  // not the Usage icon, which has always been visible.
  const preferences = settings.bottomMenuItems.length
    ? settings.bottomMenuItems
    : settings.sidebarNavItems;
  const available: BottomMenuItem[] = [
    ...BOTTOM_MENU_IDS.map((key) => ({ key, visible: true })),
    ...groups.map((group) => ({ key: pluginSidebarNavKey(group), group, visible: true })),
  ];
  const items: BottomMenuItem[] = [];
  const placed = new Set<string>();
  for (const preference of preferences) {
    const item = available.find(({ key }) => key === preference.key);
    if (!item || placed.has(item.key)) continue;
    items.push({ ...item, visible: preference.visible });
    placed.add(item.key);
  }
  for (const item of available) {
    if (!placed.has(item.key)) items.push(item);
  }
  return items;
}
