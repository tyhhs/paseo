import { z } from "zod";
import {
  acceptsMessage,
  effective,
  initial,
  rules,
  type Detail,
  type Message,
  type Rules,
} from "../shared/contracts.js";

type Scalar = string | number | null;
interface Statement {
  run(...values: Scalar[]): { changes: number | bigint; lastInsertRowid: number | bigint };
  get(...values: Scalar[]): Record<string, Scalar> | undefined;
  all(...values: Scalar[]): Record<string, Scalar>[];
}
interface Db {
  prepare(sql: string): Statement;
  exec(sql: string): void;
  close(): void;
}
const sqlite = process.getBuiltinModule?.("node:sqlite") as
  | {
      DatabaseSync: new (path: string, options?: { readOnly: boolean }) => Db;
    }
  | undefined;
export function openDb(path: string, readOnly = false) {
  if (!sqlite) {
    throw Error(
      `飞书助手需要 Node.js 22.5 及以上版本（当前 ${process.version}，缺少内置 node:sqlite）`,
    );
  }
  return new sqlite.DatabaseSync(path, { readOnly });
}
export class Inbox {
  readonly db: Db;
  constructor(path: string) {
    this.db = openDb(path);
    this.db.exec(`PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL;
 CREATE TABLE IF NOT EXISTS meta(k TEXT PRIMARY KEY,v TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS seen(chat TEXT,msg TEXT,PRIMARY KEY(chat,msg));
 CREATE TABLE IF NOT EXISTS replies(id INTEGER PRIMARY KEY, lane TEXT NOT NULL,status TEXT NOT NULL,version INTEGER NOT NULL,due INTEGER NOT NULL,first INTEGER NOT NULL,data TEXT NOT NULL);
 CREATE INDEX IF NOT EXISTS replies_status ON replies(status,id);
 CREATE TABLE IF NOT EXISTS bindings(lane TEXT PRIMARY KEY,agent TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS audit(id INTEGER PRIMARY KEY,reply INTEGER,version INTEGER,kind TEXT,time INTEGER,receipt TEXT);`);
  }
  recover() {
    this.tx(() => {
      for (const state of ["generating", "sending"] as const)
        for (const r of this.db.prepare("SELECT id FROM replies WHERE status=?").all(state)) {
          const d = this.detail(Number(r.id));
          this.update(d, state === "sending" ? "uncertain" : "failed", {
            error: state === "sending" ? "发送中断，请核对回执" : "生成中断，请重写",
          });
        }
    });
  }
  tx<T>(fn: () => T) {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const v = fn();
      this.db.exec("COMMIT");
      return v;
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }
  }
  get(k: string) {
    return String(this.db.prepare("SELECT v FROM meta WHERE k=?").get(k)?.v ?? "");
  }
  set(k: string, v: string | number) {
    this.db
      .prepare("INSERT INTO meta VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v")
      .run(k, String(v));
  }
  config() {
    const v = this.get("rules");
    return v ? rules.parse(JSON.parse(v)) : initial;
  }
  get revision() {
    return Number(this.get("revision"));
  }
  get enabled() {
    return this.get("enabled") === "1";
  }
  save(config: Rules, revision: number) {
    this.tx(() => {
      if (revision !== this.revision) throw Error("规则已更新，请重新打开");
      this.set("rules", JSON.stringify(config));
      this.set("revision", revision + 1);
    });
  }
  detail(id: number): Detail {
    const row = this.db.prepare("SELECT * FROM replies WHERE id=?").get(id);
    if (!row) throw Error("回复不存在");
    return {
      ...JSON.parse(String(row.data)),
      id,
      version: Number(row.version),
      status: row.status,
    };
  }
  update(old: Detail, status: Detail["status"], patch: Partial<Detail> = {}) {
    const result = this.db
      .prepare(
        "UPDATE replies SET data=?,status=?,version=version+1 WHERE id=? AND version=? AND status=?",
      )
      .run(JSON.stringify({ ...old, ...patch }), status, old.id, old.version, old.status);
    if (!Number(result.changes)) throw Error("回复已更新，请重新打开");
    this.db
      .prepare("INSERT INTO audit(reply,version,kind,time,receipt) VALUES(?,?,?,?,?)")
      .run(old.id, old.version + 1, status, Date.now(), patch.receipt ?? null);
    return this.detail(old.id);
  }
  ingest(messages: Message[], cursor: number, now: number) {
    this.tx(() => {
      const config = this.config();
      const manualThrough = Number(this.get("manualThrough"));
      for (const msg of messages) {
        const rule = effective(config, msg.chat, msg.dm);
        if (!acceptsMessage(rule, msg)) continue;
        if (
          !Number(
            this.db.prepare("INSERT OR IGNORE INTO seen VALUES(?,?)").run(msg.chat, msg.msg)
              .changes,
          )
        )
          continue;
        const lane = JSON.stringify([
          msg.chat,
          msg.root,
          msg.root ? "" : msg.sender,
          this.revision,
        ]);
        // A later question in this conversation invalidates approval for earlier drafts.
        for (const row of this.db
          .prepare(
            `SELECT id FROM replies
              WHERE status IN ('queued','generating','draft')
                AND json_extract(data,'$.chat')=?
                AND json_extract(data,'$.messages[0].root')=?
                AND (? != '' OR json_extract(data,'$.messages[0].sender')=?)
                AND (status!='queued' OR due<=? OR lane!=? OR ?=0)`,
          )
          .all(msg.chat, msg.root, msg.root, msg.sender, now, lane, Number(msg.supported))) {
          const old = this.detail(Number(row.id));
          this.update(old, old.status, { automatic: false, newerMessage: true });
        }
        const found = this.db
          .prepare(
            "SELECT id,first FROM replies WHERE lane=? AND status='queued' AND due>? ORDER BY id DESC LIMIT 1",
          )
          .get(lane, now);
        if (found && msg.supported) {
          const d = this.detail(Number(found.id));
          this.update(d, "queued", {
            messages: [...d.messages, msg],
            time: msg.time,
            preview: msg.text.slice(0, 160),
            sender: msg.who,
            automatic: d.automatic && msg.id > manualThrough && now / 1000 - msg.time < 120,
          });
          this.db
            .prepare("UPDATE replies SET due=? WHERE id=?")
            .run(Math.min(Number(found.first) + 20000, now + 8000), d.id);
        } else {
          const supported = msg.supported && !!msg.text.trim();
          const entry: Omit<Detail, "id" | "version" | "status"> = {
            chat: msg.chat,
            name: msg.name,
            sender: msg.who,
            preview: msg.text.slice(0, 160),
            time: msg.time,
            messages: [msg],
            body: "",
            note: "",
            error: supported ? "" : "消息类型或发送人身份需人工核对",
            receipt: "",
            workspaceId: rule.workspaceId,
            model: rule.model,
            agent: "",
            pe: rule.pe,
            ruleVersion: this.revision,
            automatic:
              supported &&
              rule.delivery === "auto" &&
              msg.id > manualThrough &&
              now / 1000 - msg.time < 120,
            quote: true,
            mention: false,
          };
          this.db
            .prepare("INSERT INTO replies(lane,status,version,due,first,data) VALUES(?,?,1,?,?,?)")
            .run(lane, supported ? "queued" : "failed", now + 8000, now, JSON.stringify(entry));
        }
      }
      this.set("cursor", cursor);
      if (messages.length) this.set("last", now);
    });
  }
  list(filter: string, before = Number.MAX_SAFE_INTEGER) {
    let states = [filter];
    if (filter === "issues") states = ["failed", "uncertain"];
    if (filter === "active") states = ["queued", "generating", "sending"];
    return this.db
      .prepare(
        "SELECT id,version,status,json_extract(data,'$.chat') chat,json_extract(data,'$.name') name,json_extract(data,'$.sender') sender,json_extract(data,'$.preview') preview,json_extract(data,'$.time') time FROM replies WHERE status IN (" +
          states.map(() => "?").join(",") +
          ") AND id<? ORDER BY id DESC LIMIT 30",
      )
      .all(...states, before);
  }
  get pending() {
    return Number(this.db.prepare("SELECT count(*) n FROM replies WHERE status='draft'").get()?.n);
  }
  next(now: number) {
    const row = this.db
      .prepare("SELECT id FROM replies WHERE status='queued' AND due<=? ORDER BY id LIMIT 1")
      .get(now);
    return row ? this.detail(z.number().parse(row.id)) : null;
  }
}
