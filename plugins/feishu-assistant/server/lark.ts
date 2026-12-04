import { spawn, execFile } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { openDb } from "./store.js";
import { message, type Detail, type Message } from "../shared/contracts.js";

import { python } from "./environment.js";
const ident = z.string().regex(/^\d{1,32}$/);
const identityScript =
  "import sys; from larkx.auth import LarkAuth; a=LarkAuth(sys.argv[1]); assert a.cookies and a.user_id; print(a.user_id)";
const checkedAccount =
  "import sys; from larkx.auth import LarkAuth; a=LarkAuth(sys.argv[1]);\nif not a.cookies or str(a.user_id)!=sys.argv[2]: raise RuntimeError('account changed')\n";
// Only fixed Python programs run. CLI text travels separately on stdin.
function command(script: string, args: string[], input = "", timeout = 30000): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile(
      python(),
      ["-c", script, ...args],
      { timeout, maxBuffer: 128000 },
      (err, out) => {
        if (err) return reject(Error("LarkAgentX 调用失败，请核对安装、登录和连接"));
        resolve(out.trim());
      },
    );
    child.stdin?.on("error", () => {});
    child.stdin?.end(input);
  });
}
const listenerProgram =
  checkedAccount +
  `import asyncio, os
from larkx import accounts
from larkx.listener import AccountLock, Listener
async def main():
 lock=AccountLock(sys.argv[1])
 if not lock.acquire():
  print("shared",flush=True)
  return
 lock.release()
 cfg=accounts.get_settings(sys.argv[1])
 cfg.update(mark_read=False,ack_reaction=False)
 listener=Listener(sys.argv[1],agent=False,cfg=cfg)
 task=asyncio.create_task(listener.run(a))
 while not task.done():
  if os.getppid() != int(sys.argv[3]):
   task.cancel()
   break
  print(listener.state,flush=True)
  await asyncio.wait([task],timeout=3)
 await task
asyncio.run(main())`;
const classify =
  checkedAccount +
  `from larkx.client import LarkClient
c=LarkClient(a)
try:
 v=(c.api('chatters.PullChattersByIdsRequest',{'chatterIds':[sys.argv[3]]}) or {}).get('chatters',{}).get(sys.argv[3],{}).get('type')
 print('human' if v in (1,'USER') else 'bot' if v in (2,3,'BOT','AI') else 'unknown')
finally:
 c.close()`;
// The SQLite mirror replaces protobuf properties with byte-count placeholders.
const resolveMentionsProgram =
  checkedAccount +
  `import json
from larkx.client import LarkClient
from larkx.proto.proto_pb2 import AtProperty
client=LarkClient(a)
try:
 matched=[]
 for msg in client.messages_by_ids(json.load(sys.stdin)):
  data=msg.get("content_data") or {}
  rich=data.get("richText") or data.get("richtext") or {}
  elements=(rich.get("elements") or {}).get("dictionary") or {}
  if any(e.get("tag")==5 and AtProperty.FromString(e["property"]).userId==sys.argv[2] for e in elements.values() if e.get("property")):
   matched.append(str(msg["msg_id"]))
 print(json.dumps(matched))
finally:
 client.close()`;
