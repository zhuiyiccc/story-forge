import { expect, test, type Page } from "@playwright/test";

function trackPageErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (err) => {
    errors.push(err.message);
  });
  return errors;
}

test.describe("写作质量增强（Phase 1–4）UI 全链路接入", () => {
  test("控制台双案竞优与关键章路由开关、多模型路由关键章专属槽位及读者核心期待清单均可保存生效", async ({
    page,
  }) => {
    const errors = trackPageErrors(page);
    await page.goto("/");
    await page.getByRole("heading", { name: "《雾港测试卷》" }).click();

    // 1. RunConsole: toggle autonomy level & Phase 3 craft strategy controls & verify persistence
    await page.getByRole("button", { name: "自动创作" }).click();
    const autonomySelect = page.getByLabel("创作自动驾驶分级");
    const bakeoffSelect = page.getByLabel("细纲双案竞优策略");
    const upgradeSelect = page.getByLabel("关键章执笔模型升级策略");
    await expect(autonomySelect).toBeVisible();
    await expect(autonomySelect).toHaveValue("director_key_chapters");
    await expect(bakeoffSelect).toBeVisible();
    await expect(upgradeSelect).toBeVisible();

    await autonomySelect.selectOption("director_every_chapter");
    await expect(page.getByText("已更新写作控制与质量增强策略")).toBeVisible();
    await bakeoffSelect.selectOption("always");
    await expect(page.getByText("已更新写作控制与质量增强策略")).toBeVisible();
    await upgradeSelect.selectOption("auto_pro");
    await expect(page.getByText("已更新写作控制与质量增强策略")).toBeVisible();

    // Restore back to defaults cleanly after verifying reload persistence
    await page.reload();
    await page.getByRole("heading", { name: "《雾港测试卷》" }).click();
    await page.getByRole("button", { name: "自动创作" }).click();
    await expect(page.getByLabel("创作自动驾驶分级")).toHaveValue("director_every_chapter");
    await expect(page.getByLabel("细纲双案竞优策略")).toHaveValue("always");
    await expect(page.getByLabel("关键章执笔模型升级策略")).toHaveValue("auto_pro");
    await page.getByLabel("创作自动驾驶分级").selectOption("director_key_chapters");
    await page.getByLabel("细纲双案竞优策略").selectOption("key_chapters");
    await page.getByLabel("关键章执笔模型升级策略").selectOption("explicit_route");

    // 2. BibleEditor -> Multi-Model Routing: enable & disable optional writerKeyChapter route
    await page.getByRole("button", { name: "蓝本大纲" }).click();
    await page.getByRole("button", { name: "多模型路由" }).click();
    await expect(page.getByText("★ Writer（关键章专属 · 可选）")).toBeVisible();
    await page.getByRole("button", { name: "启用关键章专属模型" }).click();
    await expect(page.getByLabel("关键章专属模型名")).toBeVisible();
    await page.getByRole("button", { name: "保存修改" }).click();
    await expect(page.getByText("已通过 Zod 校验并原子写入本地仓库文件")).toBeVisible();

    await page.getByRole("button", { name: "停用专属路由" }).click();
    await page.getByRole("button", { name: "保存修改" }).click();
    await expect(page.getByText("已通过 Zod 校验并原子写入本地仓库文件")).toBeVisible();

    // 3. Memory -> World Ledger: add a Reader Promise, save, and verify it surfaces in Briefing
    await page.getByRole("button", { name: "记忆档案" }).click();
    await page.getByRole("button", { name: /活世界/ }).click();
    await expect(page.getByText(/读者核心期待清单/)).toBeVisible();
    await page.getByRole("button", { name: "新增读者期待" }).click();

    const promiseInput = page.getByPlaceholder("用一句大白话写清读者此刻最想看到发生的事...");
    await expect(promiseInput.last()).toBeVisible();
    await promiseInput.last().fill("揭开第四箱失踪轴承背后的真正主使");
    await page.getByRole("button", { name: "保存世界态势" }).click();
    await expect(page.getByText("已保存活世界与势力格局")).toBeVisible();

    // Switch back to Briefing tab and confirm active reader promise is displayed
    await page.getByRole("button", { name: /态势总览/ }).click();
    await expect(page.getByText("揭开第四箱失踪轴承背后的真正主使")).toBeVisible();

    expect(errors).toEqual([]);
  });

  test("鼠标悬停在书架与阅读器图标按钮上会即时显示中文名称气泡", async ({ page }) => {
    const errors = trackPageErrors(page);
    await page.goto("/");

    // 1. Hover bookshelf icon button ("刷新书架") -> instant global tooltip appears
    await page.getByRole("button", { name: "刷新书架" }).hover();
    const tooltip = page.getByTestId("global-tooltip");
    await expect(tooltip).toBeVisible();
    await expect(tooltip).toContainText("刷新书架");

    // 2. Open book and hover ReaderToolbar icon buttons
    await page.getByRole("heading", { name: "《雾港测试卷》" }).click();
    await page.getByTestId("toolbar-more-btn").hover();
    await expect(tooltip).toBeVisible();
    await expect(tooltip).toContainText("更多工具");

    await page.getByTestId("toolbar-split-btn").hover();
    await expect(tooltip).toBeVisible();
    await expect(tooltip).toContainText("分屏对照");

    expect(errors).toEqual([]);
  });

  test("暗黑主题根变量同步、听书条非透明玻璃底、右侧三合一面板与编辑态吸顶保存按钮", async ({
    page,
  }) => {
    const errors = trackPageErrors(page);
    await page.goto("/");
    await page.getByRole("heading", { name: "《雾港测试卷》" }).click();
    await expect(page.getByRole("heading", { name: /第\d+章/ })).toBeVisible();

    // 1. Switch to dark mode -> html root dataset syncs to dark
    await page.getByTestId("toolbar-appearance-btn").click();
    await page.getByTestId("reader-appearance-popover").getByTitle("夜间暗黑").click();
    await page.keyboard.press("Escape");
    expect(await page.evaluate(() => document.documentElement.dataset.studioTheme)).toBe("dark");

    // 2. Open Audio bar in dark mode -> verify compiled non-transparent glass background
    const audioBtn = page.getByRole("button", { name: "听书" });
    if (await audioBtn.isVisible()) {
      await audioBtn.click();
      const audioBar = page.getByTestId("reader-audio-bar");
      await expect(audioBar).toBeVisible();
      const bg = await audioBar.evaluate((el) => getComputedStyle(el).backgroundColor);
      expect(bg).not.toBe("rgba(0, 0, 0, 0)");
      expect(bg).not.toBe("transparent");
      await audioBar.getByTitle("关闭听书条").click();
    }

    // 3. Unified right dock: inspector opens inside ide-right-dock (no dual right sidebar),
    // and WriterStateSidebar does not nest a second <aside>
    await page.getByRole("button", { name: "质检" }).click();
    const rightDock = page.getByTestId("ide-right-dock");
    await expect(rightDock).toBeVisible();
    await expect(rightDock.getByRole("heading", { name: "本章质检与精修档案" })).toBeVisible();

    await rightDock.getByRole("button", { name: "实时态势" }).click();
    const statePanel = page.getByTestId("writer-state-sidebar");
    await expect(statePanel).toBeVisible();
    expect(await statePanel.locator("aside").count()).toBe(0);

    // 4. Editing mode surfaces sticky Save button right inside ReaderToolbar
    await page.getByRole("button", { name: "手改" }).click();
    const saveBtn = page.getByTestId("toolbar-save-btn");
    await expect(saveBtn).toBeVisible();
    await page.getByRole("button", { name: "取消编辑" }).click();

    // 5. Global 3-theme propagation: dark theme persists across 自动创作 / 蓝本大纲 / 记忆档案 / 书架
    await page.getByRole("button", { name: "自动创作" }).click();
    expect(await page.evaluate(() => document.documentElement.dataset.studioTheme)).toBe("dark");
    await page.getByRole("button", { name: "蓝本大纲" }).click();
    expect(await page.evaluate(() => document.documentElement.dataset.studioTheme)).toBe("dark");
    await page.getByRole("button", { name: "记忆档案" }).click();
    expect(await page.evaluate(() => document.documentElement.dataset.studioTheme)).toBe("dark");

    // Return to Bookshelf -> dark theme persists & bookshelf theme toggle cycles dark -> light
    await page.getByTitle("返回书架").click();
    expect(await page.evaluate(() => document.documentElement.dataset.studioTheme)).toBe("dark");
    await page.getByTestId("bookshelf-theme-toggle").click();
    expect(await page.evaluate(() => document.documentElement.dataset.studioTheme)).toBe("light");

    // 6. Bookshelf no-cover card has single heading (no duplicate title) + direct "继续创作" entry
    const harborHeadings = page.getByRole("heading", { name: "《雾港测试卷》" });
    await expect(harborHeadings).toHaveCount(1);
    const continueCreateBtn = page.getByRole("button", { name: "继续创作" }).first();
    await expect(continueCreateBtn).toBeVisible();
    await continueCreateBtn.click();
    await expect(page.getByRole("heading", { name: "全自动创作控制台" })).toBeVisible();

    expect(errors).toEqual([]);
  });

  test("统一 ModalShell 无障碍弹窗焦点管理与图表/关系图键盘交互及多通道编码", async ({
    page,
  }) => {
    const errors = trackPageErrors(page);
    await page.goto("/");

    // 1. Open ModelSettingsModal -> verify role="dialog" + aria-modal="true" + focus inside + Esc focus restoration
    const triggerBtn = page.getByRole("button", { name: /模型与 API|配置模型 API Key/ }).first();
    await triggerBtn.focus();
    await triggerBtn.click();

    const dialog = page.getByRole("dialog", { name: "模型、API 与语音设置" });
    await expect(dialog).toBeVisible();
    await expect(dialog).toHaveAttribute("aria-modal", "true");
    await page.keyboard.press("Tab");
    const focusInsideDialog = await dialog.evaluate((el) => el.contains(document.activeElement));
    expect(focusInsideDialog).toBe(true);

    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(triggerBtn).toBeFocused();

    // 2. Open book -> Memory Ledger -> Quality Dashboard: verify multi-channel dash patterns + keyboard chapter jump
    await page.getByRole("heading", { name: "《雾港测试卷》" }).click();
    await page.getByRole("button", { name: "记忆档案" }).click();
    await page.getByRole("button", { name: /质量仪表盘/ }).click();

    const trendChart = page.getByTestId("quality-trend-chart");
    await expect(trendChart).toBeVisible();
    expect(await trendChart.locator('path[stroke-dasharray="6 3"]').count()).toBeGreaterThan(0);
    expect(await trendChart.locator('path[stroke-dasharray="2.5 2.5"]').count()).toBeGreaterThan(0);

    const firstDataPoint = trendChart.locator('circle[role="button"][tabindex="0"]').first();
    await expect(firstDataPoint).toBeVisible();
    await firstDataPoint.focus();
    await page.keyboard.press("Enter");
    // Pressing Enter on a chart data point jumps straight to Reader view
    await expect(page.getByRole("heading", { name: /第\d+章/ })).toBeVisible();

    // 3. Relationship Graph: verify keyboard focusable character nodes & selection toggle
    await page.getByRole("button", { name: "记忆档案" }).click();
    await page.getByRole("button", { name: /关系图谱/ }).click();

    const graphSvg = page.getByTestId("relationship-graph-svg");
    await expect(graphSvg).toBeVisible();
    const graphNodes = graphSvg.locator('g[role="button"][tabindex="0"]');
    const nodeCount = await graphNodes.count();
    expect(nodeCount).toBeGreaterThan(0);

    if (nodeCount > 1) {
      const targetLabel = await graphSvg
        .locator('g[role="button"][aria-pressed="false"]')
        .first()
        .getAttribute("aria-label");
      expect(targetLabel).toBeTruthy();
      const targetNode = graphSvg.locator(`g[role="button"][aria-label="${targetLabel}"]`);
      await targetNode.focus();
      await page.keyboard.press("Enter");
      await expect(targetNode).toHaveAttribute("aria-pressed", "true");
    }

    expect(errors).toEqual([]);
  });
});
