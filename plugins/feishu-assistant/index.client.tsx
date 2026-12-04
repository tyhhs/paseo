import { useCallback } from "react";
import { SidebarRow } from "@getpaseo/plugin/client/ui";
import type { PluginClientContext, PluginSidebarItemProps } from "@getpaseo/plugin/client";
import { InboxScreen } from "./client/inbox.js";

function SidebarInboxItem({ openScreen, currentScreen }: PluginSidebarItemProps) {
  const open = useCallback(() => openScreen({ screenId: "inbox" }), [openScreen]);
  return (
    <SidebarRow
      label="飞书助手"
      active={currentScreen?.screenId === "inbox"}
      onPress={open}
    />
  );
}

export default function contribute(client: PluginClientContext) {
  client.addScreen({
    id: "inbox",
    title: "飞书助手",
    handlesHostSelection: true,
    Component: InboxScreen,
  });
  client.addSidebarFooterItem({
    id: "inbox",
    title: "飞书助手",
    Component: SidebarInboxItem,
  });
  return () => {};
}
