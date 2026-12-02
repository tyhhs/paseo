import { expect, test } from "../support/fixtures";
import {
  closeDiagramFullscreen,
  closeDiagramFullscreenFromOutside,
  expectCompletedDiagram,
  expectFullscreenDiagram,
  expectFullscreenDiagramClosed,
  openDiagramFullscreen,
  requestDiagram,
  waitForDiagramTurnToComplete,
  zoomAndPanFullscreenDiagram,
} from "../support/helpers/diagram";
import { openAgentRoute, seedMockAgentWorkspace } from "../support/helpers/mock-agent";

const MERMAID_DIAGRAM = [
  "```mermaid",
  "flowchart LR",
  "  Start --> Middle",
  "  Middle --> Review",
  "  Review --> Ship",
  "```",
].join("\n");

test("opens a Mermaid diagram fullscreen and closes it again", async ({ page }) => {
  test.setTimeout(120_000);

  const agent = await seedMockAgentWorkspace({
    repoPrefix: "mermaid-fullscreen-",
    title: "Fullscreen Mermaid",
    featureValues: {
      mockStreamingAssistantResponse: MERMAID_DIAGRAM,
      mockStreamingAssistantIntervalMs: 10,
    },
  });
  try {
    await test.step("Open the conversation and wait for the rendered diagram", async () => {
      await openAgentRoute(page, agent);
      await requestDiagram(agent);
      await waitForDiagramTurnToComplete(agent);
      await expectCompletedDiagram(page, ["Start", "Ship"]);
    });

    await test.step("The toolbar opens the diagram fullscreen", async () => {
      await openDiagramFullscreen(page);
      await expectFullscreenDiagram(page, ["Start", "Review", "Ship"]);
    });

    await test.step("The fullscreen diagram zooms with the wheel and pans by dragging", async () => {
      await zoomAndPanFullscreenDiagram(page);
    });

    await test.step("The close action returns to the conversation", async () => {
      await closeDiagramFullscreen(page);
      await expectFullscreenDiagramClosed(page);
      await expectCompletedDiagram(page, ["Start", "Ship"]);
    });

    await test.step("Escape closes the fullscreen diagram", async () => {
      await openDiagramFullscreen(page);
      await expectFullscreenDiagram(page, ["Start", "Ship"]);
      await page.keyboard.press("Escape");
      await expectFullscreenDiagramClosed(page);
    });

    await test.step("Clicking outside the diagram closes the fullscreen viewer", async () => {
      await openDiagramFullscreen(page);
      await expectFullscreenDiagram(page, ["Start", "Ship"]);
      await closeDiagramFullscreenFromOutside(page);
      await expectFullscreenDiagramClosed(page);
    });
  } finally {
    await agent.cleanup();
  }
});

const readScrollTop = (el: Element) => el.scrollTop;

test.describe("mobile inline diagrams", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test("swiping on a tall diagram scrolls the conversation in both directions", async ({
    page,
  }) => {
    const diagram = [
      "```mermaid",
      "flowchart TD",
      Array.from({ length: 20 }, (_, i) => `N${i}`).join(" --> "),
      "```",
    ].join("\n");
    const agent = await seedMockAgentWorkspace({
      repoPrefix: "mermaid-touch-scroll-",
      title: "Tall diagram",
      featureValues: { mockAssistantResponses: [diagram] },
    });
    try {
      await openAgentRoute(page, agent);
      await requestDiagram(agent);
      await waitForDiagramTurnToComplete(agent);
      await expectCompletedDiagram(page, ["N0", "N19"]);
      const canvas = page.getByTestId("mermaid-viewport-canvas");
      const timeline = page.getByTestId("agent-chat-scroll");
      const cdp = await page.context().newCDPSession(page);
      for (const direction of [1, -1]) {
        await canvas.evaluate((el) => el.scrollIntoView({ block: "center" }));
        const { x, y } = await canvas.evaluate((el) => {
          const r = el.getBoundingClientRect();
          return { x: r.left + r.width / 2, y: innerHeight / 2 };
        });
        expect(
          await canvas.evaluate(
            (el, point) => el.contains(document.elementFromPoint(point.x, point.y)),
            { x, y },
          ),
        ).toBe(true);
        const before = await timeline.evaluate(readScrollTop);
        await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
        for (let step = 1; step <= 6; step++) {
          await cdp.send("Input.dispatchTouchEvent", {
            type: "touchMove",
            touchPoints: [{ x, y: y + direction * 16 * step }],
          });
        }
        await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
        await expect
          .poll(async () => (before - (await timeline.evaluate(readScrollTop))) * direction)
          .toBeGreaterThan(24);
      }
    } finally {
      await agent.cleanup();
    }
  });
});
