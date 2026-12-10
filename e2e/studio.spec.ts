import { expect, test, type Page } from "@playwright/test";

function trackPageErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (err) => {
    errors.push(err.message);
  });
  return errors;
}

test.describe("书架与全局设置中心", () => {
  test("加载书架、打开模型与语音设置并试听保存 AI TTS 配置", async ({ page }) => {
    const errors = trackPageErrors(page);
    await page.goto("/");

    await expect(page.getByRole("heading", { name: "《雾港测试卷》" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "《星港回响》" })).toBeVisible();

    // Open Model & API Settings Modal
    await page.getByTitle(/配置模型厂商/).click();
    await expect(page.getByRole("heading", { name: "模型与 API 密钥中心" })).toBeVisible();

    // Switch through all 4 settings tabs
    await page.getByRole("button", { name: "新建小说默认模型" }).click();
    await page.getByRole("button", { name: "封面与插画生图" }).click();
    await page.getByRole("button", { name: "语音听书 TTS" }).click();

    await expect(page.getByText("AI 语音合成接口参数")).toBeVisible();

    // Select SiliconFlow TTS preset, enter test API key, preview voice & save
    await page.getByPlaceholder("sk-...").fill("sk-e2e-tts-test-key");

    const previewResponsePromise = page.waitForResponse(
      (res) => res.url().includes("/api/tts/synthesize") && res.request().method() === "POST",
    );
    await page.getByRole("button", { name: "试听当前音色" }).click();
    const previewRes = await previewResponsePromise;
    expect(previewRes.status()).toBe(200);
    expect(previewRes.headers()["content-type"]).toContain("audio/");
    await expect(page.getByText("试听合成成功")).toBeVisible();

    // Save TTS settings
    const savePromise = page.waitForResponse(
      (res) => res.url().includes("/api/settings/tts") && res.request().method() === "PUT",
    );
    await page.getByRole("button", { name: "保存语音配置" }).click();
    expect((await savePromise).status()).toBe(200);
    await expect(page.getByText("已保存 AI 语音听书配置")).toBeVisible();

    expect(errors).toEqual([]);
  });
});

