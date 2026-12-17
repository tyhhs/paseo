import {
  buildHomeSessions,
  homeSessionState,
  recentSessions,
  groupSessionsByDate,
} from "@/home-overview/model";
import type { AggregatedAgent } from "@/hooks/use-aggregated-agents";
import { describe, expect, it } from "vitest";
import {
  aggregateSidebarStateBuckets,
  deriveSidebarStateBucket,
  type SidebarStateBucket,
} from "./sidebar-agent-state";

describe("deriveSidebarStateBucket", () => {
  it("prioritizes pending permissions as needs_input", () => {
    expect(
      deriveSidebarStateBucket({
        status: "idle",
        pendingPermissionCount: 1,
        requiresAttention: false,
        attentionReason: null,
      }),
    ).toBe("needs_input");
  });

  it("keeps legacy permission attention in needs_input", () => {
    expect(
      deriveSidebarStateBucket({
        status: "idle",
        pendingPermissionCount: 0,
        requiresAttention: true,
        attentionReason: "permission",
      }),
    ).toBe("needs_input");
  });

  it("treats unread finished agents as attention", () => {
    expect(
      deriveSidebarStateBucket({
        status: "idle",
        pendingPermissionCount: 0,
        requiresAttention: true,
        attentionReason: "finished",
      }),
    ).toBe("attention");
  });

  it("does not count initializing agents as running", () => {
    expect(
      deriveSidebarStateBucket({
        status: "initializing",
        pendingPermissionCount: 0,
        requiresAttention: false,
        attentionReason: null,
      }),
    ).toBe("done");
  });
});

describe("aggregateSidebarStateBuckets", () => {
  it("returns done for a project with no workspaces", () => {
    expect(aggregateSidebarStateBuckets([])).toBe("done");
  });

  it("returns done when every workspace is done", () => {
    expect(aggregateSidebarStateBuckets(["done", "done", "done"])).toBe("done");
  });

  it("surfaces a single running workspace among finished ones", () => {
    expect(aggregateSidebarStateBuckets(["done", "running", "done"])).toBe("running");
  });

  it("prefers needs_input over every other bucket", () => {
    expect(aggregateSidebarStateBuckets(["running", "attention", "failed", "needs_input"])).toBe(
      "needs_input",
    );
  });

  it("prefers failed over attention and running", () => {
    expect(aggregateSidebarStateBuckets(["running", "attention", "failed"])).toBe("failed");
  });

  it("prefers running over ready-to-review so a working project keeps its loader", () => {
    expect(aggregateSidebarStateBuckets(["attention", "running"])).toBe("running");
  });

  it("prefers ready-to-review over done", () => {
    expect(aggregateSidebarStateBuckets(["done", "attention", "done"])).toBe("attention");
  });

  it("follows the full needs_input > failed > running > attention > done ordering", () => {
    // Each pair of adjacent buckets: the more urgent one wins when both are present.
    expect(aggregateSidebarStateBuckets(["failed", "needs_input"])).toBe("needs_input");
    expect(aggregateSidebarStateBuckets(["running", "failed"])).toBe("failed");
    expect(aggregateSidebarStateBuckets(["attention", "running"])).toBe("running");
    expect(aggregateSidebarStateBuckets(["done", "attention"])).toBe("attention");
  });

  it("is order-independent", () => {
    const buckets: SidebarStateBucket[] = ["attention", "running", "failed"];
    expect(aggregateSidebarStateBuckets(buckets)).toBe(
      aggregateSidebarStateBuckets(buckets.toReversed()),
    );
  });
});

