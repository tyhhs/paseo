import type { PluginServerContext } from "@getpaseo/plugin/server";
import { createAntigravityProvider } from "./server/provider.js";

import { antigravityQuota } from "./server/quota.js";

export default function contribute(server: PluginServerContext) {
  server.registerProvider(createAntigravityProvider());
  server.registerUsageSource(antigravityQuota);
  return () => {};
}
