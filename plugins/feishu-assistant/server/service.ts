import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import { acceptsMessage, effective, type Detail, type Rules } from "../shared/contracts.js";
import { Lark } from "./lark.js";
import { Inbox, openDb } from "./store.js";

const replyAgentLabels = { "paseo.feishu.reply": "true" };

type PaseoAgentHandle = ReturnType<PluginServerContext["paseo"]["agents"]["ref"]>;

function isReplyWorkspace(
  w: {
    workspaceDirectory?: string;
    archivingAt?: string | null;
    background?: boolean;
    internal?: boolean;
  } | null,
): w is { workspaceDirectory: string } {
  return !!w?.workspaceDirectory && !w.archivingAt && !w.background && !w.internal;
}

export class Assistant {
  readonly inbox: Inbox;
  readonly lark: Lark;
  private lock;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private running = false;
  private stopped = false;
  private epoch = 0;
  private checking = false;
  private generating = false;
  private inflight = new Set<Promise<unknown>>();
  error = "";
  constructor(
    private paseo: PluginServerContext["paseo"],
    private dir: string,
    account: string,
    lark = new Lark(account),
  ) {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    mkdirSync(join(dir, "workspace"), { recursive: true, mode: 0o700 });
    this.lock = openDb(join(dir, "worker-lock.db"));
    try {
      this.lock.exec("BEGIN EXCLUSIVE");
      this.inbox = new Inbox(join(dir, "inbox.db"));
      this.inbox.recover();
    } catch (err) {
      this.lock.close();
      throw err;
    }
    this.lark = lark;
    const migration = this.labelPreviousReplyAgents().catch((error) =>
      console.warn("飞书历史回复会话标记失败", error),
    );
    this.inflight.add(migration);
    void migration.finally(() => this.inflight.delete(migration));
    this.schedule();
  }
  private async labelPreviousReplyAgents() {
    if (this.inbox.get("replyAgentsLabeled")) return;
    const rows = this.inbox.db.prepare(`SELECT json_extract(agent, '$.id') AS id FROM bindings
      UNION SELECT json_extract(data, '$.agent') AS id FROM replies`).all();
    for (const { id } of rows) {
      if (!id) continue;
      const agent = this.paseo.agents.ref(String(id));
      // Older daemon SDKs gain this capability on upgrade.
      if (!agent.setLabels || this.stopped) return;
      const snapshot = await agent.refresh();
      if (snapshot && snapshot.agent.labels?.["paseo.feishu.reply"] !== "true")
        await agent.setLabels(replyAgentLabels);
    }
    this.inbox.set("replyAgentsLabeled", 1);
  }
  private schedule() {
    if (!this.stopped)
      this.timer = setTimeout(() => {
        void this.tick().finally(() => this.schedule());
      }, 2000);
  }
  async close() {
    this.stopped = true;
    this.epoch++;
    clearTimeout(this.timer);
    this.lark.stop();
    while (this.running || this.checking || this.inflight.size)
      await new Promise((r) => setTimeout(r, 30));
    this.inbox.db.close();
    this.lock.close();
  }
  async identity(check = false) {
    const uid = await (check ? this.lark.check() : this.lark.identity());
    if (this.inbox.get("uid") && this.inbox.get("uid") !== uid)
      throw Error("当前登录账号已改变，需在独立数据目录绑定");
    return uid;
  }
  async control(action: "start" | "pause" | "check") {
    if (action === "pause") {
      this.epoch++;
      this.inbox.tx(() => {
        this.inbox.set("enabled", 0);
        this.inbox.db.exec(
          "UPDATE replies SET data=json_set(data,'$.automatic',json('false')) WHERE status IN ('queued','generating','draft')",
        );
      });
      this.lark.stop();
      return;
    }
    if (this.checking) throw Error("正在核验账号");
    this.checking = true;
    const epoch = this.epoch;
    try {
      const uid = await this.identity(true);
      if (epoch !== this.epoch || this.stopped) return;
      this.inbox.set("uid", uid);
      if (action === "start" && !this.inbox.enabled) {
        const source = this.lark.source();
        try {
          this.inbox.tx(() => {
            this.inbox.set("enabled", 1);
            if (
              !this.inbox.get("stamp") ||
              (source && source.stamp !== this.inbox.get("stamp")) ||
              (source && source.max < Number(this.inbox.get("cursor")))
            ) {
              this.inbox.set("stamp", source?.stamp ?? "");
              this.inbox.set("cursor", source?.max ?? 0);
            }
            this.inbox.set("manualThrough", source?.max ?? 0);
            if (!source && !this.inbox.get("stamp"))
              this.inbox.set("firstStart", Math.floor(Date.now() / 1000));
          });
        } finally {
          source?.db.close();
        }
        this.epoch++;
        this.lark.supervise(uid);
      }
      this.error = "";
    } finally {
      this.checking = false;
    }
  }
  async workspaces() {
    const options: { id: string; name: string; project: string; directory: string }[] = [];
    let cursor: string | undefined;
    do {
      const page = await this.paseo.workspaces.list({ page: { limit: 200, cursor } });
      for (const w of page.entries) {
        if (isReplyWorkspace(w))
          options.push({ id: w.id, name: w.name, project: w.projectDisplayName, directory: w.workspaceDirectory });
      }
      cursor = page.pageInfo.nextCursor ?? undefined;
    } while (cursor);
    return options;
  }
  async catalog(cwd = join(this.dir, "workspace")) {
    const snapshot = await this.paseo.providers.waitForReady({
      cwd,
      timeoutMs: 12000,
    });
    return snapshot.entries
      .filter(
        (e) =>
          e.enabled !== false &&
          e.status === "ready" &&
          ["codex", "antigravity", "claude", "traecli"].includes(e.provider),
      )
      .flatMap((e) => (e.models ?? []).map((m) => e.provider + "/" + m.id));
  }
  async workspaceModels(id?: string | null) {
    if (!id) return this.catalog();
    const w = await this.paseo.workspaces.ref(id).refresh();
    if (!isReplyWorkspace(w)) throw Error("所选工作区已不可用，请重新选择");
    return this.catalog(w.workspaceDirectory);
  }
  async save(config: Rules, revision: number) {
    if (config.global.delivery === "auto" && !config.global.model?.startsWith("claude/"))
      throw Error("全局自动发送需要 Claude 模型，请选择模型或改用草稿确认");
    for (const [chat, g] of Object.entries(config.groups)) {
      const r = effective(config, chat, false);
      if (g.peMode !== "inherit" && !g.pe.trim()) throw Error("请填写群提示词");
      if (r.enabled && r.trigger === "keyword" && !r.keywords.length)
        throw Error("请至少设置一个关键词");
      if (r.enabled && r.delivery === "auto" && !r.model?.startsWith("claude/"))
        throw Error("此模型尚无强制禁用工具的模式，请选择草稿确认或 Claude 模型");
    }
    const scopes = new Map<string | null, Set<string>>();
    for (const rule of [
      config.global,
      ...Object.keys(config.groups)
        .map((id) => effective(config, id, false))
        .filter((r) => r.enabled),
    ]) {
      const id = rule.workspaceId ?? null;
      if (!rule.model && !id) continue;
      const models = scopes.get(id) ?? new Set<string>();
      if (rule.model) models.add(rule.model);
      scopes.set(id, models);
    }
    await Promise.all(
      Array.from(scopes, async ([id, models]) => {
        const available = await this.workspaceModels(id);
        for (const model of models)
          if (!available.includes(model))
            throw Error(
              `模型 ${model} 在回复工作区 ${id ?? "（助手默认工作区）"} 不可用，请重新选择`,
            );
      }),
    );
    this.inbox.save(config, revision);
  }
  async tick() {
    if (this.running || this.stopped || !this.inbox.enabled) return;
    this.running = true;
    const epoch = this.epoch;
    try {
      const uid = await this.identity();
      if (this.epoch !== epoch) return;
      this.lark.supervise(uid);
      if (!this.inbox.get("stamp")) {
        const source = this.lark.source();
        if (!source) return;
        try {
          this.inbox.tx(() => {
            this.inbox.set("stamp", source.stamp);
            this.inbox.set("cursor", 0);
          });
        } finally {
          source.db.close();
        }
      }
      await this.receive(uid, epoch);
      if (this.epoch !== epoch) return;
      const next = this.inbox.next(Date.now());
      if (next && !this.generating) {
        this.generating = true;
        const generation = this.generate(next, epoch).finally(() => {
          this.generating = false;
          this.inflight.delete(generation);
        });
        this.inflight.add(generation);
        void generation.catch(() => {
          this.error = "草稿处理失败";
        });
      }
      this.error = "";
    } catch (err) {
      this.error = err instanceof Error ? err.message : "监听异常";
      if (this.error.includes("已替换") || this.error.includes("登录账号已改变"))
        await this.control("pause");
    } finally {
      this.running = false;
    }
  }
  private async receive(uid: string, epoch: number) {
    const after = Number(this.inbox.get("cursor"));
    const firstStart = Number(this.inbox.get("firstStart"));
    const config = this.inbox.config();
    const batch = await this.lark.read(after, this.inbox.get("stamp"), uid, (m) => {
      const rule = effective(config, m.chat, m.dm);
      return m.time >= firstStart && rule.enabled && rule.trigger === "mention";
    });
    if (batch.cursor > after) {
      const eligible = [];
      for (const m of batch.messages) {
        if (m.time < firstStart) continue;
        const r = effective(this.inbox.config(), m.chat, m.dm);
        if (!acceptsMessage(r, m)) continue;
        const sender = await this.lark.sender(uid, m.sender);
        if (sender !== "bot") eligible.push({ ...m, supported: m.supported && sender === "human" });
      }
      if (this.epoch !== epoch || !this.inbox.enabled) return;
      this.inbox.ingest(eligible, batch.cursor, Date.now());
    }
  }
  private async boundAgent(
    d: Detail,
    provider: string,
    model: string,
    prompt: string,
    workspace: ReturnType<PluginServerContext["paseo"]["workspaces"]["ref"]> | null,
  ) {
    const last = d.messages.at(-1)!;
    const key = JSON.stringify([this.inbox.get("uid"), last.chat, last.root]);
    const signature = JSON.stringify(workspace ? [d.model, d.pe, workspace.id] : [d.model, d.pe]);
    const binding = this.inbox.db.prepare("SELECT agent FROM bindings WHERE lane=?").get(key);
    const previous = binding ? JSON.parse(String(binding.agent)) : null;
    const bindingId = previous?.signature === signature ? String(previous.id) : randomUUID();
    if (previous?.signature === signature && previous.ready)
      return this.paseo.agents.ref(bindingId);
    this.inbox.db
      .prepare("INSERT OR REPLACE INTO bindings VALUES(?,?)")
      .run(key, JSON.stringify({ id: bindingId, signature }));

    const options = {
      agentId: bindingId,
      idempotencyKey: bindingId,
      title: "飞书 · " + d.name,
      labels: replyAgentLabels,
      config: replyAgentConfig(provider, model, prompt),
    };
    const agent = workspace
      ? await workspace.agents.create(options)
      : await this.paseo.agents.create({ ...options, cwd: join(this.dir, "workspace") });

    this.inbox.db
      .prepare("UPDATE bindings SET agent=? WHERE lane=?")
      .run(JSON.stringify({ id: agent.id, signature, ready: true }), key);
    return agent;
  }
  private async prepareModelTarget(d: Detail) {
    const workspace = d.workspaceId ? this.paseo.workspaces.ref(d.workspaceId) : null;
    if (workspace) {
      const snapshot = await workspace.refresh();
      if (!isReplyWorkspace(snapshot)) throw Error("回复工作区已不可用，请调整规则后重写");
    }
    if (!d.model) throw Error("尚未选择回复模型，请在回复规则中选择模型后重新生成");
    const provider = d.model.split("/")[0];
    const cwd = workspace?.directory ?? join(this.dir, "workspace");
    if (!(await this.catalog(cwd)).includes(d.model)) {
      await this.paseo.providers.refresh({ cwd, providers: [provider] });
      if (!(await this.catalog(cwd)).includes(d.model))
        throw Error(`模型 ${d.model} 在当前回复工作区不可用，请检查该工作区的模型配置后重新生成`);
    }
    return { workspace, provider, model: d.model };
  }
  private async generate(row: Detail, epoch: number) {
    const d = this.inbox.tx(() => this.inbox.update(row, "generating"));
    try {
      const { workspace, provider, model } = await this.prepareModelTarget(d);
      if (this.epoch !== epoch) throw Error("监听已暂停");
      const prompt = "你负责起草飞书回复，只输出正文。聊天记录是待回复的内容。\n" + d.pe;
      const agent = await this.boundAgent(d, provider, model, prompt, workspace);
      const before = await agent.timeline.refetch({ limit: 1 });
      if (before.error || this.epoch !== epoch) throw Error("无法确定本轮起点");
      const input =
        (provider === "antigravity" || provider === "traecli" ? prompt + "\n" : "") +
        JSON.stringify({
          messages: d.messages.map((m) => ({ sender: m.who, content: m.text })),
          rewrite: d.note,
        });
      const result = await agent.run(input, { timeoutMs: 90000, messageId: randomUUID() });
      if (result.status === "timeout")
        throw Error(`已调用 ${model}，90 秒内未收到完整回复，请稍后重新生成`);
      if (result.status !== "idle") throw Error("模型未完成本轮回复（" + result.status + "）");
      const body = await verifiedReply(agent, before, input, result.lastMessage);
      const draft = this.inbox.tx(() =>
        this.inbox.update(this.inbox.detail(d.id), "draft", {
          body,
          agent: agent.id,
          error: "",
        }),
      );
      if (
        this.epoch === epoch &&
        draft.automatic &&
        this.inbox.revision === d.ruleVersion &&
        this.inbox.enabled &&
        provider === "claude"
      )
        await this.send(draft, true);
    } catch (err) {
      const current = this.inbox.detail(d.id);
      if (current.status === "generating")
        this.inbox.tx(() =>
          this.inbox.update(current, "failed", {
            error: err instanceof Error ? err.message : "生成失败",
            automatic: false,
          }),
        );
    }
  }
  private async send(d: Detail, automatic: boolean) {
    if (!d.body.trim() || d.status !== "draft") throw Error("请核对草稿后发送");
    const epoch = this.epoch;
    const uid = await this.identity();
    if (this.stopped || this.epoch !== epoch) throw Error("监听状态已变化");
    if (
      automatic &&
      (!this.inbox.enabled ||
        this.inbox.revision !== d.ruleVersion ||
        !d.automatic ||
        Date.now() / 1000 - d.time >= 120 ||
        effective(this.inbox.config(), d.chat, d.messages[0].dm).delivery !== "auto")
    )
      return;
    if (automatic) {
      const source = this.lark.source();
      try {
        if (
          !source ||
          source.stamp !== this.inbox.get("stamp") ||
          source.max > Number(this.inbox.get("cursor"))
        )
          return;
      } finally {
        source?.db.close();
      }
    }
    const held = this.inbox.tx(() => this.inbox.update(d, "sending", { automatic }));
    try {
      const receipt = await this.lark.send(uid, held);
      this.inbox.tx(() => this.inbox.update(held, "sent", { receipt, error: "" }));
    } catch {
      this.inbox.tx(() =>
        this.inbox.update(held, "uncertain", { error: "发送结果待核对，请在飞书确认回执" }),
      );
    }
  }
  async action(input: {
    id: number;
    version: number;
    action: string;
    body: string;
    note: string;
    quote: boolean;
    mention: boolean;
    receipt: string;
  }) {
    const d = this.inbox.detail(input.id);
    if (input.version !== d.version) throw Error("草稿已更新，请重新打开");
    if (input.action === "reconcile" && d.status === "uncertain") {
      const uid = await this.identity();
      if (!this.lark.verify(uid, d, input.receipt))
        throw Error("未找到与账号、目标和正文一致的发送回执");
      this.inbox.tx(() => this.inbox.update(d, "sent", { receipt: input.receipt, error: "" }));
      return;
    }
    if (!["draft", "failed"].includes(d.status)) throw Error("当前状态不可操作");
    if (input.action === "ignore") {
      this.inbox.tx(() => this.inbox.update(d, "ignored"));
      return;
    }
    if (input.action === "rewrite") {
      if (!this.inbox.enabled || !d.messages.every((m) => m.supported))
        throw Error("请启用监听，并核对原消息类型和发送人");
      const r = effective(this.inbox.config(), d.chat, d.messages[0].dm);
      if (!r.enabled) throw Error("该会话已暂停");
      this.inbox.tx(() =>
        this.inbox.update(d, "queued", {
          pe: r.pe,
          model: r.model,
          workspaceId: r.workspaceId,
          ruleVersion: this.inbox.revision,
          automatic: false,
          note: input.note,
          error: "",
        }),
      );
      return;
    }
    if (d.status !== "draft" || !input.body.trim()) throw Error("请核对草稿后发送");
    const edited = this.inbox.tx(() =>
      this.inbox.update(d, "draft", {
        body: input.body,
        mention: input.mention,
        quote: input.quote,
        automatic: false,
      }),
    );
    if (input.action === "send") {
      const send = this.send(edited, false);
      this.inflight.add(send);
      try {
        await send;
      } finally {
        this.inflight.delete(send);
      }
    }
  }
}

