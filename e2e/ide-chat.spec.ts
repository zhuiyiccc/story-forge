import { expect, test } from "@playwright/test";

test.describe("Novel IDE 三栏写作器与 AI 协同对话闭环", () => {
  test("三栏 IDE 布局、多标签打开设定文档、@引用对话、提案 Diff 审批与检查点撤销", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/");

    // Open seeded fixture book
    await page.getByRole("heading", { name: "雾港测试卷" }).click();

    // 1. Verify 3-pane IDE layout: left project docs, center multi-tab bar & diagnostics bar, right AI chat dock
    await expect(page.getByTestId("ide-project-docs")).toBeVisible();
    await expect(page.getByTestId("ide-workspace-tabs")).toBeVisible();
    await expect(page.getByTestId("ide-diagnostics-bar")).toBeVisible();
    await expect(page.getByTestId("ide-right-dock")).toBeVisible();
    await expect(page.getByTestId("ide-chat-panel")).toBeVisible();

    // 2. Open world.md from left project docs as a workspace tab, then switch back to Chapter 1
    await page.getByTestId("ide-project-docs").getByRole("button", { name: /world\.md/ }).click();
    await expect(page.getByRole("heading", { name: /world\.md · 世界观设定/ })).toBeVisible();
    await page
      .getByTestId("ide-workspace-tabs")
      .getByRole("button", { name: "第1章 三箱轴承", exact: true })
      .click();
    await expect(page.getByRole("heading", { name: /第1章 三箱轴承/ })).toBeVisible();

    // 3. Use @ mention popover in AI chat panel to attach Chapter 1 context
    const chatPanel = page.getByTestId("ide-chat-panel");
    const composer = chatPanel.locator("textarea");
    await composer.click();
    await composer.fill("@第1章");
    await expect(page.getByTestId("ide-mention-popover")).toBeVisible();
    await page
      .getByTestId("ide-mention-popover")
      .getByRole("button", { name: /第1章 三箱轴承/ })
      .click();
    await expect(chatPanel.getByText("@第1章 三箱轴承")).toBeVisible();

    // 4. Send edit request -> triggers tool calling & pending Diff proposal card
    await composer.fill("请帮我润色第1章首段，增强海风和夜雾压迫感");
    await chatPanel.getByRole("button", { name: "发送" }).click();

    // Verify tool trace + assistant summary + pending proposal card appear
    await expect(chatPanel.getByText("IDE 协同润色第 1 章首段氛围")).toBeVisible({
      timeout: 15000,
    });
    await expect(chatPanel.getByText("待审批")).toBeVisible();

    // 5. Approve & apply proposal -> chapter prose updates immediately
    await chatPanel.getByRole("button", { name: "审批并应用" }).click();
    await expect(page.locator("article").getByText(/IDE协同改写版/)).toBeVisible({
      timeout: 10000,
    });
    await expect(chatPanel.getByText("已应用")).toBeVisible();

    // 6. Undo via checkpoint restore -> chapter prose rolls back cleanly
    await chatPanel.getByRole("button", { name: "撤销本次修改" }).click();
    await expect(page.getByText(/已从检查点撤销上次 AI 修改/)).toBeVisible({ timeout: 10000 });
    await expect(page.locator("article").getByText(/IDE协同改写版/)).toHaveCount(0);
  });
});
