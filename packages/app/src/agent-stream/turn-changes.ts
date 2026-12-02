import { TURN_CHANGES_TIMELINE } from "@getpaseo/protocol/turn-changes";
import {
  isAgentToolCallItem,
  type StreamItem,
  type PluginTimelineStreamItem,
} from "@/types/stream";
import { startsNewTurn } from "./turn-membership";

export function isTurnChangesItem(
  item: StreamItem | undefined,
): item is PluginTimelineStreamItem & { itemKind: "turn-changes" } {
  return (
    item?.kind === "plugin" &&
    item.pluginId === TURN_CHANGES_TIMELINE.pluginId &&
    item.itemKind === TURN_CHANGES_TIMELINE.kind &&
    item.version === TURN_CHANGES_TIMELINE.version
  );
}

interface Edit extends Record<string, string | null> {
  path: string;
  before: string | null;
  after: string | null;
  patch: string | null;
}
interface Pending {
  last: StreamItem | null;
  edits: Map<string, Edit>;
  chunks: Map<number, string>;
}

function finishTurn({ last, edits }: Pending): PluginTimelineStreamItem | null {
  if (!last || !edits.size) return null;
  const files = new Map<string, Edit[]>();
  for (const edit of edits.values()) {
    const chain = files.get(edit.path) ?? [];
    const previous = chain.at(-1);
    if (
      previous &&
      (previous.before !== null || !previous.patch) &&
      edit.after !== null &&
      edit.before !== null &&
      previous.after === edit.before
    ) {
      chain[chain.length - 1] = { ...previous, after: edit.after, patch: null };
    } else {
      chain.push(edit);
    }
    files.set(edit.path, chain);
  }
  const changes = [...files.values()]
    .flat()
    .filter((e) => e.patch || e.before === null || e.before !== e.after);
  if (!changes.length) return null;
  return {
    kind: "plugin",
    pluginId: TURN_CHANGES_TIMELINE.pluginId,
    itemKind: TURN_CHANGES_TIMELINE.kind,
    version: TURN_CHANGES_TIMELINE.version,
    id: "turn-changes:" + last.id,
    pluginItemId: last.id,
    timestamp: last.timestamp,
    turnId: last.turnId,
    data: { changes },
  };
}

function collectAntigravityEdit(item: StreamItem, edits: Map<string, Edit>) {
  if (isAgentToolCallItem(item) && item.payload.data.provider === "antigravity") {
    const { callId, detail, status } = item.payload.data;
    if (
      status === "completed" &&
      (detail.type === "edit" || detail.type === "write") &&
      detail.filePath
    ) {
      const patch =
        detail.type === "edit" && /^(?:diff --git |@@ |--- )/m.test(detail.unifiedDiff ?? "")
          ? (detail.unifiedDiff ?? null)
          : null;
      edits.set(callId, {
        path: detail.filePath,
        before: detail.type === "edit" ? (detail.oldString ?? null) : null,
        after: (detail.type === "write" ? detail.content : detail.newString) ?? null,
        patch,
      });
    } else {
      edits.delete(callId);
    }
  }
}

function projectSegment(items: StreamItem[], pending: Pending, complete: boolean): StreamItem[] {
  let output: StreamItem[] | undefined;
  function insert(index: number) {
    const summary = finishTurn(pending);
    if (summary) {
      output ??= items.slice(0, index);
      output.push(summary);
    }
  }
  for (const [index, item] of items.entries()) {
    if (pending.last && startsNewTurn(item, pending.last)) {
      insert(index);
      pending.edits.clear();
      pending.chunks.clear();
    }
    pending.last = item;
    if (isTurnChangesItem(item)) {
      const data = item.data;
      if (
        data &&
        typeof data === "object" &&
        !Array.isArray(data) &&
        typeof data.diff === "string" &&
        typeof data.part === "number" &&
        typeof data.last === "boolean"
      ) {
        output ??= items.slice(0, index);
        pending.chunks.set(data.part, data.diff);
        if (data.last) {
          const parts = [...pending.chunks].sort(([a], [b]) => a - b);
          output.push({
            ...item,
            data: {
              diff: parts.map(([, text]) => text).join(""),
              truncated: parts.length !== data.part + 1,
            },
          });
        }
        continue;
      }
    }
    collectAntigravityEdit(item, pending.edits);
    output?.push(item);
  }
  if (complete) insert(items.length);
  return output ?? items;
}

// The retained history can be large. Only revisit its unfinished turn as live events arrive.
export function createTurnChangesProjection() {
  let cachedTail: StreamItem[] | undefined;
  let history: StreamItem[] = [];
  let completedHistory: StreamItem[] | undefined;
  let pending: Pending = { last: null, edits: new Map(), chunks: new Map() };
  return (tail: StreamItem[], head: StreamItem[], active: boolean) => {
    if (cachedTail !== tail) {
      pending = { last: null, edits: new Map(), chunks: new Map() };
      history = projectSegment(tail, pending, false);
      cachedTail = tail;
      completedHistory = undefined;
    }
    if (!active && head.length === 0) {
      if (!completedHistory) {
        const summary = finishTurn(pending);
        completedHistory = summary ? [...history, summary] : history;
      }
      return { tail: completedHistory, head };
    }
    return {
      tail: history,
      head: projectSegment(
        head,
        { last: pending.last, edits: new Map(pending.edits), chunks: new Map(pending.chunks) },
        !active,
      ),
    };
  };
}
