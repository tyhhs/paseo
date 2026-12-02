import { describe, expect, it } from "vitest";
import type { StreamItem, ToolCallItem } from "@/types/stream";
import { createStreamPresentation } from "./presentation";
import { isTurnChangesItem } from "./turn-changes";

const timestamp = new Date();
const prompt = (turnId: string): StreamItem => ({
  kind: "user_message",
  id: "user-" + turnId,
  text: "edit",
  timestamp,
  turnId,
});
const reply = (turnId: string): StreamItem => ({
  kind: "assistant_message",
  id: "reply-" + turnId,
  text: "done",
  timestamp,
  turnId,
});
function edit(
  turnId: string,
  id: string,
  oldString: string,
  newString: string,
  status: "completed" | "failed" = "completed",
): ToolCallItem {
  return {
    kind: "tool_call",
    id,
    turnId,
    timestamp,
    payload: {
      source: "agent",
      data: {
        callId: id,
        provider: "antigravity",
        name: "edit_file",
        status,
        error: null,
        detail: { type: "edit", filePath: "same.ts", oldString, newString },
      },
    },
  };
}
describe("turn changes in conversation history", () => {
  it("merges consecutive edits in the owning turn across history and live head, also after replay", () => {
    const present = createStreamPresentation();
    const tail = [
      prompt("1"),
      edit("1", "a", "old", "middle"),
      edit("1", "b", "middle", "new"),
      reply("1"),
      prompt("2"),
      edit("2", "c", "new", "other"),
    ];
    const head = [reply("2")];
    function summaries(history: StreamItem[], live: StreamItem[], isTurnActive: boolean) {
      const rows = present({
        tail: history,
        head: live,
        isTurnActive,
        level: "overview",
        transform: undefined,
      });
      return [...rows.tail, ...rows.head].filter(isTurnChangesItem).map((i) => i.data);
    }
    const summary = (before: string, after: string) => ({
      changes: [{ path: "same.ts", before, after, patch: null }],
    });
    expect(summaries(tail, head, true)).toEqual([summary("old", "new")]);
    expect(summaries(tail, head, false)).toEqual([summary("old", "new"), summary("new", "other")]);
    expect(summaries([...tail, ...head], [], false)).toEqual([
      summary("old", "new"),
      summary("new", "other"),
    ]);
  });
  it("reassembles Codex diff pages across tail and head and marks partial history", () => {
    const chunk = (part: number, diff: string, last: boolean): StreamItem => ({
      kind: "plugin",
      pluginId: "paseo",
      itemKind: "turn-changes",
      version: 1,
      id: "paseo/x/" + part,
      pluginItemId: "x/" + part,
      turnId: "x",
      timestamp,
      data: { part, diff, last },
    });
    const present = createStreamPresentation();
    const last = chunk(1, "second", true);
    function view(tail: StreamItem[]) {
      const rows = present({
        tail,
        head: [last],
        isTurnActive: false,
        level: "overview",
        transform: undefined,
      });
      return [...rows.tail, ...rows.head].filter(isTurnChangesItem).map((item) => item.data);
    }
    expect(view([chunk(0, "first", false)])).toEqual([{ diff: "firstsecond", truncated: false }]);
    expect(view([])).toEqual([{ diff: "second", truncated: true }]);
  });
  it("omits failed and fully reverted edits", () => {
    const present = createStreamPresentation();
    const rows = present({
      tail: [
        prompt("a"),
        edit("a", "1", "a", "b"),
        edit("a", "2", "b", "a"),
        edit("a", "3", "a", "c", "failed"),
        reply("a"),
      ],
      head: [],
      isTurnActive: false,
      level: "overview",
      transform: undefined,
    });
    expect([...rows.tail, ...rows.head].filter(isTurnChangesItem)).toEqual([]);
  });
});
