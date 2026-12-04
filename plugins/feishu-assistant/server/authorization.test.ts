import { expect, it, vi } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import contribute from "../index.server.js";
import { initial, statusRpc, rulesRpc, loginRpc } from "../shared/contracts.js";
it("isolates two scanned accounts, restores previous rules, and rejects stale writes after reload", async () => {
  const root = mkdtempSync(join(tmpdir(), "feishu-accounts-"));
  const fake = join(root, "python");
  vi.stubEnv("PASEO_FEISHU_HOME", root);
  vi.stubEnv("LARKX_HOME", root);
  vi.stubEnv("PASEO_FEISHU_PYTHON", fake);
  writeFileSync(
    fake,
    `#!/usr/bin/env node
const fs=require("fs"),path=require("path");
const home=process.env.LARKX_HOME;
if(process.argv.includes("-u")){
 const uid=fs.readFileSync(path.join(process.env.PASEO_FEISHU_HOME,"scan"),"utf8");
 if(uid==="expired")process.exit(3);
 fs.writeFileSync(path.join(home,"credentials.json"),uid);
 console.log("OK "+JSON.stringify([uid,"用户"+uid]));
}else console.log(fs.readFileSync(path.join(home,"credentials.json"),"utf8"));
`,
    { mode: 0o700 },
  );
  const rpc = new Map<string, (i: unknown) => unknown>();
  const start = () =>
    contribute({
      handle: (def: { name: string }, callback: (i: unknown) => unknown) =>
        rpc.set(def.name, callback),
      paseo: {
        workspaces: { list: async () => ({ entries: [], pageInfo: { nextCursor: null } }) },
        providers: { waitForReady: async () => ({ entries: [] }) },
      },
    } as unknown as PluginServerContext);
  const call = (method: string, i: unknown = {}) => rpc.get(method)!(i);
  const status = () => statusRpc.output.parse(call("status"));
  const auth = async (i: unknown) => loginRpc.output.parse(await call("authorization", i));
  const rules = async (account: string) =>
    rulesRpc.output.parse(await call("rules.get", { account }));
  let close = start();
  const scan = async (uid: string, stage: string) => {
    const account = status().account;
    writeFileSync(join(root, "scan"), uid);
    const { attempt } = await auth({
      action: "start",
      account,
    });
    await vi.waitFor(
      async () => expect((await auth({ action: "poll", account, attempt })).stage).toBe(stage),
      { timeout: 4000 },
    );
  };
  try {
    await scan("101", "done");
    expect(call("status")).toMatchObject({
      account: "default",
      identity: "101",
      enabled: false,
    });
    await call("rules.save", {
      account: "default",
      revision: 0,
      config: { ...initial, global: { ...initial.global, pe: "账号甲" } },
    });
    await scan("expired", "expired");
    expect(status().identity).toBe("101");
    await scan("202", "done");
    const accountB = status().account;
    expect(accountB).not.toBe("default");
    expect((await rules(accountB)).revision).toBe(0);
    await expect(
      call("inbox.action", { account: "default", action: "send", id: 1 }),
    ).rejects.toThrow("账号已切换");
    await close();
    close = start();
    expect(status().identity).toBe("202");
    await scan("101", "done");
    expect((await rules("default")).config.global.pe).toBe("账号甲");
  } finally {
    await close();
    vi.unstubAllEnvs();
    rmSync(root, { recursive: true, force: true });
  }
});