// The global Home overview must not infer completion from idle or disconnected caches.
function overviewAgent(input: Partial<AggregatedAgent> = {}): AggregatedAgent {
  return {
    id: "same",
    serverId: "mac",
    serverLabel: "Mac",
    title: "Captain",
    provider: "codex",
    status: "idle",
    turn: { phase: "idle", cancellationRequestId: null },
    cwd: "/repo",
    createdAt: new Date(0),
    lastActivityAt: new Date(1000),
    lastUserMessageAt: null,
    requiresAttention: false,
    attentionReason: null,
    labels: {},
    ...input,
  };
}
describe("cross-host Home overview", () => {
  it("requires an explicit finished marker and preserves pending/running precedence", () => {
    expect(homeSessionState(overviewAgent(), true)).toBe("idle");
    expect(homeSessionState(overviewAgent({ status: "closed" }), true)).toBe("idle");
    expect(
      homeSessionState(
        overviewAgent({ attentionReason: "finished", requiresAttention: true }),
        true,
      ),
    ).toBe("finished");
    expect(
      homeSessionState(overviewAgent({ status: "running", attentionReason: "finished" }), true),
    ).toBe("running");
    expect(
      homeSessionState(overviewAgent({ status: "running", pendingPermissionCount: 1 }), true),
    ).toBe("waiting");
    expect(homeSessionState(overviewAgent({ requiresAttention: true }), true)).toBe("attention");
  });
  it("marks cached finished/running states unknown when the host is offline or syncing", () => {
    const agent = overviewAgent({ attentionReason: "finished", requiresAttention: true });
    expect(homeSessionState(agent, false)).toBe("unknown");
    const rows = buildHomeSessions(
      [agent],
      [{ serverId: "mac", label: "Mac", connected: false, fresh: false }],
    );
    expect(rows[0]).toMatchObject({ state: "unknown", active: true });
  });
  it("keeps the same agent ID on distinct hosts separate and excludes archived/removed hosts", () => {
    const hosts = [
      { serverId: "mac", label: "Mac", connected: true, fresh: true },
      { serverId: "vm", label: "devbox", connected: true, fresh: true },
    ];
    const agents = [
      overviewAgent({ title: "飞书 · 产品群" }),
      overviewAgent({ serverId: "vm", serverLabel: "devbox", status: "running" }),
      overviewAgent({ id: "archived", archivedAt: new Date() }),
      overviewAgent({ serverId: "removed" }),
      overviewAgent({
        id: "feishu",
        title: "飞书 · 产品群",
        labels: { "paseo.feishu.reply": "true" },
      }),
    ];
    expect(
      buildHomeSessions(agents, hosts).map((row) => [row.agent.serverId, row.agent.id]),
    ).toEqual([
      ["vm", "same"],
      ["mac", "same"],
    ]);
    expect(buildHomeSessions([agents[0]!, agents[0]!], hosts)).toHaveLength(1);
  });
  it("keeps unread finished work in the default active view but not acknowledged idle work", () => {
    const hosts = [{ serverId: "mac", label: "Mac", connected: true, fresh: true }];
    const rows = buildHomeSessions(
      [
        overviewAgent({ id: "done", requiresAttention: true, attentionReason: "finished" }),
        overviewAgent({ id: "idle" }),
        overviewAgent({ id: "read", attentionReason: "finished" }),
        overviewAgent({ id: "starting", status: "initializing" }),
      ],
      hosts,
    );
    expect(rows.filter((row) => row.active).map((row) => row.agent.id)).toEqual([
      "done",
      "starting",
    ]);
  });
});

