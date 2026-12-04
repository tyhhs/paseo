import { afterEach, expect, it, vi } from "vitest";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readlinkSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Assistant } from "./service.js";
import { replaceRuntimeLink } from "./environment.js";
import { Inbox, openDb } from "./store.js";
import { Lark } from "./lark.js";
import { acceptsMessage, effective, initial, type Message } from "../shared/contracts.js";
const m: Message = {
  id: 2,
  msg: "22",
  chat: "333",
  name: "产品群",
  dm: false,
  root: "",
  sender: "444",
  who: "小陈",
  text: "进度如何？",
  time: Math.floor(Date.now() / 1000),
  supported: true,
  at: true,
};
const rule = {
  enabled: true,
  peMode: "append" as const,
  pe: "使用简体中文",
  model: "claude/test",
  trigger: null,
  keywords: null,
  delivery: "auto" as const,
};
const config = { global: { ...initial.global, model: "codex/other" }, groups: { "333": rule } };
const dirs: string[] = [];
function dir() {
  const p = mkdtempSync(join(tmpdir(), "paseo-feishu-test-"));
  dirs.push(p);
  return p;
}
afterEach(() => {
  for (const p of dirs.splice(0)) rmSync(p, { recursive: true, force: true });
});
it("marks only historical agents recorded in Feishu bindings or replies", async () => {
  const path = dir();
  const inbox = new Inbox(join(path, "inbox.db"));
  inbox.db.prepare("INSERT INTO bindings VALUES(?,?)").run("lane", JSON.stringify({ id: "active" }));
  inbox.ingest([m], 1, 1000);
  inbox.update(inbox.detail(1), "draft", { agent: "previous" });
  inbox.db.close();
  const setLabels = vi.fn();
  const ref = vi.fn(() => ({ refresh: async () => ({ agent: { labels: {} } }), setLabels }));
  const service = new Assistant({ agents: { ref } } as never, path, "default");
  try {
    await vi.waitFor(() => expect(service.inbox.get("replyAgentsLabeled")).toBe("1"));
    expect(ref.mock.calls).toEqual([["active"], ["previous"]]);
    expect(setLabels).toHaveBeenCalledTimes(2);
    expect(setLabels).toHaveBeenCalledWith({ "paseo.feishu.reply": "true" });
  } finally {
    await service.close();
  }
});
it("inherits per-group rules and always keeps private messages in review", () => {
  expect(effective(config, "333", false)).toMatchObject({
    model: "claude/test",
    delivery: "auto",
    pe: initial.global.pe + "\n使用简体中文",
  });
  const scoped = {
    global: { ...config.global, workspaceId: "one" },
    groups: { "333": { ...rule, workspaceId: "two" } },
  };
  expect(effective(scoped, "444", false).workspaceId).toBe("one");
  expect(effective(scoped, "333", false).workspaceId).toBe("two");
  expect(effective(scoped, "333", true).workspaceId).toBe("one");
  const inherited = effective(config, "444", false);
  expect(inherited).toMatchObject({
    enabled: true,
    model: "codex/other",
    trigger: "mention",
    delivery: "draft",
  });
  expect(acceptsMessage(inherited, m)).toBe(true);
  expect(acceptsMessage(inherited, { ...m, at: false })).toBe(false);
  const paused = { ...config, groups: { "333": { ...rule, enabled: false } } };
  expect(acceptsMessage(effective(paused, "333", false), m)).toBe(false);
  const all = { ...config, groups: { "333": { ...rule, trigger: "all" as const } } };
  expect(acceptsMessage(effective(all, "333", false), { ...m, at: false })).toBe(true);
  expect(effective(config, "333", true)).toMatchObject({ model: "codex/other", delivery: "draft" });
});
it("deduplicates replays, batches by sender and topic, and recovers ambiguous deliveries", () => {
  const path = join(dir(), "db");
  const b = new Inbox(path);
  b.save(config, 0);
  b.ingest(
    [
      m,
      m,
      { ...m, msg: "23" },
      { ...m, msg: "24", sender: "555" },
      { ...m, msg: "25", root: "100" },
    ],
    5,
    1000,
  );
  expect(b.list("active")).toHaveLength(3);
  expect(b.detail(1).messages).toHaveLength(2);
  expect(b.next(8999)).toBeNull();
  expect(b.next(9000)?.id).toBe(1);
  b.tx(() => b.update(b.detail(1), "sending"));
  b.db.close();
  const restart = new Inbox(path);
  restart.recover();
  expect(restart.get("cursor")).toBe("5");
  expect(restart.detail(1).status).toBe("uncertain");
  expect(() => restart.save(config, 0)).toThrow("更新");
  restart.db.close();
});
it("processes new messages without an open screen, dispatches one automatic reply and guards concurrent manual sends", async () => {
  const base = dir();
  let cursor = 1;
  let sent = 0;
  let watermark = 1;
  const lark = new Lark("default");
  Object.assign(lark, {
    check: async () => "111",
    identity: async () => "111",
    supervise: () => {},
    source: () => ({ stamp: "db", max: watermark, db: { close() {} } }),
    read: (after: number) => ({ cursor, messages: after < cursor ? [m] : [] }),
    sender: async () => "human",
    send: async () => {
      sent++;
      return "1234";
    },
  });
  let input = "";
  let seq = 0;
  const sdk = {
    providers: {
      waitForReady: async () => ({
        entries: [{ enabled: true, status: "ready", provider: "claude", models: [{ id: "test" }] }],
      }),
    },
    agents: {
      create: vi.fn(async (options) => ({
        id: options.agentId,
        timeline: {
          refetch: async () => ({
            epoch: "x",
            endCursor: { seq },
            entries: seq
              ? [
                  { seqEnd: 1, item: { type: "user_message", text: input } },
                  { seqEnd: 2, item: { type: "assistant_message", text: "收到" } },
                ]
              : [],
          }),
        },
        run: async (text: string) => {
          input = text;
          seq = 2;
          return { status: "idle", lastMessage: "收到" };
        },
      })),
    },
  };
  const service = new Assistant(sdk as never, base, "default", lark);
  try {
    service.inbox.save(config, 0);
    await service.control("start");
    await service.tick();
    expect(service.inbox.list("active")).toEqual([]);
    cursor = 2;
    watermark = 2;
    await service.tick();
    service.inbox.db.exec("UPDATE replies SET due=0");
    await service.tick();
    await vi.waitFor(() => expect(service.inbox.detail(1).status).toBe("sent"));
    expect(sdk.agents.create.mock.calls[0][0].config.options.textOnly).toBe(true);
    expect(sent).toBe(1);
    const first = service.inbox.detail(1);
    service.inbox.ingest([{ ...m, msg: "99", dm: true }], 3, Date.now());
    service.inbox.tx(() =>
      service.inbox.update(service.inbox.detail(2), "draft", { body: "人工回复" }),
    );
    const op = {
      id: 2,
      version: service.inbox.detail(2).version,
      action: "send",
      body: "人工回复",
      quote: true,
      mention: false,
      receipt: "",
      note: "",
    };
    const results = await Promise.allSettled([service.action(op), service.action(op)]);
    expect(results.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    expect(sent).toBe(2);
    expect(first.receipt).toBe("1234");
  } finally {
    await service.close();
  }
});

it.each([
  ["traecli", "DeepSeek-V4-Pro/max/high", "plan"],
  ["codex", "other", "auto"],
])(
  "routes %s drafts to the selected workspace and fails closed on archive",
  async (provider, modelId, modeId) => {
    const model = provider + "/" + modelId;
    const lark = new Lark("default");
    Object.assign(lark, {
      identity: async () => "111",
      supervise: () => {},
      read: async () => ({ cursor: 0, messages: [] }),
    });
    const create = vi.fn(async (opts: { agentId: string }) => {
      let text = "";
      return {
        id: opts.agentId,
        run: async (input: string) => {
          text = input;
          return { status: "idle", lastMessage: "草稿" };
        },
        timeline: {
          refetch: async () => ({
            epoch: "one",
            endCursor: { seq: text ? 2 : 0 },
            entries: text
              ? [
                  { seqEnd: 1, item: { type: "user_message", text } },
                  { seqEnd: 2, item: { type: "assistant_message", text: "草稿" } },
                ]
              : [],
          }),
        },
      };
    });
    let archived = false;
    const handles = (id: string) => ({
      id,
      directory: "/fixtures/" + id,
      agents: { create },
      refresh: async () => (archived ? null : { workspaceDirectory: "/fixtures/" + id }),
    });
    const ref = vi.fn(handles);
    let refreshed = true;
    const sdk = {
      workspaces: {
        ref,
        list: async () => ({
          entries: ["first", "second", "gone"].map((id) => ({
            id,
            workspaceDirectory: "/fixtures/" + id,
          })),
          pageInfo: {},
        }),
      },
      agents: { create: vi.fn() },
      providers: {
        waitForReady: vi.fn(async ({ cwd }: { cwd: string }) => ({
          entries:
            cwd === "/fixtures/first" && !refreshed
              ? [{ provider, status: "unavailable" }]
              : [{ provider, status: "ready", models: [{ id: modelId }] }],
        })),
        refresh: vi.fn(async () => {
          refreshed = true;
        }),
      },
    };
    const service = new Assistant(sdk as never, dir(), "default", lark);
    try {
      service.inbox.set("uid", "111");
      service.inbox.set("stamp", "test");
      service.inbox.set("enabled", 1);
      for (const [index, workspaceId] of ["first", "second", "gone"].entries()) {
        const revision = service.inbox.revision;
        await service.save(
          {
            global: { ...initial.global, model, workspaceId },
            groups: {},
          },
          revision,
        );
        service.inbox.ingest(
          [{ ...m, id: index + 1, msg: String(index + 1) }],
          index + 1,
          Date.now() - 9000,
        );
        if (index === 0) refreshed = false;
        archived = index === 2;
        await service.tick();
        await vi.waitFor(() =>
          expect(service.inbox.detail(index + 1).status).toBe(archived ? "failed" : "draft"),
        );
        expect(ref).toHaveBeenLastCalledWith(workspaceId);
      }
      expect(sdk.providers.refresh).toHaveBeenCalledTimes(1);
      expect(sdk.providers.refresh).toHaveBeenCalledWith({
        cwd: "/fixtures/first",
        providers: [provider],
      });
      expect(create).toHaveBeenCalledTimes(2);
      expect(create.mock.calls[0][0]).toMatchObject({
        labels: { "paseo.feishu.reply": "true" },
        config: { provider: model, modeId },
      });
      await expect(
        service.save(
          {
            global: {
              ...initial.global,
              model,
              delivery: "auto",
            },
            groups: {},
          },
          service.inbox.revision,
        ),
      ).rejects.toThrow("自动发送");

      expect(create.mock.calls[0][0].agentId).not.toBe(create.mock.calls[1][0].agentId);
      expect(sdk.providers.waitForReady).toHaveBeenCalledWith({
        cwd: "/fixtures/second",
        timeoutMs: 12000,
      });
      expect(sdk.agents.create).not.toHaveBeenCalled();
      expect(service.inbox.detail(3).error).toContain("工作区已不可用");
    } finally {
      await service.close();
    }
  },
);

it("invalidates old approvals on a new question while preserving manually edited text", () => {
  const b = new Inbox(join(dir(), "db"));
  try {
    b.save(config, 0);
    const now = Date.now();
    b.ingest([m], 2, now);
    const approved = b.tx(() => b.update(b.detail(1), "draft", { body: "已编辑草稿" }));
    b.ingest([{ ...m, id: 3, msg: "23", name: "群已改名" }], 3, now + 9000);
    expect(b.detail(1)).toMatchObject({ body: "已编辑草稿", newerMessage: true, automatic: false });
    expect(() => b.tx(() => b.update(approved, "sending"))).toThrow("已更新");
    expect(b.detail(2)).toMatchObject({ name: "群已改名", model: rule.model });
  } finally {
    b.db.close();
  }
});

it("keeps paused backlog for review and rejects mismatched delivery receipts", async () => {
  const base = dir(),
    lark = new Lark("default");
  let max = 1;
  Object.assign(lark, {
    identity: async () => "111",
    check: async () => "111",
    supervise() {},
    source: () => ({ stamp: "s", max, db: { close() {} } }),
    read: (after: number) => ({ cursor: max, messages: after < max ? [m] : [] }),
    sender: async () => "human",
    verify: () => false,
  });
  const s = new Assistant({} as never, base, "default", lark);
  try {
    s.inbox.save(config, 0);
    await s.control("start");
    await s.control("pause");
    max = 2;
    await s.control("start");
    await s.tick();
    const r = s.inbox.detail(1);
    expect(r.automatic).toBe(false);
    const d = s.inbox.tx(() => s.inbox.update(r, "uncertain"));
    await expect(
      s.action({
        id: d.id,
        version: d.version,
        action: "reconcile",
        receipt: "1",
        body: "",
        note: "",
        quote: false,
        mention: false,
      }),
    ).rejects.toThrow("回执");
    expect(s.inbox.detail(1).status).toBe("uncertain");
  } finally {
    await s.close();
  }
});

it("reads upstream SQLite rows without consuming unread state and skips own, system and marked messages", async () => {
  const home = dir();
  vi.stubEnv("LARKX_HOME", home);
  try {
    const transport = new Lark("default");
    const source = openDb(transport.path);
    source.exec(`CREATE TABLE messages(id INTEGER PRIMARY KEY,msg_id TEXT,chat_id TEXT,chat_name TEXT,chat_type INTEGER,root_id TEXT,anchor TEXT,scope TEXT,sender_id TEXT,sender_name TEXT,direction TEXT,msg_type INTEGER,msg_type_name TEXT,content TEXT,content_data TEXT,create_time INTEGER);
    CREATE TABLE agent_sent(msg_id TEXT,chat_id TEXT); CREATE TABLE chats(chat_id TEXT,name TEXT,chat_type INTEGER,updated_at INTEGER);
    INSERT INTO chats VALUES('333','产品群',3,0); INSERT INTO agent_sent VALUES('25','333');`);
    const insert = source.prepare(
      "INSERT INTO messages VALUES(?,?,'333','',3,'','99','topic',?,'小陈',?,?, '文本','@小汤 请确认',?,123)",
    );
    const rich = JSON.stringify({
      richText: {
        atIds: ["3"],
        elements: { dictionary: { "3": { tag: 5, property: "<33 bytes>" } } },
      },
    });
    insert.run(1, "21", "444", "in", 4, rich);
    insert.run(2, "22", "111", "out", 4, rich);
    insert.run(3, "23", "444", "in", 6, rich);
    insert.run(4, "24", "111", "in", 4, rich);
    insert.run(5, "25", "444", "in", 4, rich);
    insert.run(6, "26", "444", "in", 4, rich);
    insert.run(7, "27", "444", "in", 4, "{}");
    insert.run(8, "28", "444", "in", 4, JSON.stringify({ at_me: true }));
    const resolve = vi.spyOn(transport, "resolveMentions").mockResolvedValue(new Set(["21"]));
    source.close();
    const snapshot = transport.source()!;
    snapshot.db.close();
    const read = (after: number) => transport.read(after, snapshot.stamp, "111", () => true);
    const batch = await read(0);
    expect(batch.cursor).toBe(8);
    expect(resolve).toHaveBeenCalledWith("111", ["21", "26"]);
    expect(batch.messages.map((entry) => entry.at)).toEqual([true, false, false, true]);
    expect(batch.messages[0]).toMatchObject({
      root: "99",
      name: "产品群",
      at: true,
      supported: true,
    });
    expect(await read(0)).toEqual(batch);
    await expect(read(9)).rejects.toThrow("已替换");
  } finally {
    vi.unstubAllEnvs();
  }
});

it.each(["permission_required", "stale-rule", "new-user", "provider-error", "write-failure"])(
  "handles %s between receipt and dispatch",
  async (scenario) => {
    const lark = new Lark("default");
    let delivered = 0;
    const start = Date.now(),
      stamp = "fixture";
    Object.assign(lark, {
      identity: async () => "111",
      check: async () => "111",
      supervise() {},
      source: () => ({ db: { close() {} }, max: 2, stamp }),
      read: (cursor: number) => ({ cursor, messages: [] }),
      send: async () => {
        delivered++;
        return "70001";
      },
    });
    let s: Assistant;
    let input = "";
    const sdk = {
      providers: {
        waitForReady: async () => ({
          entries: [{ provider: "claude", status: "ready", models: [{ id: "test" }] }],
        }),
      },
      agents: {
        create: async () => ({
          id: "agent-test",
          timeline: {
            refetch: async () => ({
              epoch: "x",
              endCursor: { seq: input ? 3 : 0 },
              entries: input
                ? [
                    { seqEnd: 1, item: { type: "user_message", text: input } },
                    ...(scenario === "new-user"
                      ? [{ seqEnd: 2, item: { type: "user_message", text: "另一个用户输入" } }]
                      : []),
                    ...(scenario === "provider-error"
                      ? [{ seqEnd: 2, item: { type: "error", message: "authentication_failed" } }]
                      : []),
                    { seqEnd: 3, item: { type: "assistant_message", text: "收到" } },
                  ]
                : [],
            }),
          },
          run: async (text: string) => {
            input = text;
            if (scenario === "stale-rule") s.inbox.save(config, s.inbox.revision);
            return {
              status: scenario === "permission_required" ? scenario : "idle",
              lastMessage: "收到",
            };
          },
        }),
      },
    };
    s = new Assistant(sdk as never, dir(), "default", lark);
    try {
      s.inbox.save(config, 0);
      await s.control("start");
      s.inbox.ingest([{ ...m, id: 3 }], 2, start);
      if (scenario === "write-failure")
        s.inbox.db.exec(
          "CREATE TRIGGER break_receipt BEFORE UPDATE OF status ON replies WHEN NEW.status='sent' BEGIN SELECT RAISE(ABORT,'simulated receipt failure'); END;",
        );
      s.inbox.db.exec("UPDATE replies SET due=0");
      await s.tick();
      let expected = "failed";
      if (scenario === "stale-rule") expected = "draft";
      if (scenario === "write-failure") expected = "uncertain";
      await vi.waitFor(() => expect(s.inbox.detail(1).status).toBe(expected));
      await s.tick();
      expect(delivered).toBe(scenario === "write-failure" ? 1 : 0);
    } finally {
      await s.close();
    }
  },
);

it("effective group rule inherits global trigger when group trigger is null", () => {
  const globalKeyword = {
    global: { ...initial.global, trigger: "keyword" as const, keywords: ["告警"] },
    groups: { "333": { ...rule, trigger: null, keywords: null } },
  };
  expect(effective(globalKeyword, "333", false).trigger).toBe("keyword");
  expect(effective(globalKeyword, "999", false).trigger).toBe("keyword");
  expect(acceptsMessage(effective(globalKeyword, "999", false), { ...m, at: false, text: "收到告警" })).toBe(true);
  expect(acceptsMessage(effective(globalKeyword, "999", false), { ...m, at: false, text: "普通消息" })).toBe(false);
});

it("replaceRuntimeLink replaces an existing runtime directory atomically", () => {
  const root = dir();
  const oldRuntime = join(root, "runtime");
  mkdirSync(oldRuntime);
  writeFileSync(join(oldRuntime, "stale"), "1");
  const nextRuntime = join(root, "runtime-new");
  mkdirSync(nextRuntime);
  replaceRuntimeLink(root, nextRuntime);
  expect(lstatSync(oldRuntime).isSymbolicLink()).toBe(true);
  expect(readlinkSync(oldRuntime)).toBe(nextRuntime);
  expect(existsSync(nextRuntime + ".prev")).toBe(false);
});
