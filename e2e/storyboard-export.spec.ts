import { expect, test, type Page } from "@playwright/test";

function trackPageErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (err) => {
    errors.push(err.message);
  });
  return errors;
}

test.describe("出版导出（DOCX / 网文投稿）与剧情板 / 伏笔轴 / Eval 2.0", () => {
  test("阅读器目录提供 DOCX 与投稿 TXT 导出入口且接口返回有效出版格式", async ({
    page,
    request,
  }) => {
    const errors = trackPageErrors(page);
    await page.goto("/");
    await page.getByRole("heading", { name: "《雾港测试卷》" }).click();

    await expect(page.getByTestId("export-docx-link")).toBeVisible();
    await expect(page.getByTestId("export-webnovel-link")).toBeVisible();

    const docxHref = await page.getByTestId("export-docx-link").getAttribute("href");
    expect(docxHref).toContain("format=docx");
    const webnovelHref = await page.getByTestId("export-webnovel-link").getAttribute("href");
    expect(webnovelHref).toContain("format=webnovel");

    // Verify DOCX binary endpoint returns valid PK ZIP archive with OOXML content-type
    const docxRes = await request.get("/api/novels/e2e-harbor/export?format=docx");
    expect(docxRes.status()).toBe(200);
    expect(docxRes.headers()["content-type"]).toContain(
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    );
    const docxBody = await docxRes.body();
    expect(docxBody[0]).toBe(0x50);
    expect(docxBody[1]).toBe(0x4b);
    expect(docxBody.toString("utf8")).toContain("word/document.xml");

    // Verify Web-Novel submission TXT returns standard Chinese indentation
    const wnRes = await request.get("/api/novels/e2e-harbor/export?format=webnovel");
    expect(wnRes.status()).toBe(200);
    const wnText = await wnRes.text();
    expect(wnText).toContain("《雾港测试卷》");
    expect(wnText).toContain("　　");

    expect(errors).toEqual([]);
  });

  test("设定与档案 -> 剧情板与伏笔轴：分卷卡片、情绪筛选、伏笔时间轴与 Eval 2.0 体检", async ({
    page,
  }) => {
    const errors = trackPageErrors(page);
    await page.goto("/");
    await page.getByRole("heading", { name: "《雾港测试卷》" }).click();

    // Switch to 设定与档案 -> 剧情板与伏笔轴
    await page.getByRole("button", { name: "设定与档案" }).click();
    await page.getByTestId("memory-tab-storyboard").click();

    await expect(page.getByTestId("storyboard-view")).toBeVisible();
    await expect(page.getByTestId("storyboard-card-1")).toBeVisible();
    await expect(page.getByTestId("storyboard-card-2")).toBeVisible();
    await expect(page.getByTestId("storyboard-card-3")).toBeVisible();

    // Test emotionalBeat filter
    await page.getByTestId("beat-filter-payoff").click();
    await page.getByTestId("beat-filter-all").click();
    await expect(page.getByTestId("storyboard-card-1")).toBeVisible();

    // Verify Foreshadowing Lifecycle Timeline section
    await expect(page.getByTestId("foreshadowing-timeline-section")).toBeVisible();

    // Verify Eval 2.0 voice distinctiveness & presence panel loads
    await expect(page.getByTestId("eval2-panel")).toBeVisible();
    await expect(page.getByTestId("eval2-voice-score")).toBeVisible();

    // Click Chapter 1 card to jump back into Reader cleanly on Chapter 1
    await page.getByTestId("storyboard-card-1").click();
    await expect(page.getByRole("heading", { name: /第1章 三箱轴承/ })).toBeVisible();

    expect(errors).toEqual([]);
  });
});
