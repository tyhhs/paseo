import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

const id = z.string().regex(/^\d{1,32}$/);
export const model = z.string().min(1).max(240);
const workspaceId = z.string().min(1).max(256).nullish();
const pe = z.string().trim().min(1).max(6000);
const trigger = z.enum(["mention", "keyword", "all"]);
const delivery = z.enum(["draft", "auto"]);
const keywords = z.array(z.string().trim().min(1).max(100)).max(40);
export const globalRule = z.object({
  pe,
  workspaceId,
  model: model.nullable(),
  dm: z.boolean(),
  trigger,
  keywords,
  delivery,
});
export const groupRule = z.object({
  enabled: z.boolean(),
  peMode: z.enum(["inherit", "append", "replace"]),
  pe: z.string().max(6000),
  workspaceId,
  model: model.nullable(),
  trigger: trigger.nullable(),
  keywords: keywords.nullable(),
  delivery: delivery.nullable(),
});
export const rules = z.object({
  global: globalRule,
  groups: z.record(id, groupRule),
});
export type Rules = z.infer<typeof rules>;
export const initial: Rules = {
  global: {
    pe: "请用简洁中文回复，只输出可直接发送的正文。",
    model: null,
    dm: true,
    trigger: "mention",
    keywords: [],
    delivery: "draft",
  },
  groups: {},
};
export function effective(config: Rules, chat: string, dm: boolean) {
  const g = dm ? undefined : config.groups[chat],
    base = config.global;
  let prompt = base.pe;
  if (g?.peMode === "replace") prompt = g.pe;
  if (g?.peMode === "append") prompt += "\n" + g.pe;
  return {
    enabled: dm ? base.dm : (g?.enabled ?? true),
    pe: prompt,
    workspaceId: g?.workspaceId ?? base.workspaceId,
    model: g?.model ?? base.model,
    trigger: g?.trigger ?? base.trigger,
    keywords: g?.keywords ?? base.keywords,
    delivery: dm ? ("draft" as const) : (g?.delivery ?? base.delivery),
  };
}
export function acceptsMessage(rule: ReturnType<typeof effective>, message: Message) {
  if (!rule.enabled) return false;
  if (message.dm || rule.trigger === "all") return true;
  if (rule.trigger === "mention") return message.at;
  return rule.keywords.some((keyword) => message.text.includes(keyword));
}
const version = z.number().int().nonnegative();
const state = z.enum([
  "queued",
  "generating",
  "draft",
  "sending",
  "sent",
  "ignored",
  "failed",
  "uncertain",
]);
export const message = z.object({
  id: z.number().int(),
  msg: id,
  chat: id,
  name: z.string(),
  dm: z.boolean(),
  root: z.string(),
  sender: id,
  who: z.string(),
  text: z.string(),
  time: z.number(),
  supported: z.boolean(),
  at: z.boolean(),
});
export type Message = z.infer<typeof message>;
export const item = z.object({
  id: z.number(),
  version,
  status: state,
  chat: z.string(),
  name: z.string(),
  sender: z.string(),
  preview: z.string(),
  time: z.number(),
});
const detail = item.extend({
  messages: z.array(message),
  body: z.string(),
  note: z.string(),
  error: z.string(),
  receipt: z.string(),
  workspaceId,
  model: z.string().nullable(),
  agent: z.string(),
  pe: z.string(),
  ruleVersion: version,
  newerMessage: z.boolean().optional(),
  automatic: z.boolean(),
  quote: z.boolean(),
  mention: z.boolean(),
});
export type Detail = z.infer<typeof detail>;
export const statusRpc = defineRpc({
  name: "status",
  input: z.object({}),
  output: z.object({
    enabled: z.boolean(),
    account: z.string(),
    identity: z.string(),
    hasCredentials: z.boolean(),
    name: z.string(),
    listener: z.string(),
    pending: z.number(),
    error: z.string(),
    last: z.number(),
    revision: version,
  }),
});
export const listRpc = defineRpc({
  name: "inbox.list",
  input: z.object({
    account: z.string().optional(),
    filter: z.enum(["draft", "sent", "ignored", "issues", "active"]),
    before: version.optional(),
  }),
  output: z.array(item),
});
export const detailRpc = defineRpc({
  name: "inbox.detail",
  input: z.object({ account: z.string().optional(), id: version }),
  output: detail,
});
export const modelsRpc = defineRpc({
  name: "rules.models",
  input: z.object({ account: z.string().optional(), workspaceId }),
  output: z.array(z.string()),
});
export const rulesRpc = defineRpc({
  name: "rules.get",
  input: z.object({ account: z.string().optional(), includeModels: z.boolean().optional() }),
  output: z.object({
    config: rules,
    revision: version,
    workspaces: z.array(z.object({ id: z.string(), name: z.string(), project: z.string(), directory: z.string().optional() })),
    models: z.array(z.string()),
    chats: z.array(z.object({ id, name: z.string() })),
  }),
});
export const saveRpc = defineRpc({
  name: "rules.save",
  input: z.object({
    account: z.string().optional(),
    revision: version,
    config: rules,
  }),
  output: z.null(),
});
export const controlRpc = defineRpc({
  name: "listener",
  input: z.object({
    account: z.string().optional(),
    action: z.enum(["start", "pause", "check"]),
  }),
  output: z.null(),
});
export const actionRpc = defineRpc({
  name: "inbox.action",
  input: z.object({
    account: z.string().optional(),
    id: version,
    version,
    action: z.enum(["edit", "send", "rewrite", "ignore", "reconcile"]),
    body: z.string().max(20000).default(""),
    note: z.string().max(1500).default(""),
    quote: z.boolean().default(true),
    mention: z.boolean().default(false),
    receipt: z
      .string()
      .regex(/^\d{0,32}$/)
      .default(""),
  }),
  output: z.null(),
});

export const environmentRpc = defineRpc({
  name: "environment",
  input: z.object({ install: z.boolean().default(false) }),
  output: z.object({
    python: z.string(),
    lark: z.string(),
    installing: z.boolean(),
    error: z.string(),
  }),
});
export const loginRpc = defineRpc({
  name: "authorization",
  input: z.object({
    action: z.enum(["start", "poll", "cancel"]),
    confirmPause: z.boolean().optional(),
    attempt: z.string().uuid().optional(),
    account: z.string(),
  }),
  output: z.object({
    attempt: z.string(),
    stage: z.enum([
      "idle",
      "starting",
      "waiting",
      "scanned",
      "expired",
      "failed",
      "done",
      "applying",
    ]),
    image: z.string(),
    message: z.string(),
  }),
});

export const profileRpc = defineRpc({
  name: "account.profile",
  input: z.object({ account: z.string() }),
  output: z.string(),
});