test.describe("阅读器核心体验（目录折叠、主题字号、跨章检索、质检抽屉）", () => {
  test("桌面端目录可收起/展开、快捷键切换且刷新后保持状态", async ({ page }) => {
    const errors = trackPageErrors(page);
    await page.goto("/");

    await page.getByRole("heading", { name: "《雾港测试卷》" }).click();
    await expect(page.getByRole("heading", { name: "第1章 三箱轴承" })).toBeVisible();

    const sidebar = page.locator("#reader-toc-sidebar");
    await expect(sidebar).toHaveAttribute("aria-hidden", "false");
    const expandedBox = await sidebar.boundingBox();
    expect(expandedBox?.width ?? 0).toBeGreaterThan(240);

    // Collapse TOC via header button
    await page.getByRole("button", { name: "收起目录" }).click();
    await expect(sidebar).toHaveAttribute("aria-hidden", "true");
    await expect(page.getByRole("button", { name: "展开目录" })).toBeVisible();

    // Wait for 200ms CSS width transition to settle
    await expect
      .poll(async () => (await sidebar.boundingBox())?.width ?? 0)
      .toBeLessThan(2);

    // Verify persistence across page reload
    const savedToc = await page.evaluate(() => localStorage.getItem("sf_toc_open"));
    expect(savedToc).toBe("0");

    await page.reload();
    await page.getByRole("heading", { name: "《雾港测试卷》" }).click();
    await expect(page.getByRole("heading", { name: /第\d+章/ })).toBeVisible();
    await expect(sidebar).toHaveAttribute("aria-hidden", "true");
    await expect(page.getByRole("button", { name: "展开目录" })).toBeVisible();

    // Re-expand via toolbar button
    await page.getByRole("button", { name: "展开目录" }).click();
    await expect(sidebar).toHaveAttribute("aria-hidden", "false");
    await expect
      .poll(async () => (await sidebar.boundingBox())?.width ?? 0)
      .toBeGreaterThan(240);

    // Toggle via keyboard shortcut (Control+\)
    await page.keyboard.press("Control+\\");
    await expect(sidebar).toHaveAttribute("aria-hidden", "true");
    await page.keyboard.press("Control+\\");
    await expect(sidebar).toHaveAttribute("aria-hidden", "false");

    expect(errors).toEqual([]);
  });

  test("跨章检索高亮跳转、主题字号持久化与质检抽屉", async ({ page }) => {
    const errors = trackPageErrors(page);
    await page.goto("/");
    await page.getByRole("heading", { name: "《雾港测试卷》" }).click();
    await expect(page.getByRole("heading", { name: "第1章 三箱轴承" })).toBeVisible();

    // Theme & font size switching
    await page.getByTitle("护眼米黄").click();
    await page.getByRole("button", { name: "大", exact: true }).click();
    expect(await page.evaluate(() => localStorage.getItem("sf_theme"))).toBe("sepia");
    expect(await page.evaluate(() => localStorage.getItem("sf_font"))).toBe("lg");

    // Cross-chapter search -> jump to Chapter 3
    await page.getByTitle(/全书跨章检索/).click();
    const searchInput = page.getByPlaceholder(/全书正文中检索/);
    await expect(searchInput).toBeVisible();
    await searchInput.fill("翡翠航运秘钥");
    const hitButton = page.getByRole("button", { name: /第3章 暗账底单.*命中/ });
    await expect(hitButton).toBeVisible();
    await hitButton.click();

    await expect(page.getByRole("heading", { name: "第3章 暗账底单" })).toBeVisible();
    await expect(page.locator("article mark").first()).toContainText("翡翠航运秘钥");
    await page.getByRole("button", { name: "清除高亮" }).click();
    await expect(page.locator("article mark")).toHaveCount(0);

    // Inspector drawer toggle
    await page.getByRole("button", { name: "质检" }).click();
    await expect(page.getByRole("heading", { name: "本章质检与精修档案" })).toBeVisible();
    await expect(page.getByText("本章 L3 细纲节拍（3）")).toBeVisible();
    await page.getByRole("button", { name: "质检" }).click();
    await expect(page.getByRole("heading", { name: "本章质检与精修档案" })).toBeHidden();

    expect(errors).toEqual([]);
  });
});

test.describe("跨端阅读进度记忆与书架续读", () => {
  test("滚动自动记忆进度，跨设备（清空 localStorage）仍从书架精准续读并可回到章首", async ({
    page,
    browser,
  }) => {
    const errors = trackPageErrors(page);
    await page.goto("/");
    await page.getByRole("heading", { name: "《雾港测试卷》" }).click();
    await expect(page.getByRole("heading", { name: /第\d+章/ })).toBeVisible();

    // Navigate to Chapter 2 via TOC
    await page.locator("#reader-toc-sidebar").getByRole("button", { name: /第2章/ }).click();
    await expect(page.getByRole("heading", { name: "第2章 停电四十分钟" })).toBeVisible();

    // Wait for initial reader tracking settle window, then scroll down to ~55% of chapter
    await page.waitForTimeout(300);
    const saveProgressPromise = page.waitForResponse(
      (res) =>
        res.url().includes("/api/novels/e2e-harbor/reading-progress") &&
        res.request().method() === "PUT" &&
        res.status() === 200,
    );
    await page.evaluate(() => {
      const maxScroll = document.documentElement.scrollHeight - window.innerHeight;
      window.scrollTo({ top: Math.round(maxScroll * 0.55), behavior: "instant" });
    });
    const saveRes = await saveProgressPromise;
    const savedPayload = (await saveRes.json()) as {
      readingProgress: { chapterNumber: number; scrollPercent: number; paragraphIndex: number };
    };
    expect(savedPayload.readingProgress.chapterNumber).toBe(2);
    expect(savedPayload.readingProgress.scrollPercent).toBeGreaterThan(30);
    expect(savedPayload.readingProgress.paragraphIndex).toBeGreaterThan(4);

    // Return to bookshelf and verify continue-reading banner + card badge
    await page.getByTitle("返回书架").click();
    await expect(page.getByText("上次阅读")).toBeVisible();
    await expect(page.getByRole("button", { name: "继续阅读" })).toBeVisible();
    await expect(page.getByText(/读至第 2 章/)).toBeVisible();

    // Simulate a second device (fresh BrowserContext with completely empty localStorage!)
    const secondContext = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const secondPage = await secondContext.newPage();
    const secondErrors = trackPageErrors(secondPage);
    try {
      await secondPage.goto("/");
      await expect(secondPage.getByText("上次阅读")).toBeVisible();
      await secondPage.getByRole("button", { name: "继续阅读" }).click();

      // Should land directly on Chapter 2 and restore scroll position + toast
      await expect(secondPage.getByRole("heading", { name: "第2章 停电四十分钟" })).toBeVisible();
      await expect(secondPage.getByText(/已定位到上次阅读位置 · 第 2 章/)).toBeVisible();
      await expect
        .poll(async () => secondPage.evaluate(() => window.scrollY))
        .toBeGreaterThan(200);

      // Chapter 1 in TOC should show the read dot indicator
      await expect(
        secondPage.locator("#reader-toc-sidebar").getByTitle("已读").first(),
      ).toBeVisible();

      // Click "回到章首" scrolls smoothly back to top
      await secondPage.getByRole("button", { name: "回到章首" }).click();
      await expect
        .poll(async () => secondPage.evaluate(() => window.scrollY), { timeout: 5000 })
        .toBeLessThan(30);

      expect(secondErrors).toEqual([]);
    } finally {
      await secondContext.close();
    }

    expect(errors).toEqual([]);
  });
});

