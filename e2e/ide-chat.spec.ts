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

  test("Phase 2: CodeMirror 6 编辑器、实时 0-Token 波浪线、⌘K 行内改写与正文内 Inline Diff 接受", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/");
    await page.getByRole("heading", { name: "雾港测试卷" }).click();

    // 1. Switch to editing mode -> CodeMirror 6 mounts with paragraph gutter
    await page.getByRole("button", { name: "手改" }).click();
    const cmWrapper = page.getByTestId("novel-codemirror-wrapper");
    await expect(cmWrapper).toBeVisible();
    await expect(cmWrapper.locator(".cm-editor")).toBeVisible();
    await expect(cmWrapper.locator(".cm-para-marker", { hasText: /^P1$/ })).toBeVisible();

    // 2. Type a Tier-1 cliché into editor -> debounced 0-token diagnostics render squiggly underline
    const cmContent = cmWrapper.locator(".cm-content");
    await cmContent.click();
    await page.keyboard.type("空气仿佛凝固了，众人不由得倒吸一口凉气。");
    await expect(cmWrapper.locator(".cm-lintRange").first()).toBeVisible({ timeout: 10000 });

    // 3. Trigger Cmd+K inline rewrite bar -> preview Inline Diff inside editor -> accept replacement
    await cmWrapper.getByRole("button", { name: /⌘K 行内改写/ }).click();
    const cmdKBar = page.getByTestId("cm-cmdk-bar");
    await expect(cmdKBar).toBeVisible();
    await cmdKBar.getByRole("button", { name: "压精去水" }).click();

    const cmdKWidget = cmWrapper.getByTestId("cm-inline-diff-cmdk_preview");
    await expect(cmdKWidget).toBeVisible({ timeout: 10000 });
    await expect(cmdKWidget).toContainText("【⌘K行内改写结果】");
    await cmdKWidget.getByRole("button", { name: "接受修改" }).click();
    await expect(cmContent).toContainText("【⌘K行内改写结果】");

    // 4. Ask AI Chat to propose an edit -> verify Inline Diff widget renders directly inside CodeMirror & accept in-editor
    const chatPanel = page.getByTestId("ide-chat-panel");
    const composer = chatPanel.locator("textarea");
    await composer.fill("润色第1章第一段，增加雾港压迫感");
    await chatPanel.getByRole("button", { name: "发送" }).click();

    const editorProposalWidget = cmWrapper.locator('[data-testid^="cm-inline-diff-prop_"]').first();
    await expect(editorProposalWidget).toBeVisible({ timeout: 15000 });
    await expect(editorProposalWidget).toContainText("IDE协同改写版");

    // Accept hunk directly inside CodeMirror editor!
    await editorProposalWidget.getByRole("button", { name: "接受此块" }).click();
    await expect(cmContent).toContainText("IDE协同改写版", { timeout: 10000 });
    await expect(chatPanel.getByText("已应用")).toBeVisible();
  });

  test("Phase 3: 光标 Tab 灰色续写 (Ghost Text)、斜杠命令 (/check /eval /continue) 与窄屏悬浮对话抽屉", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/");
    await page.getByRole("heading", { name: "雾港测试卷" }).click();

    // 1. CodeMirror Ghost Text completion + Tab accept
    await page.getByRole("button", { name: "手改" }).click();
    const cmWrapper = page.getByTestId("novel-codemirror-wrapper");
    const cmContent = cmWrapper.locator(".cm-content");
    await cmContent.click();
    await page.keyboard.press("End");

    await cmWrapper.getByRole("button", { name: /Tab 续写/ }).click();
    const ghostWidget = cmWrapper.getByTestId("cm-ghost-text");
    await expect(ghostWidget).toBeVisible({ timeout: 10000 });
    await expect(ghostWidget).toContainText("【Ghost续写联想】");

    await page.keyboard.press("Tab");
    await expect(ghostWidget).toHaveCount(0);
    await expect(cmContent).toContainText("【Ghost续写联想】");

    // 2. Slash commands in AI Chat Panel: /check, /eval, /continue
    const chatPanel = page.getByTestId("ide-chat-panel");
    const composer = chatPanel.locator("textarea");
    await composer.click();
    await composer.fill("/");
    const slashPopover = page.getByTestId("ide-slash-popover");
    await expect(slashPopover).toBeVisible();
    await slashPopover.getByRole("button", { name: /\/check/ }).click();
    await chatPanel.getByRole("button", { name: "发送" }).click();
    await expect(chatPanel.getByText(/第 1 章 0-Token 诊断结果/)).toBeVisible({ timeout: 10000 });

    await composer.fill("/eval");
    await chatPanel.getByRole("button", { name: "发送" }).click();
    await expect(chatPanel.getByText(/\/eval · 全书质量回归评估/)).toBeVisible({ timeout: 10000 });

    await composer.fill("/continue 写陈砚发现冷库暗格");
    await chatPanel.getByRole("button", { name: "发送" }).click();
    await expect(chatPanel.getByRole("button", { name: "追加到本章末尾" })).toBeVisible({
      timeout: 10000,
    });
    await chatPanel.getByRole("button", { name: "追加到本章末尾" }).click();
    await expect(chatPanel.getByText("已追加至本章末尾")).toBeVisible();

    // 3. Narrow mobile viewport floating AI Copilot FAB -> opens drawer
    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload();
    await page.getByRole("heading", { name: "雾港测试卷" }).click();
    const fab = page.getByTestId("mobile-ide-chat-fab");
    await expect(fab).toBeVisible();
    await fab.click();
    await expect(page.getByTestId("ide-chat-panel")).toBeVisible();
  });

  test("Phase 4: 章内查找替换 (⌘F/⌘H)、双栏分屏对照、专注模式与跨章联动改稿整批回滚", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/");
    await page.getByRole("heading", { name: "雾港测试卷" }).click();

    // Navigate to Chapter 2 so split view defaults to Chapter 1
    await page.locator("#reader-toc-sidebar").getByRole("button", { name: /第2章/ }).click();
    await expect(page.getByRole("heading", { name: /第2章 停电四十分钟/ })).toBeVisible();

    // 1. Open Split Reference Pane -> defaults to Chapter 1, can switch to Beats & World Bible
    await page.getByTestId("toolbar-split-btn").click();
    const splitPane = page.getByTestId("ide-split-pane");
    await expect(splitPane).toBeVisible();
    await expect(splitPane.getByRole("heading", { name: /第1章 三箱轴承/ })).toBeVisible();
    await splitPane.getByRole("button", { name: "细纲" }).click();
    await expect(splitPane.getByText(/Beat 1/)).toBeVisible();
    await splitPane.getByRole("button", { name: "世界观" }).click();
    await expect(splitPane.getByText(/冷链与精密器件/)).toBeVisible();
    await splitPane.getByRole("button", { name: "关闭分屏对照" }).click();
    await expect(splitPane).toHaveCount(0);

    // 2. CodeMirror 6 In-Chapter Find & Replace bar (replace all)
    await page.getByRole("button", { name: "手改" }).click();
    const cmWrapper = page.getByTestId("novel-codemirror-wrapper");
    await cmWrapper.getByRole("button", { name: /查找替换/ }).click();
    const findBar = page.getByTestId("cm-find-replace-bar");
    await expect(findBar).toBeVisible();
    await findBar.getByTestId("cm-find-input").fill("海风");
    await expect(findBar.getByTestId("cm-find-count")).not.toHaveText("0 结果");
    await findBar.getByRole("button", { name: "替换", exact: true }).click();
    await findBar.getByTestId("cm-replace-input").fill("咸涩北风");
    await findBar.getByRole("button", { name: /全部替换/ }).click();
    await expect(cmWrapper.locator(".cm-content")).toContainText("咸涩北风");
    await findBar.getByRole("button", { name: "关闭查找替换栏" }).click();
    await expect(findBar).toHaveCount(0);
    // Exit manual editing so we inspect prose updates cleanly below
    await page.getByRole("button", { name: "取消编辑" }).click();

    // 3. Focus Mode toggles both Left TOC & Right Dock off and restores them on exit
    await expect(page.getByTestId("ide-left-resizer")).toBeVisible();
    await expect(page.getByTestId("ide-right-resizer")).toBeVisible();
    await page.getByTestId("toolbar-focus-btn").click();
    await expect(page.getByTestId("ide-right-dock")).toHaveCount(0);
    await page.getByTestId("toolbar-focus-btn").click();
    await expect(page.getByTestId("ide-right-dock")).toBeVisible();

    // 4. Multi-chapter coordinated refactor in Agent mode -> batch apply & atomic undo
    const chatPanel = page.getByTestId("ide-chat-panel");
    await chatPanel.getByRole("button", { name: "Agent", exact: true }).click();
    const composer = chatPanel.locator("textarea");
    await composer.fill("请跨章统一润色第1章和第2章首段的雾港海风意象");
    await chatPanel.getByRole("button", { name: "发送" }).click();

    await expect(chatPanel.getByTestId("multi-chapter-proposal-list")).toBeVisible({
      timeout: 15000,
    });
    await expect(chatPanel.getByText(/跨章联动 · 2 章/)).toBeVisible();

    await chatPanel.getByRole("button", { name: /批量应用/ }).click();
    await expect(page.locator("article").getByText(/第2章第1段【跨章联动版】/)).toBeVisible({
      timeout: 10000,
    });
    await expect(page.getByText(/已批量应用跨章联动修改（共 2 章）/)).toBeVisible();

    // Atomic rollback restores both chapters
    await chatPanel.getByRole("button", { name: "撤销本次修改" }).click();
    await expect(page.getByText(/已整批撤销跨章联动修改（恢复 2 章/)).toBeVisible({
      timeout: 10000,
    });
    await expect(page.locator("article").getByText(/【跨章联动版】/)).toHaveCount(0);

    // Return shared fixture reading progress cleanly to Chapter 1 for downstream specs
    await page
      .locator("#reader-toc-sidebar")
      .getByRole("button", { name: /第1章\s*三箱轴承/ })
      .click();
    await expect(page.getByRole("heading", { name: /第1章 三箱轴承/ })).toBeVisible();
  });

  test("防丢稿与中文输入交互：IME 组合态 Enter 不误发、Option+← 不误切章、切页拦截与本地草稿自动恢复", async ({
    page,
  }) => {
    await page.goto("/");
    await page.getByRole("heading", { name: "《雾港测试卷》" }).click();

    // Jump to Chapter 2 so prevCh (Chapter 1) exists for testing Alt+ArrowLeft
    await page
      .locator("#reader-toc-sidebar")
      .getByRole("button", { name: /第2章/ })
      .click();
    await expect(page.getByRole("heading", { name: /第2章/ })).toBeVisible();

    // 1. IME composition Enter in ChatComposer must NOT submit the message
    const chatPanel = page.getByTestId("ide-chat-panel");
    const composer = chatPanel.locator("textarea");
    await composer.fill("正在用拼音输入半截句子");
    await composer.evaluate((el) => {
      const evt = new KeyboardEvent("keydown", {
        key: "Enter",
        code: "Enter",
        bubbles: true,
        cancelable: true,
        isComposing: true,
      });
      el.dispatchEvent(evt);
    });
    // Input text remains intact (not sent)
    await expect(composer).toHaveValue("正在用拼音输入半截句子");

    // 2. Alt+ArrowLeft (macOS Option+← word cursor movement) inside textarea must NOT switch to Chapter 1
    await composer.focus();
    await page.keyboard.press("Alt+ArrowLeft");
    await expect(page.getByRole("heading", { name: /第2章/ })).toBeVisible();
    await composer.fill("");

    // 3. Enter manual edit -> modify prose -> switching Studio tab prompts dirty guard -> cancel editing saves recoverable draft
    await page.getByRole("button", { name: "手改" }).click();
    const cmContent = page.getByTestId("novel-codemirror-wrapper").locator(".cm-content");
    await cmContent.click();
    await page.keyboard.type("【本地防丢自动暂存测试句】");
    await expect(cmContent).toContainText("【本地防丢自动暂存测试句】");

    // Alt+ArrowLeft inside CodeMirror also must NOT switch chapters
    await page.keyboard.press("Alt+ArrowLeft");
    await expect(cmContent).toContainText("【本地防丢自动暂存测试句】");

    // Attempting to switch to "自动创作" triggers in-app themed confirmation dialog; canceling keeps us in editor
    await page.getByRole("button", { name: "自动创作" }).click();
    const confirmDlg = page.getByTestId("app-confirm-dialog");
    await expect(confirmDlg).toBeVisible();
    await expect(confirmDlg).toContainText("未保存");
    await page.getByTestId("app-confirm-cancel").click();
    await expect(confirmDlg).toBeHidden();
    await expect(cmContent).toContainText("【本地防丢自动暂存测试句】");

    // Cancel editing -> prose reverts cleanly, while local draft remains recoverable on next edit
    await page.getByRole("button", { name: "取消编辑" }).click();
    await expect(page.locator("article")).not.toContainText("【本地防丢自动暂存测试句】");

    await page.getByRole("button", { name: "手改" }).click();
    const recoveryBanner = page.getByTestId("draft-recovery-banner");
    await expect(recoveryBanner).toBeVisible();
    await recoveryBanner.getByRole("button", { name: "恢复草稿" }).click();
    await expect(cmContent).toContainText("【本地防丢自动暂存测试句】");

    // Cancel again and explicitly discard draft so localStorage stays clean
    await page.getByRole("button", { name: "取消编辑" }).click();
    await page.getByRole("button", { name: "手改" }).click();
    await expect(recoveryBanner).toBeVisible();
    await recoveryBanner.getByRole("button", { name: "丢弃草稿" }).click();
    await expect(recoveryBanner).toHaveCount(0);
    await page.getByRole("button", { name: "取消编辑" }).click();

    // Restore reading progress to Chapter 1
    await page
      .locator("#reader-toc-sidebar")
      .getByRole("button", { name: /第1章\s*三箱轴承/ })
      .click();
    await expect(page.getByRole("heading", { name: /第1章 三箱轴承/ })).toBeVisible();
  });
});
