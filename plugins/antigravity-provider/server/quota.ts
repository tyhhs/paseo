import { homedir } from "node:os";
import { join, delimiter } from "node:path";
import { z } from "zod";
import { execCommand } from "@getpaseo/plugin/server";
import {
  hashAccountKey,
  unavailable,
  type UsageReport,
  type UsageSourceRegistration,
  type UsageWindow,
} from "@getpaseo/plugin/server/usage";

const inputSchema = z.object({
  home: z.string().min(1),
  path: z.string(),
  group: z.enum(["Gemini Models", "Claude and GPT models"]),
});

export function parseQuota(output: string, group: string): UsageReport {
  const windows: UsageWindow[] = [];
  for (const line of output.split(/\r?\n/)) {
    const [name, period, value, reset] = line.trim().split("\t");
    if (name?.toLowerCase() !== group.toLowerCase() || !value || !/^\d+(?:\.\d+)?%$/.test(value))
      continue;
    const remainingPct = Number(value.slice(0, -1));
    if (remainingPct > 100) continue;
    const fiveHour = period === "Five Hour Limit Remaining";
    const weekly = period === "Weekly Limit Remaining";
    if (!fiveHour && !weekly) continue;
    windows.push({
      id: fiveHour ? "five_hour" : "weekly",
      label: group + " · " + period.replace(" Remaining", ""),
      shortLabel: fiveHour ? "5h" : "wk",
      remainingPct,
      summary: true,
      resetsAt: Date.parse(reset) > 0 ? reset : null,
    });
  }
  return windows.length
    ? { status: "available", windows }
    : unavailable({
        kind: "no_quota",
        detail: "Antigravity returned no quota for this model group.",
      });
}

function quotaGroup(model: string) {
  if (model.startsWith("gemini-")) return "Gemini Models";
  if (/^(claude-|gpt-)/.test(model)) return "Claude and GPT models";
  return null;
}

export const antigravityQuota: UsageSourceRegistration = {
  id: "antigravity",
  label: "Antigravity",
  icon: "icon.svg",
  input: inputSchema,
  async discover(scope) {
    if (scope.kind !== "session" || scope.provider !== "antigravity") return [];
    const model = scope.model?.toLowerCase() ?? "";
    const group = quotaGroup(model);
    if (!group) return [];
    const home = scope.env.HOME || scope.env.USERPROFILE || homedir();
    const path = scope.env.PATH || process.env.PATH || "";
    return [
      {
        key: hashAccountKey(JSON.stringify([home, path, group])),
        label: group,
        harness: "Antigravity",
        input: { home, path, group },
      },
    ];
  },
  async fetch(raw) {
    const { home, path, group } = inputSchema.parse(raw);
    // Use the CLI's read-only command so credential refresh and model-group limits match agy.
    const { stdout } = await execCommand("agy", ["-p", "/usage"], {
      env: {
        ...process.env,
        HOME: home,
        USERPROFILE: home,
        PATH: [path, join(home, ".local", "bin")].filter(Boolean).join(delimiter),
      },
      cwd: home,
      timeout: 18_000,
      maxBuffer: 64 * 1024,
      shell: false,
    });
    return parseQuota(stdout, group);
  },
};