test.describe("AI 语音听书条交互", () => {
  test("启用 AI 语音播讲、切换音色、精确倍速 1.25x 且不报错", async ({ page }) => {
    const errors = trackPageErrors(page);

    // Ensure AI TTS has a configured key via API
    const saveRes = await page.request.put("/api/settings/tts", {
      data: {
        presetId: "siliconflow-tts",
        protocol: "openai",
        baseURL: "https://api.siliconflow.cn/v1",
        apiKeyEnv: "SILICONFLOW_API_KEY",
        model: "FunAudioLLM/CosyVoice2-0.5B",
        voice: "FunAudioLLM/CosyVoice2-0.5B:alex",
        apiKey: "sk-e2e-audio-key",
      },
    });
    expect(saveRes.status()).toBe(200);

    await page.goto("/");
    await page.getByRole("heading", { name: "《星港回响》" }).click();
    await expect(page.getByRole("heading", { name: "第1章 轨道信标" })).toBeVisible();

    // Open audiobook mode
    const synthPromise = page.waitForResponse(
      (res) => res.url().includes("/api/tts/synthesize") && res.request().method() === "POST",
    );
    await page.getByTitle(/AI 语音听书模式/).click();
    const synthRes = await synthPromise;
    expect(synthRes.status()).toBe(200);

    // Audio player bar is visible with AI engine active & readable AI voice dropdown
    await expect(page.getByText("听书模式已开启：点击正文任意段落即可从该段起播。")).toBeVisible();
    const voiceSelect = page.getByTitle("选择 AI 播讲音色");
    await expect(voiceSelect).toBeVisible();
    await expect(voiceSelect).toHaveValue("FunAudioLLM/CosyVoice2-0.5B:alex");

    // Verify 1.25x playback speed does NOT round to 1.3
    const rateSelect = page.getByTitle("朗读倍速");
    await rateSelect.selectOption("1.25");
    await expect(rateSelect).toHaveValue("1.25");

    // Switch AI voice inside player bar
    await voiceSelect.selectOption("FunAudioLLM/CosyVoice2-0.5B:claire");
    await expect(voiceSelect).toHaveValue("FunAudioLLM/CosyVoice2-0.5B:claire");

    // Open TTS settings directly from audio bar
    await page.getByTitle("配置 AI 语音接口与试听音色").click();
    await expect(page.getByText("AI 语音合成接口参数")).toBeVisible();
    await page.getByRole("button", { name: "关闭设置弹窗" }).click();

    // Close audio bar cleanly
    await page.getByTitle("关闭听书条").click();
    await expect(page.getByText("听书模式已开启：点击正文任意段落即可从该段起播。")).toBeHidden();

    expect(errors).toEqual([]);
  });
});

