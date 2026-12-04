import { mkdtemp, cp, readFile, writeFile, rm, mkdir } from "node:fs/promises";
import {
  Inbox,
  openDb,
} from "../../../../plugins/feishu-assistant/server/store";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { expect, test } from "../support/fixtures";
import { connectNewWorkspaceDaemonClient } from "../support/helpers/new-workspace";
import { openAgentRoute, seedMockAgentWorkspace } from "../support/helpers/mock-agent";
import { expectComposerVisible } from "../support/helpers/composer";
import { gotoAppShell } from "../support/helpers/app";

import { addConnectedHostAndReload } from "../support/helpers/hosts";
import { startIsolatedHostDaemon } from "../support/helpers/isolated-host-daemon";

test("opens the Feishu inbox directly on the paired host from its text entry and handles empty and unavailable states", async ({
  page,
}) => {
  test.setTimeout(120000);
  const temp = await mkdtemp(join(tmpdir(), "feishu-ui-"));
  const plugin = join(temp, "plugin"),
    home = join(temp, "home");
  const client = await connectNewWorkspaceDaemonClient();
  const previous = await client.getDaemonConfig();
  const workspaceDir = join(temp, "回复测试工作区");
  try {
    await cp(
      resolve(__dirname, "../../../../plugins/feishu-assistant"),
      plugin,
      {
        recursive: true,
      }
    );
    await mkdir(home, { mode: 0o700 });
    const fixturePython = join(temp, "fixture-python");
    const source = openDb(join(home, "messages.db"));
    source.exec(
      "CREATE TABLE messages(id INTEGER PRIMARY KEY,chat_name TEXT,chat_id TEXT,msg_id TEXT); CREATE TABLE agent_sent(msg_id TEXT,chat_id TEXT); CREATE TABLE chats(chat_id TEXT,name TEXT,chat_type INTEGER,updated_at INTEGER); INSERT INTO messages VALUES(1,'测试私聊','77','123'),(2,'测试私聊','77','124'); INSERT INTO chats VALUES('77','仓南广场－工区健身房话题和活动安排测试群',2,1)"
    );
    source.close();
    const entry = join(plugin, "index.server.ts");
    await writeFile(
      entry,
      `import { Assistant as FixtureAssistant } from "./server/service.js";
       FixtureAssistant.prototype.catalog = async (cwd) => cwd?.endsWith("/回复测试工作区") ? ["codex/project-only"] : ["mock/ten-second-stream", "codex/ten-second-stream", "codex/default-only"];
       ` +
        "process.env.PASEO_FEISHU_HOME=" +
        JSON.stringify(home) +
        ";process.env.LARKX_HOME=" +
        JSON.stringify(home) +
        ";process.env.PASEO_FEISHU_PYTHON=" +
        JSON.stringify(fixturePython) +
        ";\n" +
        (await readFile(entry, "utf8"))
    );
    await client.patchDaemonConfig({ pluginsEnabled: true });
    expect(await client.installDirectoryPlugin(plugin)).toMatchObject({
      status: "running",
    });
    await mkdir(workspaceDir);
    const { workspace } = await client.createWorkspace({
      source: { kind: "directory", path: workspaceDir },
    });
    expect(workspace).toBeTruthy();
    const session = await seedMockAgentWorkspace({
      repoPrefix: "feishu-model-visibility-",
      title: "Shared model visibility",
    });
    try {
      await openAgentRoute(page, session);
      await expectComposerVisible(page);
      await page.getByRole("button", { name: /Select model/ }).click();
      const modelRow = page.getByTestId("model-row-mock-ten-second-stream");
      await expect(modelRow).toBeVisible();
      const favorite = page.getByTestId("model-pick-favorite-mock:ten-second-stream");
      await page.getByTestId("model-star-mock-ten-second-stream").click();
      await expect(favorite).toBeVisible();
      await page.getByTestId("selector-header-settings-mock").click();
      const settings = page.getByTestId("provider-settings-sheet");
      const hide = settings.getByRole("button", { name: "Hide ten-second-stream", exact: true });
      await hide.click();
      await expect(hide).toHaveCount(0);
      await settings.getByRole("button", { name: "Show hidden models (1)" }).click();
      await settings.getByRole("button", { name: "Show ten-second-stream", exact: true }).click();
      await expect(hide).toBeVisible();
      await hide.click();
      await page.keyboard.press("Escape");
      await expect(settings).toBeHidden();
      await expect(modelRow).toHaveCount(0);
      await expect(favorite).toHaveCount(0);
    } finally {
      await session.cleanup();
    }
    await gotoAppShell(page);
    const inboxEntry = page.getByText("飞书助手", { exact: true }).filter({ visible: true });
    await expect(page.getByTestId("sidebar-footer-bottom-line").getByRole("button", {name: "飞书助手"})).toHaveCount(0);
    await inboxEntry.click();
    await expect(page.getByText("登录飞书后查看收件箱")).toBeVisible();
    await page.addInitScript(() => {
      const unavailable = /此插件界面不可用|This plugin surface is unavailable/;
      new MutationObserver((records) => {
        for (const record of records) {
          const nodes =
            record.type === "characterData"
              ? [record.target]
              : Array.from(record.addedNodes);
          if (nodes.some((n) => unavailable.test(n.textContent ?? "")))
            document.documentElement.dataset.pluginErrorFlashed = "true";
        }
      }).observe(document, {
        childList: true,
        subtree: true,
        characterData: true,
      });
    });
    await page.reload();
    await expect(page.getByText("登录飞书后查看收件箱")).toBeVisible();
    expect(
      await page.locator("html").getAttribute("data-plugin-error-flashed")
    ).toBeNull();
    const hostButton = page.getByRole("button", { name: /⌄$/ });
    await hostButton.click();
    await expect(page.getByText("当前只配对了一台主机。")).toBeVisible();
    await page.screenshot({ path: test.info().outputPath("host-picker.png") });
    await hostButton.click();
    await page.getByRole("button", { name: "环境设置" }).click();
    await page.getByRole("button", { name: "检查环境" }).click();
    await expect(page.getByText(/LarkAgentX 未就绪/)).toBeVisible();
    await expect(
      page.getByRole("button", { name: "安装 LarkAgentX" })
    ).toBeVisible();

    await writeFile(
      fixturePython,
      `#!/usr/bin/env node
if(process.argv.includes("--version")) console.log("Python 3.11");
else if(process.argv[2]==="-u"){
 console.log("QR iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+yI6sAAAAASUVORK5CYII=");
 setTimeout(()=>process.exit(3),30000);
} else console.log("2.1.0");
`,
      { mode: 0o700 }
    );
    await page.getByRole("button", { name: "检查环境" }).click();
    await expect(page.getByText(/LarkAgentX 2.1.0/)).toBeVisible();
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "登录", exact: true }).click();
    await expect(page.getByText(/用要授权的飞书账号扫码/)).toBeVisible();
    await page.getByRole("button", { name: "取消授权" }).click();
    await expect(
      page.getByRole("button", { name: "登录", exact: true })
    ).toBeEnabled();
    await page.getByRole("tab", { name: "回复规则", exact: true }).click();
    const groupName = "仓南广场－工区健身房话题和活动安排测试群";
    const groupEntry = page.getByRole("button", {
      name: groupName,
      exact: true,
    });
    const directory = page.getByPlaceholder("搜索群名或群 ID");
    await expect(page.getByText("暂无单独配置的群聊")).toBeVisible({
      timeout: 25000,
    });
    await expect(groupEntry).toHaveCount(0);
    await directory.fill("无此群聊");
    await expect(page.getByText("未找到匹配的群聊")).toBeVisible();
    await directory.fill("77");
    await groupEntry.click();
    await expect(page.getByText("此群使用全局规则")).toBeVisible();
    await expect(groupEntry).toHaveCount(0);
    const groupBox = await directory.boundingBox();
    const detailBox = await page
      .getByRole("button", { name: "查看全局设置" })
      .boundingBox();
    expect(detailBox!.x).toBeGreaterThan(groupBox!.x + groupBox!.width);
    await page.getByRole("button", { name: "查看全局设置" }).click();
    await expect(page.getByText("默认回复规则")).toBeVisible();
    await page.getByRole("button", { name: "选择模型", exact: true }).click();
    await expect(page.getByRole("button", { name: "codex/ten-second-stream", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "mock/ten-second-stream", exact: true })).toHaveCount(0);
    await page.getByRole("tab", { name: /群聊设置/ }).click();
    await directory.fill("健身房");
    await groupEntry.click();
    await page.getByRole("button", { name: "自定义规则" }).click();
    await expect(groupEntry).toHaveCount(0);
    await expect(page.getByText(/继承/)).toHaveCount(0);
    await expect(
      page.getByText("助手默认工作区", { exact: true })
    ).toBeVisible();
    await page.getByRole("button", { name: "自动发送", exact: true }).click();
    await page.getByRole("button", { name: "草稿确认", exact: true }).click();
    await page.getByRole("button", { name: "选择模型", exact: true }).click();
    await expect(page.getByRole("button", { name: "codex/ten-second-stream", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "mock/ten-second-stream", exact: true })).toHaveCount(0);
    await page
      .getByRole("button", { name: "codex/default-only", exact: true })
      .click();
    await page.getByRole("button", { name: "选择工作区" }).click();
    const browser = page.getByTestId("add-project-flow-page-directory-browse");
    await expect(browser).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(browser).toBeHidden();
    await expect(page.getByText("助手默认工作区", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "选择工作区" }).click();
    await browser.getByTestId("add-project-flow-input").fill(workspaceDir);
    await browser.getByTestId("add-project-flow-go-to-path").click();
    await browser.getByTestId("add-project-flow-select-directory").click();
    await expect(browser).toBeHidden();
    await expect(page.getByText(workspaceDir, {exact: true})).toBeVisible();
    const staleModel = page.getByRole("button", {
      name: "codex/default-only（当前工作区不可用）",
    });
    await expect(staleModel).toBeVisible();
    await page.getByRole("button", { name: "保存规则" }).click();
    await expect(
      page.getByText(/模型 codex\/default-only 在回复工作区/)
    ).toBeVisible();
    await staleModel.click();
    await expect(
      page.getByRole("button", { name: "codex/default-only", exact: true })
    ).toHaveCount(0);
    await page
      .getByRole("button", { name: "codex/project-only", exact: true })
      .click();
    await page.screenshot({
      path: test.info().outputPath("group-workspace.png"),
    });
    await page.getByRole("button", { name: "替换", exact: true }).click();
    await page
      .getByPlaceholder("描述回复风格和业务规则")
      .fill("用一句中文回复");
    await page.getByRole("button", { name: "保存规则" }).click();
    await expect(page.getByText("回复规则已保存", {exact: true}).first()).toBeVisible();
    const persisted = new Inbox(join(home, "default", "inbox.db"));
    try {
      await expect
        .poll(() => persisted.config().groups["77"]?.pe)
        .toBe("用一句中文回复");
      await expect(groupEntry).toBeVisible();
      expect(persisted.config().groups["77"]?.model).toBe("codex/project-only");
      expect(persisted.config().groups["77"]?.delivery).toBeNull();
      expect(persisted.config().groups["77"]?.workspaceId).toBe(workspace?.id);
      await page.getByRole("button", { name: "选择工作区" }).click();
      await expect(browser.getByText(workspaceDir, { exact: true })).toBeVisible();
      await browser.getByTestId("add-project-flow-new-folder").click();
      await page.getByTestId("add-project-flow-input").fill("新目录");
      await page.getByTestId("add-project-flow-create-directory").click();
      await expect(page.getByText(join(workspaceDir, "新目录"), { exact: true })).toBeVisible();
      await page.getByRole("button", {name: "使用全局工作区"}).click();
      await expect(page.getByText("助手默认工作区", {exact: true})).toBeVisible();
      await page.getByRole("button", { name: "关闭此群回复" }).click();
      await page.getByRole("button", { name: "保存规则" }).click();
      await expect
        .poll(() => persisted.config().groups["77"]?.enabled)
        .toBe(false);
      await expect(groupEntry).toContainText("已关闭");
      await page.getByRole("button", { name: "使用全局设置" }).click();
      await page.getByRole("button", { name: "保存规则" }).click();
      await expect.poll(() => persisted.config().groups["77"]).toBeUndefined();
      await expect(groupEntry).toHaveCount(0);
    } finally {
      persisted.db.close();
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await gotoAppShell(page);
    await page.getByRole("button", { name: "Open menu", exact: true }).first().click();
    await inboxEntry.click();
    await page.getByRole("tab", { name: "回复规则", exact: true }).click();
    await expect(directory).toBeVisible();
    await directory.fill("健身房");
    await groupEntry.click();
    await expect(directory).toBeHidden();
    await expect(page.getByText("此群使用全局规则")).toBeVisible();
    await page.getByRole("button", { name: "返回群聊列表" }).click();
    await expect(directory).toBeVisible();
    await page
      .getByRole("tab", { name: "收件箱", exact: true })
      .click({ timeout: 10000 });
    await expect(page.getByText("登录飞书后查看收件箱")).toBeVisible();
    await expect(
      page.getByRole("button", { name: "待确认", exact: true })
    ).toBeDisabled();
    const filterTops = await Promise.all(
      ["待确认", "处理中", "已发送", "已忽略", "异常"].map(async (name) => {
        const bounds = await page
          .getByRole("button", { name, exact: true })
          .boundingBox();
        return bounds && Math.round(bounds.y);
      })
    );
    expect(new Set(filterTops).size).toBe(1);
    await writeFile(join(home, "credentials.json"), "{}");
    const store = new Inbox(join(home, "default", "inbox.db"));
    try {
      store.set("uid", "100");
      store.set("enabled", 1);
      store.set("displayName", "测试账号");
      const now = Math.floor(Date.now() / 1000);
      store.ingest(
        [
          {
            id: 1,
            msg: "123",
            chat: "77",
            name: "测试私聊",
            dm: true,
            root: "",
            sender: "88",
            who: "小夏",
            text: "何时开始？",
            time: now,
            supported: true,
            at: false,
          },
        ],
        1,
        Date.now()
      );
      store.tx(() =>
        store.update(store.detail(1), "draft", { body: "周四开始。" })
      );
    } finally {
      store.db.close();
    }
    await page.getByRole("button", { name: "切换账号", exact: true }).click();
    await expect(page.getByText(/切换账号将暂停/)).toBeVisible();
    await page.getByRole("button", { name: "取消", exact: true }).click();
    const status = await client.invokePluginRpc(
      "feishu-assistant",
      "status",
      {}
    );
    expect(status).toMatchObject({ enabled: true });
    await page.getByRole("button", { name: "切换账号", exact: true }).click();
    await page.getByRole("button", { name: "暂停监听并切换账号" }).click();
    await expect(page.getByText(/用要授权的飞书账号扫码/)).toBeVisible();
    expect(
      await client.invokePluginRpc("feishu-assistant", "status", {})
    ).toMatchObject({
      enabled: false,
    });
    await page.getByRole("button", { name: "取消授权" }).click();
    await page.getByRole("button", { name: /测试私聊/ }).click();
    await page.getByPlaceholder("编辑回复正文").fill("周五开始。");
    await page.getByRole("button", { name: "保存草稿" }).click();
    await page.getByRole("button", { name: "返回收件箱" }).click();
    await page.getByRole("button", { name: /测试私聊/ }).click();
    await expect(page.getByPlaceholder("编辑回复正文")).toHaveValue(
      "周五开始。"
    );
    await page.getByRole("button", { name: "发送…" }).click();
    await expect(page.getByText("以 100 发送至 测试私聊（77）")).toBeVisible();
    await page.getByRole("button", { name: "取消", exact: true }).click();
    await page.getByRole("button", { name: "忽略", exact: true }).click();
    await page.getByRole("button", { name: "返回收件箱" }).click();
    await page.getByRole("button", { name: "已忽略", exact: true }).click();
    await expect(page.getByRole("button", { name: /测试私聊/ })).toBeVisible();
    // The fixture has no network transport. It accepts exactly the expected destination and body.
    await writeFile(
      fixturePython,
      `#!/usr/bin/env node
const fs=require("node:fs");
if(process.argv.includes("send")){
 if(!process.argv.includes("77")||fs.readFileSync(0,"utf8")!=="已复核正文") process.exit(1);
 console.log("已发送 msg_id=99001");
}else if(process.argv.includes("-u")) console.log("running");
else if(process.argv.some(v=>v.includes("a.fetch_web_user()"))) console.log("测试账号");
else console.log("100");
`,
      { mode: 0o700 }
    );
    const startListening = page.getByRole("button", {
      name: "启用监听",
      exact: true,
    });
    const pauseListening = page.getByRole("button", {
      name: "暂停监听",
      exact: true,
    });
    for (const [action, expected] of [
      [startListening, pauseListening],
      [pauseListening, startListening],
      [startListening, pauseListening],
    ]) {
      await action.click();
      await expect(expected).toBeEnabled();
      await expect(
        page.getByText(/Cannot destructure|Cannot convert undefined or null/i)
      ).toHaveCount(0);
    }
    const next = new Inbox(join(home, "default", "inbox.db"));
    try {
      const msg = next.detail(1).messages[0];
      next.ingest(
        [{ ...msg, id: 2, msg: "124", text: "第二条消息" }],
        2,
        Date.now()
      );
      next.tx(() =>
        next.update(next.detail(2), "draft", { body: "已复核正文" })
      );
    } finally {
      next.db.close();
    }
    await page.getByRole("button", { name: /^待确认/ }).click();
    await page.getByRole("button", { name: /第二条消息/ }).click();
    await page.getByRole("button", { name: "发送…" }).click();
    await page.getByRole("button", { name: "确认发送" }).click();
    await expect(page.getByText(/人工确认.*99001/)).toBeVisible();
    const primaryUrl = page.url();
    await page.setViewportSize({ width: 1152, height: 768 });
    const targetPython = join(temp, "target-python");
    const secondary = await startIsolatedHostDaemon("feishu-target", {
      environment: {
        NODE_ENV: "development",
        PASEO_FEISHU_HOME: join(temp, "other-home"),
        LARKX_HOME: join(temp, "other-home"),
        PASEO_FEISHU_PYTHON: targetPython,
      },
    });
    try {
      const remote = await connectNewWorkspaceDaemonClient({
        port: secondary.port,
        ownProjects: false,
      });
      try {
        await remote.patchDaemonConfig({ pluginsEnabled: false });
        await addConnectedHostAndReload(page, {
          serverId: secondary.serverId,
          port: secondary.port,
          label: "测试目标",
          primaryLabel: "测试来源",
        });
        await page.evaluate(() => {
          const nonce = localStorage.getItem("@paseo:e2e-seed-nonce");
          if (nonce)
            localStorage.setItem("@paseo:e2e-disable-default-seed-once", nonce);
        });
        await page.goto(primaryUrl);
        const sourceButton = page.getByRole("button", {
          name: "测试来源 ⌄",
          exact: true,
        });
        await sourceButton.click();
        const target = page.getByRole("button", {
          name: "测试目标 · 待检查",
          exact: true,
        });
        await expect(target).toBeEnabled();
        const accountButton = page.getByRole("button", {
          name: "切换账号",
          exact: true,
        });
        const listenButton = page.getByRole("button", {
          name: "暂停监听",
          exact: true,
        });
        for (const button of [sourceButton, accountButton, listenButton]) {
          await expect(button).toHaveCSS("border-top-width", "1px");
        }
        await expect(
          page.getByText("监听运行中", { exact: true })
        ).toBeVisible();
        await expect(page.getByText(/no such table/)).toHaveCount(0);
        await page.screenshot({
          path: test.info().outputPath("host-picker.png"),
        });
        await target.click();
        await page.getByRole("button", { name: "开启主机插件功能" }).click();
        await page.getByRole("button", { name: "安装飞书助手" }).click();
        await page.getByRole("button", { name: "安装 LarkAgentX" }).click();
        await expect(
          page.getByText(/请修复主机指定的 PASEO_FEISHU_PYTHON/)
        ).toBeVisible();
        expect(
          await client.invokePluginRpc("feishu-assistant", "status", {})
        ).toMatchObject({
          enabled: true,
        });
        await cp(fixturePython, targetPython);
        await page.getByRole("button", { name: "重新检查" }).click();
        await expect(page.getByText(/LarkAgentX 100/)).toBeVisible();
        expect(
          await client.invokePluginRpc("feishu-assistant", "status", {})
        ).toMatchObject({
          enabled: true,
        });
        await page.getByRole("button", { name: "继续切换" }).click();
        const chooseHost = async () => {
          await sourceButton.click();
          await page
            .getByRole("button", { name: "测试目标", exact: true })
            .click();
          await page.getByRole("button", { name: "继续切换" }).click();
        };
        await expect(
          page.getByText(/切换后将停止 测试来源 的监听/)
        ).toBeVisible();
        await page.getByRole("button", { name: "取消", exact: true }).click();
        expect(
          await client.invokePluginRpc("feishu-assistant", "status", {})
        ).toMatchObject({
          enabled: true,
        });
        await chooseHost();
        await page.getByRole("button", { name: "停止监听并切换" }).click();
        await expect(page).toHaveURL(/feishu-target.*inbox/);
        await expect(
          page.getByRole("button", { name: "登录", exact: true })
        ).toBeVisible();
        expect(
          await client.invokePluginRpc("feishu-assistant", "status", {})
        ).toMatchObject({
          enabled: false,
        });
        expect(
          await remote.invokePluginRpc("feishu-assistant", "status", {})
        ).toMatchObject({
          enabled: false,
        });
      } finally {
        await remote.close();
      }
    } finally {
      await secondary.close();
    }
    await page.goto(primaryUrl.replace(/\/inbox(?=[?#]|$)/, "/missing-screen"));
    await expect(
      page.getByText(/此插件界面不可用|This plugin surface is unavailable/)
    ).toBeVisible();
  } finally {
    const created = (await client.fetchWorkspaces()).entries.find(
      entry => entry.workspaceDirectory === join(workspaceDir, "新目录"),
    );
    if (created) await client.removeProject(created.projectId);
    await client.removePlugin("feishu-assistant").catch(() => {});
    await client.patchDaemonConfig({
      pluginsEnabled: previous.config.pluginsEnabled ?? false,
    });
    await client.close();
    await rm(temp, { recursive: true, force: true });
  }
});