describe("recent sidebar sessions", () => {
  it("retains idle/read/completed sessions across calendar days", () => {
    const hosts = [{ serverId: "mac", label: "Mac", fresh: true, connected: true }];
    const rows = buildHomeSessions(
      [
        overviewAgent({
          id: "today",
          lastUserMessageAt: new Date(2026, 10, 3, 0),
          attentionReason: "finished",
        }),
        overviewAgent({
          id: "yesterday",
          lastUserMessageAt: new Date(2026, 10, 2, 23, 59),
          status: "running",
        }),
        overviewAgent({ id: "idle", lastUserMessageAt: new Date(2026, 10, 3, 11) }),
      ],
      hosts,
    );
    expect(recentSessions(rows).map((r) => r.agent.id)).toEqual(["idle", "today", "yesterday"]);
  });
  it("returns every conversation across days and hosts without a count limit", () => {
    const rows = buildHomeSessions(
      Array.from({ length: 12 }, (_, index) =>
        overviewAgent({
          id: `session-${index}`,
          serverId: index % 2 === 0 ? "mac" : "vm",
          lastUserMessageAt: new Date(2026, 10, index + 1, 23, 59),
        }),
      ),
      ["mac", "vm"].map((serverId) => ({
        serverId,
        label: serverId,
        fresh: true,
        connected: true,
      })),
    );
    expect(recentSessions(rows).map((row) => row.agent.id)).toEqual([
      "session-11",
      "session-10",
      "session-9",
      "session-8",
      "session-7",
      "session-6",
      "session-5",
      "session-4",
      "session-3",
      "session-2",
      "session-1",
      "session-0",
    ]);
  });
  it("reorders only on a user message, regardless of background activity or status", () => {
    const now = new Date(2026, 10, 3, 12);
    const hosts = [{ serverId: "mac", label: "Mac", fresh: true, connected: true }];
    const rows = buildHomeSessions(
      [
        overviewAgent({ id: "a", status: "running", lastUserMessageAt: new Date(2026, 10, 3, 9) }),
        overviewAgent({
          id: "b",
          attentionReason: "finished",
          lastUserMessageAt: new Date(2026, 10, 3, 10),
        }),
        overviewAgent({ id: "new", lastUserMessageAt: now }),
      ],
      hosts,
    );
    expect(recentSessions(rows).map((r) => r.agent.id)).toEqual(["new", "b", "a"]);
    const a = rows.find((row) => row.agent.id === "a")!.agent;
    a.lastActivityAt = new Date(2026, 10, 4, 1);
    expect(recentSessions(rows).map((r) => r.agent.id)).toEqual(["new", "b", "a"]);
    expect(groupSessionsByDate(recentSessions(rows))).toHaveLength(1);
    a.lastUserMessageAt = new Date(2026, 10, 3, 13);
    expect(recentSessions(rows).map((r) => r.agent.id)).toEqual(["a", "new", "b"]);
  });
  it("uses a stable identity order for tied activity without changing the input", () => {
    const now = new Date(2026, 10, 3, 12);
    const rows = buildHomeSessions(
      [
        overviewAgent({ id: "b", status: "running", lastUserMessageAt: now }),
        overviewAgent({ id: "a", status: "idle", lastUserMessageAt: now }),
      ],
      [{ serverId: "mac", label: "Mac", fresh: true, connected: true }],
    );
    const before = rows.map((row) => row.agent.id);
    expect(recentSessions(rows).map((row) => row.agent.id)).toEqual(["a", "b"]);
    expect(rows.map((row) => row.agent.id)).toEqual(before);
  });
});

it("excludes internal cross-host executors, including uncommitted retries", () => {
  const hosts = [{ serverId: "mac", label: "Mac", fresh: true, connected: true }];
  const rows = buildHomeSessions(
    [
      overviewAgent({ id: "anchor" }),
      overviewAgent({
        id: "pending",
        labels: { "paseo.conversation.executor": "member" },
        status: "idle",
      }),
      overviewAgent({
        id: "runner",
        labels: { "paseo.conversation.executor": "member" },
        status: "running",
      }),
    ],
    hosts,
  );
  expect(rows.map((row) => row.agent.id)).toEqual(["anchor"]);
});

