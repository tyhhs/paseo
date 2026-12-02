/** @vitest-environment jsdom */
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { WorkspaceTeam, TeamMember } from "@getpaseo/protocol/workspace-team";
import {
  WorkspaceTeamProvider,
  type WorkspaceTeamContextValue,
} from "@/screens/workspace/workspace-team-context";
import { ToastApiProvider } from "@/contexts/toast-api-context";
import { TeamMessageForwardButton, TeamMessageForwardProvider } from "./team-message-forward";
import { i18n } from "@/i18n/i18next";

beforeEach(async () => {
  vi.stubGlobal("React", React);
  await i18n.changeLanguage("en");
});
afterEach(cleanup);

function member(alias: string): TeamMember {
  return {
    id: crypto.randomUUID(),
    agentId: crypto.randomUUID(),
    serverId: "host",
    workspaceId: "project",
    provider: "codex",
    alias,
    role: "",
    skills: [],
  };
}
const sender = member("Captain");
const recipient = member("Reviewer");
const team: WorkspaceTeam = {
  version: 1,
  workspaceId: "project",
  revision: 0,
  status: "active",
  captainId: sender.id,
  members: [sender, recipient, member("Tester"), { ...member("Leaving"), removing: true }],
  tasks: [],
};
const text = "之前的结论\n\n**请复核** @Tester";
const createToast = () => ({ show: vi.fn(), error: vi.fn(), copied: vi.fn() });
const getContent = () => text;
function createTeamContext(
  execute: WorkspaceTeamContextValue["execute"],
): WorkspaceTeamContextValue {
  return {
    team,
    supportsGroups: true,
    ownerServerId: "host",
    workspaceId: "project",
    error: null,
    execute,
  };
}
function mount(execute: WorkspaceTeamContextValue["execute"], agentId = sender.agentId) {
  const toast = createToast();
  const context = createTeamContext(execute);
  render(
    <ToastApiProvider api={toast}>
      <WorkspaceTeamProvider value={context}>
        <TeamMessageForwardProvider serverId="host" agentId={agentId}>
          <TeamMessageForwardButton getContent={getContent} />
        </TeamMessageForwardProvider>
      </WorkspaceTeamProvider>
    </ToastApiProvider>,
  );
  return toast;
}
it("forwards the selected message verbatim to one teammate and reuses the request ID on retry", async () => {
  const execute = vi
    .fn<WorkspaceTeamContextValue["execute"]>()
    .mockResolvedValueOnce(team)
    .mockImplementation(async (action) => {
      if (action.kind !== "start_group") throw Error("Unexpected action");
      return {
        ...team,
        groups: [
          {
            id: action.groupId,
            mode: "broadcast",
            prompt: action.prompt,
            memberIds: action.memberIds,
            senderId: sender.id,
            captainId: sender.id,
            coordinatorTaskId: crypto.randomUUID(),
            status: "running",
            steps: [],
            createdAt: "",
            updatedAt: "",
            result: "",
            notification: "pending",
            notificationId: crypto.randomUUID(),
            retryIds: [],
          },
        ],
      };
    });
  const toast = mount(execute);
  fireEvent.click(screen.getByRole("button", { name: "Forward to teammate" }));
  expect(screen.queryByRole("button", { name: "@Captain" })).toBeNull();
  expect(screen.queryByRole("button", { name: "@Leaving" })).toBeNull();
  expect(execute).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "@Reviewer" }));
  await waitFor(() => expect(toast.error).toHaveBeenCalledOnce());
  fireEvent.click(screen.getByRole("button", { name: "@Reviewer" }));
  await waitFor(() => expect(toast.show).toHaveBeenCalledOnce());
  const first = execute.mock.calls[0]![0];
  expect(first).toMatchObject({
    kind: "start_group",
    mode: "addressed",
    senderId: sender.id,
    memberIds: [recipient.id],
    memberPrompts: { [recipient.id]: text },
    prompt: text,
  });
  expect(execute.mock.calls[1]![0]).toEqual(first);
  expect(screen.queryByRole("button", { name: "@Reviewer" })).toBeNull();
});
it("appends a multiline note only for the chosen recipient and allows edits after a failure", async () => {
  const execute = vi
    .fn<WorkspaceTeamContextValue["execute"]>()
    .mockRejectedValue(new Error("Offline"));
  const toast = mount(execute);
  fireEvent.click(screen.getByRole("button", { name: "Forward to teammate" }));
  const note = screen.getByRole("textbox", { name: "Add a note (optional)" });
  const send = screen.getByRole("button", { name: "@Reviewer" });
  const instruction = "请核对 @Tester 的结论\n列出差异";
  fireEvent.input(note, { target: { value: instruction } });
  fireEvent.click(send);
  await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));
  const prompt = text + "\n\nAdditional note\n" + instruction;
  const first = execute.mock.calls[0]![0];
  expect(first).toMatchObject({
    prompt,
    memberPrompts: { [recipient.id]: prompt },
    memberIds: [recipient.id],
  });
  expect((note as HTMLTextAreaElement).value).toBe(instruction);
  fireEvent.input(note, { target: { value: "只检查第二点" } });
  fireEvent.click(send);
  await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(2));
  const second = execute.mock.calls[1]![0];
  expect(second).toMatchObject({ prompt: text + "\n\nAdditional note\n只检查第二点" });
  if (first.kind !== "start_group" || second.kind !== "start_group")
    throw Error("Expected group requests");
  expect(second.groupId).not.toBe(first.groupId);
});

it("blocks oversized combined content and restores plain forwarding when the note is cleared", async () => {
  const execute = vi.fn<WorkspaceTeamContextValue["execute"]>().mockResolvedValue(team);
  const toast = mount(execute);
  fireEvent.click(screen.getByRole("button", { name: "Forward to teammate" }));
  const note = screen.getByRole("textbox");
  const send = screen.getByRole("button", { name: "@Reviewer" });
  fireEvent.input(note, { target: { value: "x".repeat(40_000 - text.length) } });
  expect(
    screen.getByText("The message and note together must fit within 40,000 characters."),
  ).toBeTruthy();
  fireEvent.click(send);
  expect(execute).not.toHaveBeenCalled();
  fireEvent.input(note, { target: { value: "  " } });
  fireEvent.click(send);
  await waitFor(() => expect(toast.error).toHaveBeenCalledOnce());
  expect(execute.mock.calls[0]![0]).toMatchObject({
    prompt: text,
    memberPrompts: { [recipient.id]: text },
  });
});
it("hides forwarding in conversations outside this team", () => {
  mount(vi.fn(), "independent-agent");
  expect(screen.queryByRole("button", { name: "Forward to teammate" })).toBeNull();
});
