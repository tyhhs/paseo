import { expect, it } from "vitest";
import { antigravityQuota, parseQuota } from "./quota.js";

const rows = [
  "Gemini Models\tWeekly Limit Remaining\t39%\t2026-12-03T07:02:23Z",
  "Gemini Models\tFive Hour Limit Remaining\t0%\t2026-11-30T08:45:30Z",
  "Claude and GPT models\tFive Hour Limit Remaining\t100%\t1970-01-01T00:00:00Z",
].join("\n");
it("preserves the selected group's remaining quota and ignores the epoch reset sentinel", () => {
  expect(parseQuota(rows, "Gemini Models")).toMatchObject({
    status: "available",
    windows: [
      { id: "weekly", remainingPct: 39 },
      { id: "five_hour", remainingPct: 0 },
    ],
  });
  expect(parseQuota(rows, "Claude and GPT models")).toMatchObject({
    status: "available",
    windows: [{ id: "five_hour", remainingPct: 100, resetsAt: null }],
  });
  expect(parseQuota("unexpected CLI response", "Gemini Models").status).toBe("unavailable");
});
it("isolates different homes and groups and skips unrelated sessions", async () => {
  const discover = (model: string, home: string, provider = "antigravity") =>
    antigravityQuota.discover({ kind: "session", provider, model, env: { HOME: home } });
  const [gemini] = await discover("gemini-4-neon-medium", "/a");
  expect((await discover("claude-sonnet-5-5", "/a"))[0]?.key).not.toBe(gemini?.key);
  expect((await discover("gemini-4-neon-medium", "/b"))[0]?.key).not.toBe(gemini?.key);
  expect(await discover("gemini-4-neon-medium", "/a", "codex")).toEqual([]);
  expect(await discover("unknown", "/a")).toEqual([]);
});