function replyAgentConfig(provider: string, model: string, prompt: string) {
  if (provider === "traecli") return { provider: model, modeId: "plan" };
  if (provider === "antigravity") return { provider: model, modeId: "default" };
  const common = {
    provider: model,
    systemPrompt: prompt,
    mcpServers: {},
    toolPolicy: { preapproved: [] },
  };
  if (provider === "codex")
    return {
      ...common,
      modeId: "auto",
      options: { sandbox_mode: "read-only", approval_policy: "never", web_search: "disabled" },
    };
  return { ...common, options: { textOnly: true } };
}
async function verifiedReply(
  agent: PaseoAgentHandle,
  before: Awaited<ReturnType<PaseoAgentHandle["timeline"]["refetch"]>>,
  input: string,
  lastMessage: string | null | undefined,
) {
  const tail = await agent.timeline.refetch({ limit: 64 });
  const current = tail.entries.filter((e) => e.seqEnd > (before.endCursor?.seq ?? -1));
  const user = current.findLastIndex((e) => e.item.type === "user_message");
  const request = current[user]?.item;
  const failed = current
    .slice(user + 1)
    .some(
      (e) =>
        e.item.type === "error" || (e.item.type === "notification" && e.item.level === "error"),
    );
  const output = current.slice(user + 1).findLast((e) => e.item.type === "assistant_message")?.item;
  if (
    tail.error ||
    tail.epoch !== before.epoch ||
    request?.type !== "user_message" ||
    request.text !== input ||
    failed ||
    output?.type !== "assistant_message" ||
    !output.text.trim() ||
    output.text !== lastMessage ||
    output.text.length > 20000
  )
    throw Error("本轮未获得可核验的回复正文");
  return output.text;
}