export class Lark {
  private child: ReturnType<typeof spawn> | null = null;
  private retryAt = 0;
  private users = new Map<string, string>();
  listener = "未启动";
  readonly path: string;
  constructor(readonly account: string) {
    if (!/^[A-Za-z0-9_-]{1,32}$/.test(account)) throw Error("账号标识无效");
    const home = process.env.LARKX_HOME || join(homedir(), ".larkx");
    this.path = join(home, ...(account === "default" ? [] : ["accounts", account]), "messages.db");
  }
  async identity() {
    return ident.parse(await command(identityScript, [this.account]));
  }
  async profileName(uid: string) {
    return command(
      checkedAccount +
        `user=a.fetch_web_user()
assert str(user["id"])==sys.argv[2]
print(next((v.strip()[:120] for k in ("name","display_name","cn_name","en_name","email","enterprise_email") if isinstance(v:=user.get(k),str) and v.strip()), ""))`,
      [this.account, uid],
    );
  }
  async check() {
    await command(
      "from larkx.cli import main; import sys; sys.argv=['lark','auth','check','--account',sys.argv[1]]; main()",
      [this.account],
    );
    return this.identity();
  }
  supervise(uid: string) {
    if (this.child || Date.now() < this.retryAt) return;
    this.retryAt = Date.now() + 15000;
    const p = spawn(
      python(),
      ["-u", "-c", listenerProgram, this.account, uid, String(process.pid)],
      {
        stdio: ["ignore", "pipe", "ignore"],
      },
    );
    this.child = p;
    this.listener = "连接中";
    let pending = "";
    p.stdout.on("data", (data) => {
      if (this.child !== p) return;
      pending = (pending + String(data)).slice(-2048);
      const parts = pending.split("\n");
      pending = parts.pop() ?? "";
      for (const state of parts) {
        if (state === "shared") this.listener = "复用已有监听";
        if (state === "running") this.listener = "监听运行中";
        if (state === "reconnecting") this.listener = "重新连接中";
      }
    });
    p.on("error", () => {
      if (this.child === p) this.listener = "启动失败";
    });
    p.on("close", (code) => {
      if (this.child === p) {
        this.child = null;
        if (code !== 0) this.listener = "连接失败，稍后重试";
      }
    });
  }
  stop() {
    const p = this.child;
    this.child = null;
    p?.kill();
    this.retryAt = 0;
    this.listener = "已暂停";
  }
  source() {
    if (!existsSync(this.path)) return null;
    const db = openDb(this.path, true);
    try {
      const s = statSync(this.path, { bigint: true });
      const max = Number(db.prepare("SELECT max(id) n FROM messages").get()?.n ?? 0);
      return { db, stamp: s.dev + ":" + s.ino, max };
    } catch (err) {
      db.close();
      throw err;
    }
  }
  chats() {
    const source = this.source();
    if (!source) return [];
    try {
      return source.db
        .prepare(
          "SELECT chat_id id,coalesce(nullif(name,''),chat_id) name FROM chats WHERE chat_type IN(2,3) ORDER BY updated_at DESC",
        )
        .all()
        .map((row) => ({ id: String(row.id), name: String(row.name) }));
    } finally {
      source.db.close();
    }
  }
  async resolveMentions(uid: string, ids: string[]) {
    const out = await command(resolveMentionsProgram, [this.account, uid], JSON.stringify(ids));
    return new Set(z.array(ident).parse(JSON.parse(out)));
  }
  async read(after: number, stamp: string, uid: string, needsMention: (m: Message) => boolean) {
    const source = this.source();
    if (!source) throw Error("等待个人消息库");
    const pending: Message[] = [];
    let messages: Message[];
    let cursor: number;
    try {
      if (source.stamp !== stamp || source.max < after)
        throw Error("个人消息库已替换，请暂停并重新绑定");
      const rows = source.db
        .prepare(
          `SELECT m.*,coalesce(nullif(m.chat_name,''),nullif(c.name,''),m.chat_id) AS resolved, EXISTS(SELECT 1 FROM agent_sent s WHERE s.msg_id=m.msg_id) AS echo FROM messages m LEFT JOIN chats c ON c.chat_id=m.chat_id WHERE m.id>? ORDER BY m.id LIMIT 64`,
        )
        .all(after);
      cursor = Number(rows.at(-1)?.id ?? after);
      messages = rows.flatMap((r) => {
        if (
          r.direction !== "in" ||
          r.sender_id === uid ||
          r.sender_id === "1" ||
          r.echo ||
          r.msg_type === 6 ||
          ![1, 2, 3].includes(Number(r.chat_type))
        )
          return [];
        const at = storedMention(r.content_data, String(r.content ?? ""));
        const root = String(r.root_id || (r.scope === "topic" ? r.anchor || r.msg_id : "") || "");
        const parsed = message.safeParse({
          id: r.id,
          msg: r.msg_id,
          chat: r.chat_id,
          name: r.resolved,
          dm: r.chat_type === 1,
          root,
          sender: r.sender_id,
          who: r.sender_name || r.sender_id,
          text: String(r.content || r.msg_type_name || "").slice(0, 20000),
          time: Number(r.create_time),
          supported: r.msg_type === 4 && !!r.content && (!root || ident.safeParse(root).success),
          at: at === true,
        });
        if (!parsed.success) return [];
        if (at === null) pending.push(parsed.data);
        return [parsed.data];
      });
    } finally {
      source.db.close();
    }
    const candidates = pending.filter((m) => !m.dm && needsMention(m));
    if (candidates.length) {
      const matches = await this.resolveMentions(
        uid,
        candidates.map((m) => m.msg),
      );
      for (const m of candidates) m.at = matches.has(m.msg);
    }
    return { cursor, messages };
  }
  async sender(uid: string, sender: string) {
    const key = uid + "/" + sender;
    const cached = this.users.get(key);
    if (cached) return cached;
    const value = await command(classify, [this.account, uid, sender]).catch(() => "unknown");
    if (value === "human" || value === "bot") {
      if (this.users.size > 4096) this.users.clear();
      this.users.set(key, value);
    }
    return value;
  }
  async send(uid: string, d: Detail) {
    const last = d.messages.at(-1)!;
    const args = ["send", "--account", this.account, last.chat, "-", "--agent-sent"];
    if (last.root) args.push("--root", ident.parse(last.root));
    else if (d.quote) args.push("--quote", last.msg);
    if (d.mention && !last.dm) args.push("--mention", last.sender + ":" + last.who);
    const out = await command(
      checkedAccount + "from larkx.cli import main; sys.argv=['lark',*sys.argv[3:]]; main()",
      [this.account, uid, ...args],
      d.body,
    );
    const receipt = /^已发送 msg_id=(\d+)$/m.exec(out)?.[1];
    if (!receipt) throw Error("未取得飞书回执");
    return receipt;
  }
  verify(uid: string, d: Detail, receipt: string) {
    const source = this.source();
    if (!source) return false;
    try {
      return !!source.db
        .prepare(
          "SELECT 1 ok FROM messages m JOIN agent_sent s ON s.msg_id=m.msg_id AND s.chat_id=m.chat_id WHERE m.msg_id=? AND m.chat_id=? AND m.sender_id=? AND m.direction='out' AND coalesce(nullif(m.root_id,''),nullif(m.anchor,''),'')=? AND m.content=?",
        )
        .get(receipt, d.chat, uid, d.messages.at(-1)!.root, d.body);
    } finally {
      source.db.close();
    }
  }
}

function storedMention(raw: unknown, text: string): boolean | null {
  try {
    const data = JSON.parse(String(raw));
    if (typeof data?.at_me === "boolean") return data.at_me;
    const rich = data?.richText ?? data?.richtext;
    if (rich?.atIds?.length) return null;
    return Object.values(rich?.elements?.dictionary ?? {}).some(
      (e) => (e as { tag?: number } | null)?.tag === 5,
    )
      ? null
      : false;
  } catch {
    // LarkAgentX truncates large JSON records. Verify possible mentions against the original.
    return text.includes("@") ? null : false;
  }
}
