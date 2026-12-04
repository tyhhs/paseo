import path from "node:path";
import { seedModelProvider } from "../support/helpers/agent-profiles";
import { expect, test } from "../support/fixtures";
import { submitMessage } from "../support/helpers/composer";
import { gotoWorkspace } from "../support/helpers/launcher";
import { projectEquivalenceViewKey } from "../support/helpers/project-view-key";
import { seedWorkspace } from "../support/helpers/seed-client";
import { createAgentTabFromMenu } from "../support/helpers/workspace-tabs";

for (const entry of ["tab", "conversation", "right", "down"] as const) {
  test(`${entry} waits for a model before starting the agent`, async ({ page }) => {
    const ws = await seedWorkspace({ repoPrefix: "draft-model-" });
    const provider = "draft-picker-test";
    const model = "pi-profile-model";
    const seeded = await seedModelProvider({
      id: provider,
      label: "Draft picker test",
      extends: "pi",
      command: [process.execPath, path.resolve("e2e/fixtures/fake-pi-rpc.mjs")],
      models: [{ id: model, label: "Selected model", description: "Pane launch test" }],
    });
    const split = entry === "right" || entry === "down";
    try {
      const captain = await ws.client.createAgent({
        provider: "mock",
        cwd: ws.workspaceDirectory,
        workspaceId: ws.workspaceId,
        title: "Captain",
        model: "ten-second-stream",
        modeId: "load-test",
      });
      const created = async () =>
        (await ws.client.fetchAgents({ scope: "active" })).entries
          .filter(({ agent }) => agent.id !== captain.id && agent.cwd === ws.workspaceDirectory)
          .map(({ agent }) => [agent.provider, agent.model]);
      await gotoWorkspace(page, ws.workspaceId);
      await expect(page.getByTestId(`workspace-tab-agent_${captain.id}`).first()).toBeVisible();
      if (split) {
        await page.getByTestId("workspace-split-pane-menu").first().click();
        await page.getByTestId(`workspace-split-pane-${entry}`).click();
      } else if (entry === "tab") {
        await createAgentTabFromMenu(page, false);
      } else {
        const key = projectEquivalenceViewKey(ws.projectKey);
        await page.getByTestId(`sidebar-project-row-${key}`).first().hover();
        await page.getByTestId(`sidebar-project-kebab-${key}`).first().click();
        await page.getByTestId(`sidebar-project-menu-new-conversation-${key}`).click();
      }
      const picker = page.getByTestId("workspace-draft-model-picker").filter({ visible: true });
      await picker.getByTestId(`model-provider-${provider}`).click();
      expect(await created()).toEqual([]);
      await picker.getByTestId(`model-row-${provider}-${model}`).click();
      await expect(picker).toHaveCount(0);
      if (!split) await submitMessage(page, "Use the selected model");
      await expect.poll(created, { timeout: 30_000 }).toEqual([[provider, model]]);
    } finally {
      await seeded.restore();
      await ws.cleanup();
    }
  });
}