test.describe("多标签页切换与移动端响应式抽屉", () => {
  test("桌面端无报错切换全部 4 个工作台标签页", async ({ page }) => {
    const errors = trackPageErrors(page);
    await page.goto("/");
    await page.getByRole("heading", { name: "《雾港测试卷》" }).click();

    await page.getByRole("button", { name: "自动创作" }).click();
    await expect(page.getByText("导演指令", { exact: false }).first()).toBeVisible();

    await page.getByRole("button", { name: "设定大纲" }).click();
    await expect(page.getByText("世界观", { exact: false }).first()).toBeVisible();

    await page.getByRole("button", { name: "图谱与账本" }).click();
    await expect(page.getByText("陈砚", { exact: false }).first()).toBeVisible();

    await page.getByRole("button", { name: "阅读器" }).click();
    await expect(page.getByRole("heading", { name: /第\d+章/ })).toBeVisible();

    expect(errors).toEqual([]);
  });

  test("移动端视口显示底部导航与滑出式目录抽屉", async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page = await context.newPage();
    const errors = trackPageErrors(page);

    try {
      await page.goto("/");
      await page.getByRole("heading", { name: "《雾港测试卷》" }).click();
      await expect(page.getByRole("heading", { name: /第\d+章/ })).toBeVisible();

      // Desktop sidebar must be hidden on mobile
      await expect(page.locator("#reader-toc-sidebar")).toBeHidden();

      // Open mobile slide-over TOC drawer and jump to Chapter 3
      await page.getByRole("button", { name: "目录" }).click();
      await expect(page.getByText("目录（3 章）").last()).toBeVisible();
      await page.getByRole("button", { name: /第3章/ }).last().click();

      await expect(page.getByRole("heading", { name: "第3章 暗账底单" })).toBeVisible();
      expect(errors).toEqual([]);
    } finally {
      await context.close();
    }
  });

  test("PWA 清单包含 192/512 PNG 图标，Android 移动端可打开安装引导弹窗", async ({
    browser,
    request,
  }) => {
    // 1. Verify manifest & raster PNG icons required by Android Chrome WebAPK installability
    const manifestRes = await request.get("/manifest.webmanifest");
    expect(manifestRes.status()).toBe(200);
    const manifest = (await manifestRes.json()) as {
      display: string;
      icons: Array<{ src: string; sizes: string; type: string; purpose?: string }>;
    };
    expect(manifest.display).toBe("standalone");
    expect(
      manifest.icons.some(
        (i) => i.sizes === "192x192" && i.type === "image/png" && i.purpose === "any",
      ),
    ).toBe(true);
    expect(
      manifest.icons.some(
        (i) => i.sizes === "512x512" && i.type === "image/png" && i.purpose === "any",
      ),
    ).toBe(true);

    const icon192 = await request.get("/icon-192.png");
    expect(icon192.status()).toBe(200);
    expect(icon192.headers()["content-type"]).toContain("image/png");

    const icon512 = await request.get("/icon-512.png");
    expect(icon512.status()).toBe(200);
    expect(icon512.headers()["content-type"]).toContain("image/png");

    // 2. Verify mobile Android Chrome shows "安装 App" entry & Chrome LAN origin guide
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      userAgent:
        "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
    });
    const page = await context.newPage();
    const errors = trackPageErrors(page);
    try {
      await page.goto("/");
      const installBtn = page.getByRole("button", { name: "安装 App" });
      await expect(installBtn).toBeVisible();
      await installBtn.click();

      await expect(page.getByRole("heading", { name: "安装「墨工坊」到桌面" })).toBeVisible();
      await expect(
        page.getByText("chrome://flags/#unsafely-treat-insecure-origin-as-secure"),
      ).toBeVisible();

      await page.getByRole("button", { name: "关闭安装引导" }).click();
      await expect(page.getByRole("heading", { name: "安装「墨工坊」到桌面" })).toBeHidden();
      expect(errors).toEqual([]);
    } finally {
      await context.close();
    }
  });
});
