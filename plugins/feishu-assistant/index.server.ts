import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
  chmodSync,
  rmSync,
} from "node:fs";
import { createHash, randomUUID } from "node:crypto";
import { dirname, join } from "node:path";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import {
  actionRpc,
  controlRpc,
  detailRpc,
  listRpc,
  rulesRpc,
  modelsRpc,
  saveRpc,
  statusRpc,
  profileRpc,
  item,
  environmentRpc,
  loginRpc,
} from "./shared/contracts.js";
import { Assistant } from "./server/service.js";
import { Lark } from "./server/lark.js";
import { Authorization } from "./server/authorization.js";
import { Environment, pluginHome } from "./server/environment.js";

export default function contribute(server: PluginServerContext) {
  const dir = pluginHome();
  const base = process.env.PASEO_FEISHU_ACCOUNT || "default";
  const marker = join(dir, "active-account");
  const initial = existsSync(marker) ? readFileSync(marker, "utf8").trim() : base;
  const open = (id: string) => {
    if (!/^[A-Za-z0-9_-]{1,32}$/.test(id)) throw Error("账号标识无效");
    return new Assistant(server.paseo, join(dir, id), id);
  };
  let service = open(initial);
  const auth = new Authorization(),
    environment = new Environment();
  const pending = new Set<Promise<unknown>>();
  const account = () => service.lark.account;
  function scoped(expected?: string, write = false) {
    if ((expected ?? base) !== account()) throw Error("当前飞书账号已切换，请刷新");
    if (auth.state.stage === "applying" || (write && auth.pending))
      throw Error("正在授权，请稍后重试");
    return service;
  }
  async function track<T>(work: Promise<T>) {
    pending.add(work);
    try {
      return await work;
    } finally {
      pending.delete(work);
    }
  }
  async function activate(uid: string, name: string, temp: string) {
    await Promise.allSettled(pending);
    const legacy = new Lark(base);
    const legacyCredentials = join(dirname(legacy.path), "credentials.json");
    const legacyUid = await legacy.identity().catch(() => "");
    const activeUid = service.inbox.get("uid");
    const id =
      (account() === base &&
        (activeUid === uid || (!activeUid && !existsSync(legacyCredentials)))) ||
      legacyUid === uid
        ? base
        : "u_" + createHash("sha256").update(uid).digest("hex").slice(0, 28);
    const previous = service;
    const next = id === account() ? previous : open(id);
    try {
      if (next.inbox.get("uid") && next.inbox.get("uid") !== uid) throw Error("账号不匹配");
      await next.control("pause");
      const dest = dirname(next.lark.path);
      mkdirSync(dest, { recursive: true, mode: 0o700 });
      const file = join(dest, ".login-" + randomUUID());
      try {
        copyFileSync(join(temp, "credentials.json"), file);
        chmodSync(file, 0o600);
        renameSync(file, join(dest, "credentials.json"));
      } finally {
        rmSync(file, { force: true });
      }
      next.inbox.tx(() => {
        next.inbox.set("uid", uid);
        next.inbox.set("displayName", name === "默认账号" ? uid : name);
      });
      writeFileSync(marker + ".tmp", id, { mode: 0o600 });
      renameSync(marker + ".tmp", marker);
    } catch (err) {
      if (next !== previous) await next.close();
      throw err;
    }
    service = next;
    if (next !== previous) await previous.close();
  }
  server.handle(environmentRpc, async (i) => {
    if (i.install) await environment.install();
    return environment.check();
  });
  server.handle(loginRpc, async (i) => {
    if (i.action === "start") {
      const current = scoped(i.account, true);
      if (current.inbox.enabled && !i.confirmPause) throw Error("切换账号将暂停当前监听，请先确认");
      auth.start(activate);
      await current.control("pause");
    } else {
      if (!i.attempt || i.attempt !== auth.state.attempt) throw Error("授权已结束，请重新开始");
      if (i.action === "cancel") auth.cancel();
    }
    return { ...auth.state };
  });
  server.handle(profileRpc, async (i) => {
    const current = scoped(i.account);
    const uid = await current.identity();
    return current.lark.profileName(uid);
  });
  server.handle(statusRpc, () => ({
    enabled: service.inbox.enabled,
    account: account(),
    identity: service.inbox.get("uid"),
    hasCredentials: existsSync(join(dirname(service.lark.path), "credentials.json")),
    name: service.inbox.get("displayName"),
    listener: service.lark.listener,
    pending: service.inbox.pending,
    error: service.error,
    last: Number(service.inbox.get("last")),
    revision: service.inbox.revision,
  }));
  server.handle(listRpc, (i) =>
    item.array().parse(scoped(i.account).inbox.list(i.filter, i.before)),
  );
  server.handle(detailRpc, (i) => scoped(i.account).inbox.detail(i.id));
  server.handle(modelsRpc, (i) => scoped(i.account).workspaceModels(i.workspaceId));
  server.handle(rulesRpc, async (i) => {
    const current = scoped(i.account);
    const chats = current.lark.chats(),
      config = current.inbox.config(),
      revision = current.inbox.revision;
    const [models, workspaces] = await Promise.all([
      i.includeModels === false ? [] : current.workspaceModels(config.global.workspaceId),
      current.workspaces(),
    ]);
    return { config, revision, chats, models, workspaces };
  });
  server.handle(saveRpc, async (i) => {
    await track(scoped(i.account, true).save(i.config, i.revision));
    return null;
  });
  server.handle(controlRpc, async (i) => {
    await track(scoped(i.account, true).control(i.action));
    return null;
  });
  server.handle(actionRpc, async (i) => {
    await track(scoped(i.account, true).action(i));
    return null;
  });
  return async () => {
    await auth.finishing;
    auth.cancel();
    await Promise.allSettled(pending);
    await environment.installing;
    await service.close();
  };
}