it("collapses team panes into their root, using the current remote runner and latest member activity", () => {
  const hosts = ["mac", "vm"].map((serverId) => ({
    serverId,
    label: serverId,
    connected: true,
    fresh: true,
  }));
  const root = overviewAgent({
    id: "captain",
    title: "Gaia",
    lastActivityAt: new Date(2026, 10, 5),
    lastUserMessageAt: new Date(2026, 10, 5),
  });
  const member = overviewAgent({ id: "member", status: "error" });
  const runner = overviewAgent({
    id: "runner",
    serverId: "vm",
    status: "running",
    labels: { "paseo.conversation.executor": "member" },
    lastActivityAt: new Date(2026, 10, 6, 12),
  });
  const group = {
    root: { serverId: "mac", agentId: root.id },
    members: [
      { serverId: "mac", agentId: root.id },
      { serverId: "mac", agentId: member.id, execution: { serverId: "vm", agentId: runner.id } },
    ],
  };
  const rows = buildHomeSessions(
    [root, member, runner, overviewAgent({ id: "independent", title: "Gaia" })],
    hosts,
    [group],
  );
  expect(rows).toHaveLength(2);
  const combined = rows.find((row) => row.agent.id === "captain")!;
  expect(combined.state).toBe("running");
  expect(combined.agent.title).toBe("Gaia");
  expect(combined.agent.lastActivityAt).toEqual(runner.lastActivityAt);
  expect(combined.agent.lastUserMessageAt).toEqual(root.lastUserMessageAt);
  runner.lastUserMessageAt = new Date(2026, 10, 6);
  expect(
    buildHomeSessions([root, member, runner], hosts, [group])[0]?.agent.lastUserMessageAt,
  ).toEqual(runner.lastUserMessageAt);
  expect(recentSessions(rows).map((row) => row.agent.id)).toContain("captain");
  expect(
    buildHomeSessions([root, member, { ...runner, status: "error" }], hosts, [group])[0]?.state,
  ).toBe("failed");
  expect(
    buildHomeSessions(
      [root, member, runner],
      [{ ...hosts[0]! }, { ...hosts[1]!, fresh: false }],
      [group],
    )[0]?.state,
  ).toBe("unknown");
});

it("requires every pane to finish and preserves independent sessions when a root is unavailable", () => {
  const hosts = [{ serverId: "mac", label: "Mac", connected: true, fresh: true }];
  const done = {
    status: "idle" as const,
    attentionReason: "finished" as const,
    requiresAttention: true,
  };
  const root = overviewAgent({ id: "captain", ...done });
  const child = overviewAgent({ id: "member", ...done });
  const group = {
    root: { serverId: "mac", agentId: root.id },
    members: [
      { serverId: "mac", agentId: root.id },
      { serverId: "mac", agentId: child.id },
    ],
  };
  expect(buildHomeSessions([root, child], hosts, [group])).toMatchObject([
    { agent: { id: "captain" }, state: "finished" },
  ]);
  expect(
    buildHomeSessions(
      [root, { ...child, attentionReason: null, requiresAttention: false }],
      hosts,
      [group],
    )[0]?.state,
  ).toBe("idle");
  expect(buildHomeSessions([child], hosts, [group])).toMatchObject([{ agent: { id: "member" } }]);
});

it("groups sorted sessions by local calendar dates across year and midnight boundaries", () => {
  const dates = [
    new Date(2026, 0, 1, 0, 1),
    new Date(2025, 11, 31, 23, 59),
    new Date(2025, 11, 31, 10),
    new Date(2025, 10, 30),
  ];
  const rows = [null, ...dates].map((lastUserMessageAt, i) => ({
    agent: overviewAgent({ id: String(i), lastUserMessageAt }),
    state: "idle" as const,
    active: false,
  }));
  const sections = groupSessionsByDate(recentSessions(rows));
  expect(sections.map((section) => section.data.map((row) => row.agent.id))).toEqual([
    ["1"],
    ["2", "3"],
    ["4"],
    ["0"],
  ]);
  expect(sections[0]?.key).toBe(dates[0]!.toDateString());
  expect(groupSessionsByDate([])).toEqual([]);
  expect(sections.at(-1)?.date).toBeNull();
  expect(rows).toHaveLength(5);
});
