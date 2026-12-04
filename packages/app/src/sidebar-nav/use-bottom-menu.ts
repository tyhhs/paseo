import { useCallback, useMemo } from "react";
import { useAppSettings } from "@/hooks/use-settings";
import { resolveBottomMenuItems } from "./bottom-menu";
import { moveSidebarNavItem, setSidebarNavItemVisible } from "./model";

import { useInstalledPlugins } from "@/plugins/registry";
import { groupPluginSidebarItems, isToolbarGroup } from "@/plugins/sidebar-groups";

export function useBottomMenu() {
  const plugins = useInstalledPlugins();
  const groups = useMemo(
    () => groupPluginSidebarItems(plugins, "footer").filter(isToolbarGroup),
    [plugins],
  );
  const { settings, updateSettings } = useAppSettings();
  const { bottomMenuItems, sidebarNavItems } = settings;
  const items = useMemo(
    () => resolveBottomMenuItems({ bottomMenuItems, sidebarNavItems }, groups),
    [bottomMenuItems, sidebarNavItems, groups],
  );
  const setVisible = useCallback(
    (key: string, visible: boolean) => {
      void updateSettings((current) => ({
        bottomMenuItems: setSidebarNavItemVisible({
          items: resolveBottomMenuItems(current, groups),
          previous: current.bottomMenuItems,
          key,
          visible,
        }),
      }));
    },
    [updateSettings, groups],
  );
  const move = useCallback(
    (key: string, direction: "up" | "down") => {
      void updateSettings((current) => ({
        bottomMenuItems: moveSidebarNavItem({
          items: resolveBottomMenuItems(current, groups),
          previous: current.bottomMenuItems,
          key,
          direction,
        }),
      }));
    },
    [updateSettings, groups],
  );
  return { items, setVisible, move };
}
