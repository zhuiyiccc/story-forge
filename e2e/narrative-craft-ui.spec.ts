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

    // 1. RunConsole: toggle Phase 3 craft strategy controls & verify persistence
    await page.getByRole("button", { name: "自动创作" }).click();
    const bakeoffSelect = page.getByLabel("细纲双案竞优策略");
    const upgradeSelect = page.getByLabel("关键章执笔模型升级策略");
    await expect(bakeoffSelect).toBeVisible();
    await expect(upgradeSelect).toBeVisible();

    await bakeoffSelect.selectOption("always");
    await expect(page.getByText("已更新写作质量增强策略")).toBeVisible();
    await upgradeSelect.selectOption("auto_pro");
    await expect(page.getByText("已更新写作质量增强策略")).toBeVisible();

    // Restore back to defaults cleanly after verifying reload persistence
    await page.reload();
    await page.getByRole("heading", { name: "《雾港测试卷》" }).click();
    await page.getByRole("button", { name: "自动创作" }).click();
    await expect(page.getByLabel("细纲双案竞优策略")).toHaveValue("always");
    await expect(page.getByLabel("关键章执笔模型升级策略")).toHaveValue("auto_pro");
    await page.getByLabel("细纲双案竞优策略").selectOption("key_chapters");
    await page.getByLabel("关键章执笔模型升级策略").selectOption("explicit_route");

    // 2. BibleEditor -> Multi-Model Routing: enable & disable optional writerKeyChapter route
    await page.getByRole("button", { name: "设定大纲" }).click();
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
    await page.getByRole("button", { name: "设定与档案" }).click();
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
});
