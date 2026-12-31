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

    // Switch through all 4 settings tabs & verify independent Writer model tier
    await page.getByRole("button", { name: "新建小说默认模型" }).click();
    await expect(page.getByText("正文执笔 / 共创续写档（Writer · AI 续写）")).toBeVisible();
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
    await page.getByRole("button", { name: "关闭设置弹窗" }).click();

    // Open Create Novel 3-step wizard and verify Step 1 + Skip-to-Step-3 path
    await page.getByRole("button", { name: "新建" }).click();
    await expect(page.getByRole("heading", { name: "新建中长篇小说项目" })).toBeVisible();
    await expect(page.getByRole("button", { name: "生成 3 个不同类别的大纲方案" })).toBeVisible();
    await page.getByRole("button", { name: "跳过构思，直接填书名与设定" }).click();
    await expect(page.getByText(/强剧情高追读（推荐）/)).toBeVisible();
    await expect(page.getByText("正文执笔档（Writer · AI 续写）")).toBeVisible();
    await expect(page.getByRole("button", { name: "创建并自动初始化蓝本" })).toBeVisible();
    await page.getByRole("button", { name: "关闭新建弹窗" }).click();

    expect(errors).toEqual([]);
  });

  test("三步新建向导：输入大概方向 → 挑选并微调多类别大纲 → 确认配置", async ({ page }) => {
    const errors = trackPageErrors(page);

    await page.route("**/api/novels/proposals", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          proposals: [
            {
              id: "p1",
              angleLabel: "西幻领主权谋争霸",
              suggestedTitle: "碎冠纪元",
              suggestedGenre: "西幻权谋群像",
              recommendedNarrativeMode: "engaging_plot",
              hookPitch: "破落边境男爵获得“令誓言反噬”的神赐，在诸侯混战中反客为主。",
              worldFlavor: "三大帝国裂解为十余个武装领地，神明不降临却频频投放异能。",
              protagonistSetup: "边境次子卡斯帕主动伪装求降，趁领主内斗夺取要塞军权。",
              conflictAndRevealStrategy: "前期写城池博弈与超凡对决，中后期从败者异变中侧面揭晓代价。",
              openingThreeChapters: [
                "第1章：雪夜税官携圣骑士逼债，主角反用契约异能夺下军械库",
                "第2章：邻居子爵连夜围城，主角亮出缴获弩炮反杀先锋",
                "第3章：异端审判官亲临核查，主角借刀将祸水引向敌对公爵",
              ],
              volumeArcs: ["第一卷：铁棘边境立威", "第二卷：公国议会翻盘"],
              toneKeywords: ["冷硬", "群像", "权谋反杀"],
            },
            {
              id: "p2",
              angleLabel: "快节奏佣兵狩猎逆袭",
              suggestedTitle: "疯神掷骰",
              suggestedGenre: "高燃西幻冒险",
              recommendedNarrativeMode: "high_payoff",
              hookPitch: "无名断臂铁匠捡到能窃取他人异能一炷香的烙印，专猎傲慢神眷贵族。",
              worldFlavor: "神赐者横行霸道的自由邦联，赏金工会与地下猎团明争暗斗。",
              protagonistSetup: "底层打铁少年雷恩以猎杀失控神眷者为生，每战都主动设局反杀。",
              conflictAndRevealStrategy: "前十章主打干脆利落的以弱胜强，中段借老猎人遗骸揭露神明选民真相。",
              openingThreeChapters: [
                "第1章：贵族神眷者屠坊抢铁，主角借熔炉陷阱反夺其雷霆烙印",
                "第2章：赏金榜悬赏翻倍，主角单枪匹马反杀追捕小队",
                "第3章：黑市拍卖行截胡神赐遗物，反手坑杀幕后大领主",
              ],
              volumeArcs: ["第一卷：熔炉猎神者", "第二卷：自由城喋血"],
              toneKeywords: ["高燃", "反杀", "快节奏"],
            },
            {
              id: "p3",
              angleLabel: "克制悬疑神谕调查",
              suggestedTitle: "灰铎秘录",
              suggestedGenre: "西幻暗黑悬疑",
              recommendedNarrativeMode: "literary_suspense",
              hookPitch: "流亡修道院验尸官发现所有神赐异能都暗藏同一份残缺星图。",
              worldFlavor: "瘟疫与教派分裂笼罩的旧大陆，诸王暗中争夺异能者的尸骸。",
              protagonistSetup: "冷静的法医修士以调查连环神眷失踪案切入，直面教廷密使。",
              conflictAndRevealStrategy: "逐案正面破局抓凶手，神明投放能力的深层图谋随卷末拼图浮出水面。",
              openingThreeChapters: [
                "第1章：钟楼坠亡的骑士体内长出银叶，主角当场拆穿伪造遗嘱",
                "第2章：密使灭口反被主角借地窖机关困住，逼出幕后委托人",
                "第3章：验尸记录指向王都主教，主角携证物踏上逆行之路",
              ],
              volumeArcs: ["第一卷：银叶坠落之夜", "第二卷：王都断罪堂"],
              toneKeywords: ["悬疑", "推理", "暗黑史诗"],
            },
          ],
          usage: {
            promptTokens: 500,
            completionTokens: 800,
            totalTokens: 1300,
            cacheHitTokens: 0,
            cacheMissTokens: 500,
            estimatedCostUsd: 0.001,
            calls: 1,
          },
        }),
      });
    });

    await page.goto("/");
    await page.getByRole("button", { name: "新建" }).click();

    // Step 1: Enter rough idea, pick 1000-chapter epic preset, and generate 3 category proposals
    await expect(page.getByText("第 1 步：只需说出你想要的大概方向")).toBeVisible();
    await page
      .locator("#wizard-idea-input")
      .fill("西幻乱世大陆，神明不亲自下场但随机赐予各色人超凡能力，世界越乱越好");
    await expect(page.getByRole("button", { name: /超长篇 · 500 章/ })).toBeVisible();
    await page.getByRole("button", { name: /百万字连载 · 1000 章/ }).click();
    await page.getByRole("button", { name: "生成 3 个不同类别的大纲方案" }).click();

    // Step 2: Verify 3 distinct proposal cards, switch to card 2, tweak inline
    await expect(page.getByText("第 2 步：对比 3 种不同风味与切入点的大纲")).toBeVisible();
    await expect(page.getByText("《碎冠纪元》")).toBeVisible();
    await expect(page.getByText("《疯神掷骰》")).toBeVisible();
    await expect(page.getByText("《灰铎秘录》")).toBeVisible();

    await page.getByRole("button", { name: /快节奏佣兵狩猎逆袭/ }).click();
    await expect(page.getByText("微调已选大纲：「快节奏佣兵狩猎逆袭」")).toBeVisible();

    // Tweak suggested book title in Step 2 inline editor
    const titleInputStep2 = page.getByLabel("拟定书名");
    await expect(titleInputStep2).toHaveValue("疯神掷骰");
    await titleInputStep2.fill("掷骰猎神");

    await page.getByRole("button", { name: "下一步：确认配置与模型" }).click();

    // Step 3: Verify proposal summary banner, synced title, 1000 chapters & ongoing serial mode
    await expect(page.getByText("第 3 步：确认书名、叙事节奏与模型配置")).toBeVisible();
    await expect(page.getByText("已锁定大纲方案 · 「快节奏佣兵狩猎逆袭」")).toBeVisible();
    await expect(page.locator('input[placeholder="例如：碎冠纪元"]')).toHaveValue("掷骰猎神");
    await expect(page.getByText("预计总章 (3–2000)")).toBeVisible();
    await expect(page.getByRole("button", { name: "按选定大纲初始化蓝本" })).toBeVisible();

    // Verify jumping back to Step 2 preserves tweaks
    await page.getByRole("button", { name: "回去微调大纲" }).click();
    await expect(page.getByText("微调已选大纲：「快节奏佣兵狩猎逆袭」")).toBeVisible();

    await page.getByRole("button", { name: "关闭新建弹窗" }).click();
    expect(errors).toEqual([]);
  });

  test("超长篇扩展：控制台动态扩容至 1000 章 & 设定档案编辑活世界与永驻硬事实", async ({ page }) => {
    const errors = trackPageErrors(page);
    await page.goto("/");

    await page.getByRole("heading", { name: "《雾港测试卷》" }).click();
    await page.getByRole("button", { name: "章节创作" }).click();

    // Open Extend panel and extend novel target chapters dynamically
    await page.getByRole("button", { name: "追加新卷 / 扩容" }).click();
    await expect(page.getByText("动态扩容 / 滚动篇章规划（最高支持 2000 章）")).toBeVisible();

    const extendPromise = page.waitForResponse(
      (res) => res.url().includes("/api/novels/e2e-harbor/extend") && res.request().method() === "POST",
    );
    await page.getByRole("button", { name: /\+3 卷/ }).click();
    expect((await extendPromise).status()).toBe(200);
    await expect(page.getByText(/篇幅已更新/)).toBeVisible();

    // Open Memory -> Living World & Saga tab, edit stage & save
    await page.getByRole("button", { name: "记忆档案" }).click();
    await page.getByRole("button", { name: /活世界与篇章/ }).click();
    await expect(page.getByText(/活世界与势力格局/)).toBeVisible();
    await page.getByPlaceholder("例如：北境裂谷 → 帝都议会").fill("雾港三号码头 → 省港总署");
    const saveLedgerPromise = page.waitForResponse(
      (res) => res.url().includes("/api/novels/e2e-harbor/world-ledger") && res.request().method() === "PUT",
    );
    await page.getByRole("button", { name: "保存世界态势" }).click();
    expect((await saveLedgerPromise).status()).toBe(200);
    await expect(page.getByText("已保存活世界与势力格局")).toBeVisible();

    // Verify Pinned Canonical Fact creation
    await page.getByRole("button", { name: /硬事实档案/ }).click();
    await page.getByPlaceholder(/手动补充一条硬事实/).fill("三号码头冷库密钥每逢朔夜重置");
    await page.getByLabel("永驻铁律").check();
    await page.getByRole("button", { name: "记录硬事实" }).click();
    await expect(page.getByText("永驻铁律（永不挤出上下文）")).toBeVisible();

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
    await expect(page.getByRole("heading", { name: /第\d+章/ })).toBeVisible();

    // Theme, font size, width & leading switching via Appearance Popover (Aa)
    await page.getByTestId("toolbar-appearance-btn").click();
    const appearancePopover = page.getByTestId("reader-appearance-popover");
    await expect(appearancePopover).toBeVisible();
    await appearancePopover.getByTitle("护眼米黄").click();
    await appearancePopover.getByRole("button", { name: "大", exact: true }).click();
    await appearancePopover.getByRole("button", { name: "宽幅", exact: true }).click();
    await appearancePopover.getByRole("button", { name: "宽松", exact: true }).click();
    expect(await page.evaluate(() => localStorage.getItem("sf_theme"))).toBe("sepia");
    expect(await page.evaluate(() => localStorage.getItem("sf_font"))).toBe("lg");
    expect(await page.evaluate(() => localStorage.getItem("sf_width"))).toBe("wide");
    expect(await page.evaluate(() => localStorage.getItem("sf_leading"))).toBe("relaxed");
    await expect(page.locator("[data-studio-theme='sepia']")).toBeVisible();
    // Close appearance popover
    await page.keyboard.press("Escape");
    await expect(appearancePopover).toBeHidden();

    // Cross-chapter search -> verify 2-char Chinese body-only term ("塔吊") hits via hybrid FTS5, then jump to Chapter 3
    await page.getByTitle(/全书跨章检索/).click();
    const searchInput = page.getByPlaceholder(/全书正文中检索/);
    await expect(searchInput).toBeVisible();
    await searchInput.fill("塔吊");
    await expect(page.getByRole("button", { name: /第1章 三箱轴承/ })).toBeVisible();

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

    await page.getByRole("button", { name: "章节创作" }).click();
    await expect(page.getByRole("heading", { name: "边写边选创作台" })).toBeVisible();
    await expect(page.getByText("对后面章节的要求", { exact: false }).first()).toBeVisible();

    await page.getByRole("button", { name: "蓝本大纲" }).click();
    await page.getByRole("button", { name: "文风规范" }).click();
    const modeSelect = page.locator("select").filter({ hasText: "强剧情高追读" }).first();
    await modeSelect.selectOption("high_payoff");
    const reshapePromise = page.waitForResponse(
      (res) =>
        res.url().includes("/api/novels/e2e-harbor/style/reshape-guide") &&
        res.request().method() === "POST",
    );
    await page.getByRole("button", { name: "按所选模式一键重塑手册" }).click();
    expect((await reshapePromise).status()).toBe(200);
    await expect(page.getByText(/已按「.*」一键重塑《文风手册》并同步切换本书创作模式/)).toBeVisible();
    await page.getByRole("button", { name: "世界观 Bible" }).click();
    await expect(page.getByText("世界观", { exact: false }).first()).toBeVisible();
    await page.getByRole("button", { name: "文风规范" }).click();
    await expect(page.locator("textarea").first()).toHaveValue(/high_payoff重塑版/);

    await page.getByRole("button", { name: "记忆档案" }).click();
    await expect(page.getByRole("heading", { name: /作家态势总览/ })).toBeVisible();
    await expect(page.locator("span, p, h3").filter({ hasText: "陈砚" }).first()).toBeVisible();

    // RelationshipGraph: click name-keyed relationship ("→ 邵家栋") in inspector and verify selection switches
    await page.getByRole("button", { name: "关系图谱" }).click();
    await expect(page.getByText("→ 邵家栋")).toBeVisible();
    await page.getByText("→ 邵家栋").click();
    await expect(page.getByText("拖延理赔调查直到货船离港")).toBeVisible();

    await page.getByRole("button", { name: "阅读写作" }).click();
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

      // Open mobile slide-over TOC drawer again -> open project doc world.md and verify drawer closes
      await page.getByRole("button", { name: "目录" }).click();
      await expect(page.getByRole("button", { name: "world.md · 世界观" })).toBeVisible();
      await page.getByRole("button", { name: "world.md · 世界观" }).click();
      await expect(page.getByRole("button", { name: "关闭目录抽屉" })).toHaveCount(0);
      await expect(page.getByRole("heading", { name: "world.md · 世界观设定" })).toBeVisible();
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

    const swScriptRes = await request.get("/sw.js");
    expect(swScriptRes.status()).toBe(200);
    const swScriptText = await swScriptRes.text();
    expect(swScriptText).toContain("/assets/");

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

  test("阅读器从 0 章空状态动态变为 1 章时不触发 React Hooks 崩溃，且局域网扫码弹窗支持安全开关与动态配对码", async ({
    page,
  }) => {
    const errors = trackPageErrors(page);

    // 1. Test LAN Sharing toggle + QR data URI + 6-digit pairing code rotation in QrPairingModal
    await page.goto("/");
    await page.getByTitle(/手机 \/ 平板扫码直连局域网追更/).click();
    await expect(page.getByText("仅本机安全模式（127.0.0.1）")).toBeVisible();

    await page.getByRole("button", { name: "开启局域网手机追更" }).click();
    await expect(page.getByText("局域网共享已开启（扫码/PIN 鉴权保护中）")).toBeVisible();
    await expect(page.getByAltText("局域网扫码配对二维码")).toBeVisible();
    const codeLocator = page.locator("code").filter({ hasText: /^\d{6}$/ });
    await expect(codeLocator).toBeVisible();
    const firstCode = await codeLocator.textContent();

    await page.getByRole("button", { name: "重置配对码" }).click();
    await expect(codeLocator).toBeVisible();
    expect(firstCode).toMatch(/^\d{6}$/);

    await page.getByRole("button", { name: "关闭共享" }).click();
    await expect(page.getByText("仅本机安全模式（127.0.0.1）")).toBeVisible();
    await page
      .locator("div.fixed")
      .filter({ hasText: "手机 / 平板扫码直连追更" })
      .locator("button")
      .first()
      .click();

    // 2. Regression test for P0-3: ReaderView mounted with 0 chapters -> transitions live to 1 chapter without Hooks error
    let firstOverviewFetch = true;
    await page.route("**/api/novels/e2e-starlight", async (route) => {
      const realResponse = await route.fetch();
      const json = (await realResponse.json()) as Record<string, unknown>;
      if (firstOverviewFetch) {
        firstOverviewFetch = false;
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            ...json,
            chapters: [],
            runState: {
              ...(json.runState as Record<string, unknown>),
              completedChapters: 0,
            },
          }),
        });
        return;
      }
      await route.fulfill({ response: realResponse });
    });

    await page.route("**/api/novels/e2e-starlight/stream", async (route) => {
      const ssePayload = [
        `event: snapshot\ndata: ${JSON.stringify({ job: null })}\n\n`,
        `event: engine\ndata: ${JSON.stringify({
          seq: 1,
          jobId: "job-e2e-hook-test",
          timestamp: new Date().toISOString(),
          event: {
            type: "chapter_committed",
            chapterNumber: 1,
            title: "轨道信标",
            wordCount: 1500,
            finalScore: 92,
          },
        })}\n\n`,
      ].join("");
      await new Promise((r) => setTimeout(r, 150));
      await route.fulfill({
        status: 200,
        headers: {
          "Content-Type": "text/event-stream",
          "Cache-Control": "no-cache",
        },
        body: ssePayload,
      });
    });

    await page.getByRole("heading", { name: "《星港回响》" }).click();
    await expect(page.getByText("《星港回响》尚未生成章节")).toBeVisible();
    await expect(page.getByTestId("prewrite-review-card")).toBeVisible();
    await expect(page.getByText("开写前 30 秒核对 · 把控全书语感与初始人设")).toBeVisible();

    // SSE chapter_committed arrives ~150ms later while ReaderView stays mounted -> transitions 0 -> 1 chapter without Hooks error!
    await expect(page.getByRole("heading", { name: "第1章 轨道信标" })).toBeVisible();

    await page.unroute("**/api/novels/e2e-starlight/stream");
    await page.unroute("**/api/novels/e2e-starlight");
    expect(errors).toEqual([]);
  });

  test("PWA 离线追更：一键离线缓存整书 → 断网读取书架与多章正文 + 本地搜索 → 重连自动同步阅读进度", async ({
    page,
    request,
  }) => {
    const errors = trackPageErrors(page);

    // Reset server reading progress to Ch 1 first
    await request.put("/api/novels/e2e-harbor/reading-progress", {
      data: { chapterNumber: 1, chapterTitle: "三箱轴承", scrollPercent: 0, paragraphIndex: 0 },
    });

    await page.goto("/");
    const harborCard = page.locator("article.group").filter({ hasText: "《雾港测试卷》" }).first();
    await expect(harborCard).toBeVisible();

    // 1. Trigger one-click offline cache on bookshelf card
    await harborCard.getByRole("button", { name: "缓存离线" }).click();
    await expect(harborCard.getByText("已离线 3/3 章")).toBeVisible();

    // 2. Simulate host unreachable / phone leaving home LAN
    await page.route("**/api/**", (route) => route.abort("failed"));

    // Trigger refresh while offline -> should switch cleanly to offline bookshelf from IndexedDB
    await page.getByTitle("刷新书架").click();
    await expect(page.getByText("离线追更模式")).toBeVisible();
    await expect(page.getByRole("heading", { name: "《雾港测试卷》" })).toBeVisible();

    // 3. Open cached book completely offline & navigate Ch 1 -> Ch 2 -> Ch 3 from IndexedDB
    await page.getByRole("heading", { name: "《雾港测试卷》" }).click();
    await expect(page.getByText("离线追更模式（只读）")).toBeVisible();
    await expect(page.getByText("离线副本")).toBeVisible();
    await expect(page.getByRole("heading", { name: "第1章 三箱轴承" })).toBeVisible();

    // Switch to Chapter 3 offline
    await page.locator("#reader-toc-sidebar").getByRole("button", { name: /第3章/ }).click();
    await expect(page.getByRole("heading", { name: "第3章 暗账底单" })).toBeVisible();
    await expect(page.getByText("离线副本")).toBeVisible();

    // Local offline search (Cmd+K / button) still works from IndexedDB
    await page.getByTitle(/全书跨章检索/).click();
    await page.getByPlaceholder(/全书正文中检索/).fill("轴承");
    await expect(page.getByText(/第1章/).last()).toBeVisible();
    await page.keyboard.press("Escape");

    // Non-reader tabs show read-only offline guard
    await page.getByRole("button", { name: "章节创作" }).click();
    await expect(page.getByText("离线模式下仅支持阅读已缓存章节")).toBeVisible();
    await page.getByRole("button", { name: "回到离线阅读器" }).click();
    await expect(page.getByRole("heading", { name: "第3章 暗账底单" })).toBeVisible();

    // 4. Restore LAN connectivity & click Reconnect -> queued Ch 3 reading progress syncs to server!
    await page.unroute("**/api/**");
    await page.getByRole("button", { name: "重连同步" }).click();
    await expect(page.getByText("离线追更模式（只读）")).toBeHidden();

    // Verify server received the offline Ch 3 reading progress
    await expect
      .poll(async () => {
        const res = await request.get("/api/novels/e2e-harbor/reading-progress");
        const data = (await res.json()) as { readingProgress: { chapterNumber: number } | null };
        return data.readingProgress?.chapterNumber ?? 0;
      })
      .toBe(3);

    expect(errors).toEqual([]);
  });

  test("样章文风克隆、多角色分声线 AI 听书配音配置与自动化质量 Eval 接口", async ({
    page,
    request,
  }) => {
    const errors = trackPageErrors(page);

    await page.goto("/");
    await page.getByRole("heading", { name: "《雾港测试卷》" }).click();
    await expect(page.getByRole("heading", { name: /第\d+章/ })).toBeVisible();

    // 1. Multi-Voice Audiobook Casting inside Reader Audio Bar
    await page.getByTitle(/AI 语音听书模式/).click();
    await page.getByRole("button", { name: /多角色配音|多人配音/ }).click();
    await expect(page.getByRole("heading", { name: /多角色分声线 AI 听书/ })).toBeVisible();
    await page.getByRole("button", { name: "按性别/定位一键自动配角" }).click();

    const saveCastPromise = page.waitForResponse(
      (res) => res.url().includes("/api/novels/e2e-harbor/voice-cast") && res.request().method() === "PUT",
    );
    await page.getByRole("button", { name: "保存配音方案" }).click();
    expect((await saveCastPromise).status()).toBe(200);
    await expect(page.getByRole("button", { name: "多人配音·开" })).toBeVisible();
    await page.getByTitle("关闭听书条").click();

    // 2. Style Reference Cloning inside Bible -> 样章克隆
    await page.getByRole("button", { name: "蓝本大纲" }).click();
    await page.getByRole("button", { name: "样章克隆" }).click();
    await expect(page.getByText("样章文风克隆（Style Reference · 学神不抄形）")).toBeVisible();

    await page.getByPlaceholder(/样章标签/).fill("冷峻港味样段");
    await page
      .getByPlaceholder(/粘贴 100–1500 字/)
      .fill(
        "海雾沉沉压过防波堤，铁链在潮湿风里碰出钝响。陈砚合上手里的旧箱单，目光扫过三号泊位斑驳的漆号。“封条是昨晚动过的。”他声音不高，却让仓管员当场僵住了半边肩膀。",
      );
    await page.getByRole("button", { name: "添加到样章库" }).click();
    await expect(page.getByText("冷峻港味样段")).toBeVisible();

    const analyzePromise = page.waitForResponse(
      (res) =>
        res.url().includes("/api/novels/e2e-harbor/style-reference/analyze") &&
        res.request().method() === "POST",
    );
    await page.getByRole("button", { name: "0-Token 快速提炼指纹" }).click();
    expect((await analyzePromise).status()).toBe(200);
    await expect(page.getByText(/当前生效文风指纹/)).toBeVisible();

    // 3. Automated Quality Eval API reflects enabled style reference & chapter metrics
    const evalRes = await request.get("/api/novels/e2e-harbor/eval");
    expect(evalRes.status()).toBe(200);
    const evalData = (await evalRes.json()) as {
      report: { chaptersEvaluated: number; consistency: { styleReferenceEnabled: boolean } };
      markdown: string;
    };
    expect(evalData.report.chaptersEvaluated).toBe(3);
    expect(evalData.report.consistency.styleReferenceEnabled).toBe(true);
    expect(evalData.markdown).toContain("雾港测试卷");

    expect(errors).toEqual([]);
  });

  test("创作台实时写作直播流（SSE Token Streaming）与阅读器段落 AI 局部精修替换闭环", async ({
    page,
    request,
  }) => {
    const errors = trackPageErrors(page);

    // 1. Live Token Streaming Preview in RunConsoleView via SSE stream
    const now = new Date().toISOString();
    await page.route("**/api/novels/e2e-starlight/stream", async (route) => {
      const ssePayload = [
        `event: snapshot\ndata: ${JSON.stringify({
          job: {
            jobId: "job-stream-e2e",
            slug: "e2e-starlight",
            kind: "run",
            status: "running",
            startedAt: now,
            targetChapters: 1,
            stopRequested: false,
            livePreview: {
              chapterNumber: 2,
              stage: "DRAFT",
              label: "第 2 章《暗潮星图》初稿撰稿中",
              text: "舷窗外漂浮着碎裂的太阳能帆板，告警灯把走廊染成暗红。",
              charCount: 26,
              streaming: true,
              updatedAt: now,
            },
          },
        })}\n\n`,
        `event: engine\ndata: ${JSON.stringify({
          seq: 1,
          jobId: "job-stream-e2e",
          timestamp: now,
          event: { type: "stage_started", chapterNumber: 2, stage: "DRAFT", attempt: 1 },
        })}\n\n`,
        `event: engine\ndata: ${JSON.stringify({
          seq: 2,
          jobId: "job-stream-e2e",
          timestamp: now,
          event: {
            type: "text_stream_delta",
            chapterNumber: 2,
            stage: "DRAFT",
            delta: "\n\n舰长伸手按住颤抖的操舵杆，声音低得几乎听不见。",
            accumulatedChars: 49,
          },
        })}\n\n`,
      ].join("");

      await route.fulfill({
        status: 200,
        headers: {
          "Content-Type": "text/event-stream",
          "Cache-Control": "no-cache",
        },
        body: ssePayload,
      });
    });

    await page.goto("/");
    await page.getByRole("heading", { name: "《星港回响》" }).click();
    await page.getByRole("button", { name: "章节创作" }).click();

    const previewCard = page.getByTestId("live-stream-preview");
    await expect(previewCard).toBeVisible();
    await expect(previewCard.getByText("实时写作直播")).toBeVisible();
    await expect(previewCard.getByText("正在写稿")).toBeVisible();
    await expect(previewCard.getByText("49 字")).toBeVisible();
    await expect(previewCard.getByText(/舷窗外漂浮着碎裂的太阳能帆板/)).toBeVisible();
    await expect(previewCard.getByText(/舰长伸手按住颤抖的操舵杆/)).toBeVisible();

    await page.unroute("**/api/novels/e2e-starlight/stream");

    // 2. Reader Inline AI Co-Writing on 《雾港测试卷》
    await request.put("/api/novels/e2e-harbor/reading-progress", {
      data: { chapterNumber: 1, chapterTitle: "三箱轴承", scrollPercent: 0, paragraphIndex: 0 },
    });

    await page.route("**/api/novels/e2e-harbor/chapters/1/inline-rewrite", async (route) => {
      const reqBody = route.request().postDataJSON() as { selectedText: string; action: string };
      const chRes = await request.get("/api/novels/e2e-harbor/chapters/1");
      const chData = (await chRes.json()) as { body: string };
      const start = chData.body.indexOf(reqBody.selectedText);
      const rewritten =
        "潮湿的海风裹着铁锈味贴着水泥地面扫过，走廊尽头那盏白炽灯嗡嗡发黄。陈砚把硬皮笔记本摊在膝头，指腹按住装卸工换班记录上那道突兀的蓝笔改痕。";
      const previewFullBody =
        start >= 0
          ? chData.body.slice(0, start) + rewritten + chData.body.slice(start + reqBody.selectedText.length)
          : `${rewritten}\n\n${chData.body}`;
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          ok: true,
          chapterNumber: 1,
          action: reqBody.action,
          originalText: reqBody.selectedText,
          rewrittenText: rewritten,
          startOffset: Math.max(0, start),
          endOffset: Math.max(0, start) + reqBody.selectedText.length,
          wordCountBefore: reqBody.selectedText.length,
          wordCountAfter: rewritten.length,
          previewFullBody,
        }),
      });
    });

    await page.goto("/");
    await page.getByRole("heading", { name: "《雾港测试卷》" }).click();
    await expect(page.getByRole("heading", { name: "第1章 三箱轴承" })).toBeVisible();

    // Trigger inline rewrite on paragraph 1
    const firstParaBtn = page.getByRole("button", { name: "局部精修第1段" });
    await firstParaBtn.click({ force: true });
    await expect(page.getByRole("dialog", { name: "AI 局部精修" })).toBeVisible();

    await page.getByRole("button", { name: /扩写细节/ }).click();
    await expect(page.getByText(/AI 改写建议/)).toBeVisible();
    await expect(
      page.locator("textarea").filter({ hasText: /指腹按住装卸工换班记录/ }),
    ).toBeVisible();

    const savePromise = page.waitForResponse(
      (res) => res.url().includes("/api/novels/e2e-harbor/chapters/1") && res.request().method() === "PUT",
    );
    await page.getByRole("button", { name: "应用替换并质检" }).click();
    expect((await savePromise).status()).toBe(200);

    await expect(page.getByText(/已完成 AI 局部精修替换/)).toBeVisible();
    await expect(page.getByText(/指腹按住装卸工换班记录上那道突兀的蓝笔改痕/)).toBeVisible();
    await expect(page.getByTitle(/查看本章精修 \/ 修改前后的逐字 Diff 对比/)).toBeVisible();

    await page.unroute("**/api/novels/e2e-harbor/chapters/1/inline-rewrite");
    expect(errors).toEqual([]);
  });

  test("作家态势总览（势力/物品流转/全档案编辑）与透明 AI 上下文编排工作台", async ({ page }) => {
    const errors = trackPageErrors(page);
    await page.goto("/");

    // Jump directly into Writer Briefing from the bookshelf card shortcut
    const harborCard = page
      .locator("article.group")
      .filter({ has: page.getByRole("heading", { name: "《雾港测试卷》" }) });
    await harborCard.getByRole("button", { name: "态势总览" }).click();

    await expect(page.getByRole("heading", { name: /作家态势总览/ })).toBeVisible();
    await expect(page.getByText(/全书物品与资产归属总表/)).toBeVisible();

    // Register a new item for a character right on the Item Custody Board
    await page.getByPlaceholder(/登记新物品/).fill("三号冷库备用密匙");
    const saveCharPromise = page.waitForResponse(
      (res) => res.url().includes("/api/novels/e2e-harbor/characters") && res.request().method() === "PUT",
    );
    await page.getByRole("button", { name: "登记物品" }).click();
    expect((await saveCharPromise).status()).toBe(200);
    await expect(page.getByText("三号冷库备用密匙").first()).toBeVisible();

    // Switch to World Ledger & add a Region + Numeric Resource
    await page.getByRole("button", { name: /活世界与篇章/ }).click();
    await page.getByRole("button", { name: "新增地域" }).click();
    await page.getByRole("button", { name: "新增数值资源" }).click();
    const saveLedgerPromise = page.waitForResponse(
      (res) => res.url().includes("/api/novels/e2e-harbor/world-ledger") && res.request().method() === "PUT",
    );
    await page.getByRole("button", { name: "保存世界态势" }).click();
    expect((await saveLedgerPromise).status()).toBe(200);

    // Switch to Foreshadowing tab & add a new foreshadowing item
    await page.getByRole("button", { name: /伏笔追踪/ }).click();
    await page.getByPlaceholder(/伏笔核心内容/).fill("第四箱轴承的真正收货方身份");
    const saveFsPromise = page.waitForResponse(
      (res) => res.url().includes("/api/novels/e2e-harbor/foreshadowing") && res.request().method() === "PUT",
    );
    await page.getByRole("button", { name: "登记伏笔" }).click();
    expect((await saveFsPromise).status()).toBe(200);
    await expect(page.getByText("第四箱轴承的真正收货方身份").first()).toBeVisible();

    // Switch to Transparent AI Context Workbench, customize pin & save
    await page.getByRole("button", { name: "AI 上下文" }).click();
    await expect(page.getByText(/透明 AI 上下文工作台/)).toBeVisible();
    await expect(page.getByText("已有内容（AI 看到的当前世界与前情）")).toBeVisible();
    await expect(page.getByText("接下来剧情（大纲、细纲与导演指令）")).toBeVisible();

    await page
      .getByPlaceholder(/注意主角在第1章已经把三号冷库底单备份/)
      .fill("本章不要遗漏三号冷库备用密匙的来历。");
    const savePinPromise = page.waitForResponse(
      (res) => res.url().includes("/api/novels/e2e-harbor/context-pin") && res.request().method() === "PUT",
    );
    await page.getByRole("button", { name: "保存上下文配置" }).click();
    expect((await savePinPromise).status()).toBe(200);
    await expect(page.getByText(/已保存 AI 上下文编排配置/)).toBeVisible();

    // Test triggering "从已有正文汇总现状" (mocked 202 response so no external LLM is needed)
    await page.getByRole("button", { name: "态势总览" }).click();
    await page.route("**/api/novels/e2e-harbor/ingest-state", async (route) => {
      await route.fulfill({
        status: 202,
        contentType: "application/json",
        body: JSON.stringify({
          job: {
            jobId: "ingest-e2e-1",
            slug: "e2e-harbor",
            kind: "ingest",
            status: "running",
            startedAt: new Date().toISOString(),
            targetChapters: 3,
            stopRequested: false,
          },
        }),
      });
    });
    await page.getByRole("button", { name: "从已有正文汇总现状" }).click();
    await page.getByRole("button", { name: "开始汇总已有正文" }).click();
    await expect(page.getByText(/已启动「已有正文汇总建档」任务/)).toBeVisible();
    await page.unroute("**/api/novels/e2e-harbor/ingest-state");

    expect(errors).toEqual([]);
  });

  test("作家双栏写作台：新建手写第 4 章 + 右侧态势速查栏 + AI 带上下文续写", async ({ page }) => {
    const errors = trackPageErrors(page);

    await page.route("**/api/novels/e2e-harbor/chapters/4/continue", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          ok: true,
          chapterNumber: 4,
          mode: "paragraph",
          continuation:
            "陈砚反手扣开便携强光手电，光柱穿过铁门缝隙，照见地上那枚半截翡翠航运铅封。",
          wordCount: 38,
          contextTokensEstimate: 1450,
          usedExistingSummary: {
            factionsCount: 2,
            charactersCount: 2,
            factsCount: 1,
            summariesCount: 3,
          },
        }),
      });
    });

    await page.goto("/");
    await page.getByRole("heading", { name: "《雾港测试卷》" }).click();
    await expect(page.getByRole("heading", { name: /第\d+章/ })).toBeVisible();

    // Open New Chapter Composer from TOC sidebar
    await page.locator("#reader-toc-sidebar").getByRole("button", { name: /新建第 4 章/ }).click();
    await expect(page.getByText("作家共创写作台 · 新建第 4 章")).toBeVisible();

    // Verify right-hand live state sidebar opened automatically on desktop
    const stateSidebar = page.getByLabel("实时态势速查栏");
    await expect(stateSidebar).toBeVisible();
    await stateSidebar.getByRole("button", { name: "人物/物品" }).click();
    await expect(stateSidebar.getByText("陈砚")).toBeVisible();

    // Fill title & opening paragraph, then invoke AI context-aware continuation
    await page.getByPlaceholder(/输入新章节标题/).fill("冷库暗道");
    await page
      .getByPlaceholder(/在这里直接撰写本章正文/)
      .fill("凌晨三点，三号泊位的铁门后传来一声闷响。");

    await page.getByRole("button", { name: "AI 带上下文续写" }).click();
    await expect(page.getByText(/续写建议（\+38 字）/)).toBeVisible();
    await page.getByRole("button", { name: "追加到正文末尾" }).click();

    // Save the brand-new Chapter 4
    const createPromise = page.waitForResponse(
      (res) => res.url().includes("/api/novels/e2e-harbor/chapters") && res.request().method() === "POST",
    );
    await page.getByRole("button", { name: "保存第 4 章" }).click();
    expect((await createPromise).status()).toBe(201);

    await expect(page.getByText(/已创建第 4 章《冷库暗道》/)).toBeVisible();
    await expect(page.getByRole("heading", { name: "第4章 冷库暗道" })).toBeVisible();
    await expect(page.getByText(/照见地上那枚半截翡翠航运铅封/)).toBeVisible();

    await page.unroute("**/api/novels/e2e-harbor/chapters/4/continue");
    expect(errors).toEqual([]);
  });

  test("前情脉络时间轴编辑与 0-Token 一致性冲突体检", async ({ page }) => {
    const errors = trackPageErrors(page);
    await page.goto("/");

    const harborCard = page
      .locator("article.group")
      .filter({ has: page.getByRole("heading", { name: "《雾港测试卷》" }) });
    await harborCard.getByRole("button", { name: "态势总览" }).click();

    // Open Previously-On Story Timeline tab
    await page.getByRole("button", { name: /前情脉络/ }).click();
    await expect(page.getByText(/分章前情脉络时间轴/)).toBeVisible();

    // Edit summary & ending state of the top chapter card
    await page.getByRole("button", { name: "编辑前情" }).first().click();
    await page
      .getByPlaceholder(/陈砚守在三号冷库门外/)
      .fill("陈砚握紧箱单原件，目光锁定正在驶离的冷链货车。");
    const saveSumPromise = page.waitForResponse(
      (res) => res.url().includes("/api/novels/e2e-harbor/summaries/") && res.request().method() === "PUT",
    );
    await page.getByRole("button", { name: "保存前情摘要" }).click();
    expect((await saveSumPromise).status()).toBe(200);
    await expect(page.getByText(/已保存第 \d+ 章.*前情脉络/)).toBeVisible();

    // Trigger 0-Token Consistency Check on the timeline card
    const timelineCheckPromise = page.waitForResponse(
      (res) =>
        res.url().includes("/api/novels/e2e-harbor/chapters/") &&
        res.url().includes("/consistency-check") &&
        res.request().method() === "POST",
    );
    await page.getByRole("button", { name: "0-Token 冲突体检" }).first().click();
    expect((await timelineCheckPromise).status()).toBe(200);
    await expect(page.getByText(/0-Token 一致性体检：/)).toBeVisible();

    // Also trigger 0-Token Consistency Check from the Reader/Writer toolbar
    await page.getByRole("button", { name: "阅读写作" }).click();
    await expect(page.getByRole("heading", { name: /第\d+章/ })).toBeVisible();
    await page.getByRole("button", { name: "冲突体检" }).click();
    await expect(page.getByTestId("consistency-report-banner")).toBeVisible();

    expect(errors).toEqual([]);
  });

  test("UI/UX 体验优化：书架搜索筛选与更多菜单、全局主题联动、快捷键速查与分组档案导航", async ({
    page,
  }) => {
    const errors = trackPageErrors(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/");

    // 1. Bookshelf search & status filter
    const searchInput = page.getByTestId("bookshelf-search-input");
    await expect(searchInput).toBeVisible();
    await searchInput.fill("雾港测试卷");
    await expect(page.getByRole("heading", { name: "《雾港测试卷》" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "《星港回响》" })).toBeHidden();
    await page.getByRole("button", { name: "清空书架搜索" }).click();
    await expect(page.getByRole("heading", { name: "《星港回响》" })).toBeVisible();

    // 2. Card overflow more menu exposes rename / backup / delete cleanly
    await page.getByTestId("novel-more-e2e-harbor").click();
    await expect(page.getByRole("menuitem", { name: "重命名书名" })).toBeVisible();
    await expect(page.getByRole("menuitem", { name: "导出整书备份" })).toBeVisible();
    await expect(page.getByRole("menuitem", { name: "删除项目" })).toBeVisible();
    await page.keyboard.press("Escape");

    // 3. Enter Reader -> switch to dark theme and verify global Studio shell theme linkage
    await page.getByRole("heading", { name: "《雾港测试卷》" }).click();
    await expect(page.getByRole("heading", { name: /第\d+章/ })).toBeVisible();
    await page.getByTestId("toolbar-appearance-btn").click();
    await page.getByTestId("reader-appearance-popover").getByTitle("夜间暗黑").click();
    await expect(page.locator("[data-studio-theme='dark']")).toBeVisible();
    await page.keyboard.press("Escape");

    // 4. Open keyboard shortcuts help modal via More Tools menu and close via Escape
    await page.getByTestId("toolbar-more-btn").click();
    await page.getByRole("menuitem", { name: /快捷键速查/ }).click();
    await expect(page.getByTestId("shortcuts-help-modal")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("shortcuts-help-modal")).toBeHidden();

    // 5. Open Shortcuts modal directly via '?' hotkey
    await page.keyboard.press("?");
    await expect(page.getByTestId("shortcuts-help-modal")).toBeVisible();
    await page.keyboard.press("Escape");

    // 6. Switch to 设定与档案 -> verify grouped sidebar navigation renders cleanly
    await page.getByRole("button", { name: "记忆档案" }).click();
    const sidebarNav = page.getByTestId("memory-sidebar-nav");
    await expect(sidebarNav).toBeVisible();
    await expect(sidebarNav.getByText("创作编排")).toBeVisible();
    await expect(sidebarNav.getByText("世界设定")).toBeVisible();
    await expect(sidebarNav.getByText("脉络复盘")).toBeVisible();
    await expect(sidebarNav.getByText("检索与安全")).toBeVisible();

    expect(errors).toEqual([]);
  });

  test("局域网 6 位配对码鉴权解锁、细纲确认编辑与快照安全回滚闭环", async ({
    page,
    request,
  }) => {
    const errors = trackPageErrors(page);
    await page.setViewportSize({ width: 1440, height: 900 });

    // 1. Simulate unauthenticated LAN mobile client receiving 401 requiresPairing -> pair with 6-digit PIN
    let lanPaired = false;
    await page.route("**/api/health", async (route) => {
      if (!lanPaired) {
        await route.fulfill({
          status: 401,
          contentType: "application/json",
          body: JSON.stringify({
            error: "局域网设备尚未配对，请输入 6 位配对码",
            requiresPairing: true,
          }),
        });
        return;
      }
      await route.continue();
    });
    await page.route("**/api/auth/pair", async (route) => {
      const payload = route.request().postDataJSON() as { code?: string };
      if (payload?.code === "654321") {
        lanPaired = true;
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ ok: true, authenticated: true }),
        });
        return;
      }
      await route.fulfill({
        status: 401,
        contentType: "application/json",
        body: JSON.stringify({ ok: false, error: "配对码错误" }),
      });
    });

    await page.goto("/");
    await expect(page.getByRole("heading", { name: "局域网设备安全配对" })).toBeVisible();
    await page.getByPlaceholder("6 位数字配对码").fill("654321");
    await page.getByRole("button", { name: "验证并连接书架" }).click();
    await expect(page.getByRole("heading", { name: "《雾港测试卷》" })).toBeVisible();
    await page.unroute("**/api/health");
    await page.unroute("**/api/auth/pair");

    // 2. Seed an isolated 2-chapter novel via manuscript import so rollback doesn't affect shared fixtures
    const importSlug = `e2e-gate-rb-${Date.now().toString(36).slice(-4)}`;
    const importRes = await request.post("/api/novels/import", {
      data: {
        slug: importSlug,
        title: "拍板与回滚专测",
        genre: "都市悬疑",
        premise: "测试细纲确认与分层快照回滚",
        targetTotalChapters: 15,
        chaptersPerVolume: 5,
        rawText:
          "第1章 初探旧档\n\n陈砚推开档案室铁门，翻出尘封的货运底单。\n\n第2章 雨夜追踪\n\n黑色货车在三号高架桥下急停，尾灯映亮积水。",
      },
    });
    expect(importRes.status()).toBe(201);

    // Seed pending Chapter 3 L3 beats for Outline Gate review
    const saveBeatsRes = await request.put(`/api/novels/${importSlug}/chapters/3/beats`, {
      data: {
        chapterNumber: 3,
        volumeNumber: 1,
        title: "待拍板第三章",
        povCharacter: "陈砚",
        openingType: "action",
        endingType: "hook_dialogue",
        emotionalBeat: "reversal",
        conflictPattern: "正面交锋",
        chapterHook: "神秘来电揭穿内鬼身份",
        featuredCharacters: ["char_protagonist"],
        beats: [
          {
            order: 1,
            weight: "normal",
            sceneLocation: "码头调度塔",
            characters: ["陈砚"],
            action: "潜入夜班调度室核对通讯日志",
            delta: "发现深夜异常通话频段",
          },
          {
            order: 2,
            weight: "spotlight",
            sceneLocation: "调度塔顶层",
            characters: ["陈砚"],
            action: "截获加密对讲频道",
            delta: "锁定三号仓内鬼",
          },
        ],
        doNotRecap: [],
        forbiddenClosingMotifs: [],
        secretsDoNotRevealYet: [],
        foreshadowingToPlant: [],
        foreshadowingToAdvanceOrResolve: [],
        targetWordRange: [2000, 3200],
      },
    });
    expect(saveBeatsRes.status()).toBe(200);

    // 2b. Unified step-by-step workflow: directions, guided draft redo, step-back from final, conversational refine chat, recheck & finalize
    const way = (title: string) => ({
      title,
      summary: `${title}：陈砚发现箱单被人换过，林霜却说自己从没碰过。`,
      offstage: "工头正在销毁监控",
      changes: ["陈砚得知箱单被换"],
      notes: [],
    });
    const draftsPickObj = {
      kind: "drafts",
      chapterNumber: 3,
      title: "待挑第三章",
      canBackToDirections: true,
      candidates: [
        { index: 1, body: "甲稿的开头。", words: 5, notes: [] },
        { index: 2, body: "乙稿的开头。\n\n乙稿的结尾。", words: 10, notes: ["结尾可能不完整"] },
      ],
    };
    const finalPickObj = {
      kind: "final",
      chapterNumber: 3,
      title: "待挑第三章",
      body: "门外有人敲门。\n\n他没有应声。",
      settled: [{ problem: "陈砚没有手枪", decision: "fix" }],
      warnings: [],
      canBackToDrafts: true,
      canBackToDirections: true,
    };
    const beatsPickObj = {
      kind: "beats",
      chapterNumber: 3,
      title: "待挑第三章",
      canBackToDirections: true,
      outline: { volumeGoal: "查清箱单是谁换的", ending: "抓住船东" },
      beats: {
        chapterNumber: 3,
        volumeNumber: 1,
        title: "待挑第三章",
        povCharacter: "陈砚",
        openingType: "action",
        endingType: "reveal",
        emotionalBeat: "buildup",
        conflictPattern: "对峙",
        openingBridge: "陈砚发现箱单被换",
        chapterHook: "林霜承认去过码头",
        outlineStep: "找到换箱单的人",
        featuredCharacters: ["陈砚", "林霜"],
        beats: [
          { order: 1, sceneLocation: "报亭", characters: ["陈砚"], action: "核对箱单", delta: "发现被换过" },
          { order: 2, sceneLocation: "码头", characters: ["陈砚", "林霜"], action: "质问林霜", delta: "林霜松口" },
        ],
      },
    };
    const picks: unknown[] = [
      {
        kind: "directions",
        chapterNumber: 3,
        directions: [way("箱单被换"), way("林霜失约"), way("工头招供"), way("码头起火")],
        farPoints: { reason: "工头比原先重要", currentEnding: "抓住船东", ending: "工头才是主谋", volumes: [] },
      },
      beatsPickObj,
      draftsPickObj,
      {
        ...draftsPickObj,
        guidance: "开头直接进入对峙，不要铺垫心理",
      },
      {
        kind: "facts",
        chapterNumber: 3,
        title: "待挑第三章",
        canBackToDrafts: true,
        canBackToDirections: true,
        conflicts: [
          { id: "a", quote: "他掏出手枪。", record: "陈砚带着：备用手电", problem: "陈砚没有手枪" },
          { id: "b", quote: "", record: "钥匙：陈砚 1把", problem: "钥匙多了一把" },
          { id: "c", quote: "他半夜来过。", record: "陈砚已经出发", problem: "行踪对不上" },
        ],
      },
      finalPickObj,
      // After stepping back from final -> drafts, picking draft 2 returns to final
      draftsPickObj,
      finalPickObj,
      // After explicit recheck, stays on final with updated audited body
      {
        ...finalPickObj,
        body: "敲门声响了三下。\n\n他把备用手电攥紧了。",
      },
    ];
    const sent: unknown[] = [];
    await page.route(`**/api/novels/${importSlug}/pick`, async (route) => {
      if (route.request().method() === "GET") return route.fulfill({ json: { pick: picks[0] ?? null } });
      const answer = (route.request().postDataJSON() as { answer: unknown }).answer;
      sent.push(answer);
      picks.shift();
      return route.fulfill({ json: { ok: true, pick: picks[0] ?? null } });
    });
    await page.route(`**/api/novels/${importSlug}/run`, async (route) => {
      sent.push(route.request().postDataJSON());
      await route.fulfill({ json: { ok: true } });
    });
    const openConsole = async () => {
      await page.reload();
      await page.getByRole("heading", { name: "《拍板与回滚专测》" }).click();
      await page.getByRole("button", { name: "章节创作" }).click();
    };

    await openConsole();
    const ways = page.getByRole("region", { name: "挑选走向" });
    // Classic one-click controls are completely gone; only unified step-by-step steps remain.
    const steps = page.getByRole("list", { name: "本章进度" });
    await expect(steps.locator("[aria-current=step]")).toContainText("挑走向");
    await expect(page.getByRole("button", { name: "先规划细纲" })).toHaveCount(0);
    await expect(page.getByLabel("细纲双案竞优策略")).toHaveCount(0);
    await expect(page.getByLabel("写法", { exact: true })).toHaveCount(0);
    await expect(page.getByLabel("谁来挑")).toHaveCount(0);
    expect((await ways.boundingBox())!.y).toBeLessThan((await steps.boundingBox())!.y);
    await expect(ways.getByRole("button", { name: "按这个写" })).toBeDisabled();
    await ways.getByRole("button", { name: /^箱单被换/ }).click();
    await ways.getByRole("button", { name: /^林霜失约/ }).click();
    await ways.getByLabel("补充或自己写").fill("让林霜先开口");
    await ways.getByLabel("同意这样改").check();
    await ways.screenshot({ path: test.info().outputPath("pick-directions.png") });
    await ways.getByRole("button", { name: "合起来写" }).click();
    await expect(page.getByText("正在按你选的走向写细纲。")).toBeVisible();

    // The outline is confirmed, with one edit, before anything is written
    await openConsole();
    const outlineCard = page.getByRole("region", { name: "定细纲" });
    await expect(steps.locator("[aria-current=step]")).toContainText("定细纲");
    await expect(outlineCard.getByText("抓住船东")).toBeVisible();
    await outlineCard.getByLabel("谁为了什么做了什么").nth(1).fill("当面拿出旧箱单");
    await outlineCard.getByRole("button", { name: "情节点 2 上移" }).click();
    await outlineCard.screenshot({ path: test.info().outputPath("pick-beats.png") });
    await outlineCard.getByRole("button", { name: "照这个写" }).click();
    await expect(outlineCard).toBeHidden();

    // Guided draft regeneration from DraftPickCard
    await openConsole();
    const picker = page.getByRole("region", { name: "挑选正文" });
    await expect(picker.getByText("甲稿的开头。")).toBeVisible();
    await picker.getByRole("button", { name: "重写新稿" }).click();
    await picker.getByLabel("重写新稿关键信息").fill("开头直接进入对峙，不要铺垫心理");
    await picker.getByRole("button", { name: "按要求重写新稿" }).click();
    await expect(page.getByText("正在按你的要求重新生成新稿…")).toBeVisible();

    await openConsole();
    await expect(picker.getByText("本批重写要求：开头直接进入对峙，不要铺垫心理")).toBeVisible();
    await picker.getByRole("button", { name: /^第 2 稿/ }).click();
    await expect(picker.getByText("乙稿的结尾。")).toBeVisible();
    await expect(picker.getByText("结尾可能不完整")).toBeVisible();
    await picker.screenshot({ path: test.info().outputPath("pick-drafts.png") });
    await picker.getByRole("button", { name: "用第 2 稿" }).click();
    await expect(page.getByText("正在对账，对完请你定稿。")).toBeVisible();

    await openConsole();
    const facts = page.getByRole("region", { name: "核对事实" });
    await expect(steps.locator("[aria-current=step]")).toContainText("对账");
    await facts.getByLabel("保留正文，改账本").nth(1).check();
    await facts.getByLabel("没冲突，忽略").nth(2).check();
    await facts.screenshot({ path: test.info().outputPath("pick-facts.png") });
    await facts.getByRole("button", { name: "按这样处理" }).click();
    await expect(facts).toBeHidden();

    // At final: step back to drafts instantaneously (no /run call!), then re-select draft 2
    await openConsole();
    const final = page.getByRole("region", { name: "定稿" });
    await expect(steps.locator("[aria-current=step]")).toContainText("定稿");
    await expect(final.getByText("对账结果：处理了 1 处矛盾")).toBeVisible();
    await final.getByRole("button", { name: "退回挑稿" }).click();
    await expect(page.getByText(/已退回到挑稿阶段/)).toBeVisible();
    await expect(picker).toBeVisible();
    await picker.getByRole("button", { name: /^第 2 稿/ }).click();
    await picker.getByRole("button", { name: "用第 2 稿" }).click();
    await expect(page.getByText("正在对账，对完请你定稿。")).toBeVisible();

    // Back on final: edit via conversational AI chat + inline rewrite, recheck, then finalize!
    await openConsole();
    const area = final.getByLabel("定稿正文");
    await page.route(`**/api/novels/${importSlug}/pick/refine-chat`, async (route) => {
      await route.fulfill({
        json: {
          ok: true,
          reply: "已把第二段改得更有紧张感。",
          hunks: [
            {
              id: "h1",
              mode: "replace",
              paragraphStart: 1,
              paragraphEnd: 1,
              beforeText: "他没有应声。",
              afterText: "他把备用手电攥紧了。",
              reason: "增强动作张力",
            },
          ],
          previewBody: "门外有人敲门。\n\n他把备用手电攥紧了。",
          wordCountBefore: 12,
          wordCountAfter: 17,
          model: "mock-chat-editor",
        },
      });
    });
    const chatPanel = final.getByRole("complementary", { name: "AI 对话精修" });
    await expect(chatPanel).toBeVisible();
    await chatPanel.getByLabel("精修对话输入框").fill("把第二段改得更有动作紧张感");
    await chatPanel.getByRole("button", { name: "发送精修指令" }).click();
    await expect(chatPanel.getByText("已把第二段改得更有紧张感。")).toBeVisible();
    await chatPanel.getByRole("button", { name: "应用到正文" }).click();
    await expect(area).toHaveValue("门外有人敲门。\n\n他把备用手电攥紧了。");
    await expect(final.getByText("改过正文，归档前会再对一次账")).toBeVisible();

    // Unfinished edits survive leaving the page.
    await openConsole();
    await expect(area).toHaveValue(/把备用手电攥紧了/);
    let rewriteBody = "";
    await page.route("**/chapters/3/inline-rewrite", async (route) => {
      const sentBody = route.request().postDataJSON() as { body: string; startOffset: number; endOffset: number; selectedText: string };
      rewriteBody = sentBody.body;
      const { startOffset, endOffset, selectedText } = sentBody;
      const rewrittenText = "敲门声响了三下。";
      await route.fulfill({
        json: {
          ok: true, chapterNumber: 3, action: "expand", originalText: selectedText, rewrittenText, startOffset, endOffset,
          wordCountBefore: 6, wordCountAfter: 7,
          previewFullBody: sentBody.body.slice(0, startOffset) + rewrittenText + sentBody.body.slice(endOffset),
        },
      });
    });
    await area.evaluate((el: HTMLTextAreaElement) => {
      el.focus();
      el.setSelectionRange(0, 7);
    });
    await final.screenshot({ path: test.info().outputPath("pick-final.png") });
    await final.getByRole("button", { name: "AI 精修选中的段落" }).click();
    const dialog = page.getByRole("dialog", { name: "AI 局部精修" });
    await dialog.getByRole("button", { name: /扩写细节/ }).click();
    await dialog.getByRole("button", { name: /应用|替换/ }).click();
    await expect(dialog).toBeHidden();
    expect(rewriteBody).toContain("把备用手电攥紧了");
    await expect(area).toHaveValue("敲门声响了三下。\n\n他把备用手电攥紧了。");

    // Explicit recheck before finalizing!
    await final.getByRole("button", { name: "保存并重新对账" }).click();
    await expect(page.getByText("正在用修改后的正文重新对账，完成后仍会回到定稿页。")).toBeVisible();

    // Reload back to freshly re-audited final card, then archive cleanly
    await openConsole();
    await expect(final.getByRole("button", { name: "保存并重新对账" })).toHaveCount(0);
    await final.getByRole("button", { name: "定稿归档" }).click();
    await expect(final).toBeHidden();
    expect(sent).toMatchObject([
      { kind: "directions", indexes: [1, 2], note: "让林霜先开口", acceptFarPoints: true },
      { chapters: 1, resume: true },
      {
        kind: "beats",
        beats: { beats: [{ order: 1, action: "当面拿出旧箱单" }, { order: 2, action: "核对箱单" }] },
      },
      { chapters: 1, resume: true },
      { kind: "redo", what: "drafts", guidance: "开头直接进入对峙，不要铺垫心理" },
      { chapters: 1, resume: true },
      { kind: "drafts", index: 2 },
      { chapters: 1, resume: true },
      { kind: "facts", decisions: ["fix", "keep", "ignore"] },
      { chapters: 1, resume: true },
      { kind: "back", to: "drafts" },
      { kind: "drafts", index: 2 },
      { chapters: 1, resume: true },
      { kind: "recheck", body: "敲门声响了三下。\n\n他把备用手电攥紧了。" },
      { chapters: 1, resume: true },
      { kind: "final", body: "敲门声响了三下。\n\n他把备用手电攥紧了。" },
      { chapters: 2, resume: true },
    ]);
    await page.unroute(`**/api/novels/${importSlug}/pick`);
    await page.unroute(`**/api/novels/${importSlug}/pick/refine-chat`);
    await page.unroute(`**/api/novels/${importSlug}/run`);
    await page.getByRole("button", { name: "蓝本大纲" }).click();
    await page.getByRole("button", { name: "总纲与分卷" }).click();
    await expect(page.getByRole("heading", { name: "全书大方向" })).toBeVisible();
    await page.getByRole("button", { name: "文风规范" }).click();
    await expect(page.getByText(/写稿、划词精修和 AI 对话改稿时都会参考这份文风规范/)).toBeVisible();

    // 2c. Only the end of the book can be deleted, and it can be put back
    await page.getByRole("button", { name: "阅读写作" }).click();
    const toc = page.locator("#reader-toc-sidebar");
    const del = page.getByRole("dialog", { name: "删除最后几章" });
    // Chapters imported together have no point in between to go back to.
    await toc.getByRole("button", { name: "删除最后几章" }).click();
    await expect(del.getByText(/第 1–2 章没有逐章存档/)).toBeVisible();
    await expect(del.getByRole("button", { name: "删除第 1–2 章" })).toBeEnabled();
    await del.getByRole("button", { name: "取消" }).click();
    const added = await request.post(`/api/novels/${importSlug}/chapters`, {
      data: { chapterNumber: 3, title: "桥下的人", body: "桥洞里的人把烟头按灭，朝他抬了抬下巴。" },
    });
    expect(added.ok()).toBe(true);
    await openConsole();
    await page.getByRole("button", { name: "阅读写作" }).click();
    await toc.getByRole("button", { name: /第3章/ }).first().click();
    await toc.getByRole("button", { name: "删除最后几章" }).click();
    await expect(del.getByRole("option")).toHaveText([/第 3 章.*只删最后一章/, /第 1 章.*起，删到最后/]);
    await del.getByLabel("从哪一章开始删").selectOption("1");
    await expect(del.getByText(/会删掉 3 章/)).toBeVisible();
    await del.getByLabel("从哪一章开始删").selectOption("3");
    await del.screenshot({ path: test.info().outputPath("delete-chapters.png") });
    await del.getByRole("button", { name: "删除第 3 章" }).click();
    await expect(del).toBeHidden();
    await expect(toc.getByRole("button", { name: /第3章/ })).toHaveCount(0);
    await expect(page.getByText(/黑色货车在三号高架桥下急停/).first()).toBeVisible();
    await toc.getByRole("button", { name: "删除最后几章" }).click();
    await del.screenshot({ path: test.info().outputPath("restore-chapters.png") });
    await del.getByRole("button", { name: "恢复" }).click();
    await expect(del).toBeHidden();
    await toc.getByRole("button", { name: /第3章/ }).first().click();
    await expect(page.getByText(/桥洞里的人把烟头按灭/).first()).toBeVisible();
    // A stale page must not delete chapters it never showed.
    const stale = await request.post(`/api/novels/${importSlug}/rollback`, {
      data: { targetChapter: 0, expectedLastChapter: 1 },
    });
    expect(stale.status()).toBe(409);

    // 3. Navigate to 设定与档案 -> 快照回滚 -> rollback from 2 chapters back to baseline Chapter 0
    await page.getByRole("button", { name: "记忆档案" }).click();
    await page.getByTestId("memory-tab-rollback").click();
    await expect(page.getByText("第 0 章（刚完成 init 的初始状态）")).toBeVisible();

    const rbPromise = page.waitForResponse(
      (res) =>
        res.url().includes(`/api/novels/${importSlug}/rollback`) &&
        res.request().method() === "POST",
    );
    await page.getByRole("button", { name: "回滚至此" }).first().click();
    const confirmDlg = page.getByTestId("app-confirm-dialog");
    await expect(confirmDlg).toBeVisible();
    await page.getByTestId("app-confirm-ok").click();
    await expect(confirmDlg).toBeHidden();
    expect((await rbPromise).status()).toBe(200);
    await expect(page.getByText(/已成功回滚至第 0 章快照/)).toBeVisible();
    // An emptied book still offers its chapters back.
    await page.getByRole("button", { name: "阅读写作" }).click();
    await page.getByRole("region", { name: "可以恢复的章节" }).getByRole("button", { name: "恢复" }).click();
    await expect(toc.getByRole("button", { name: /第2章/ }).first()).toBeVisible();

    expect(errors).toEqual([]);
  });
});
