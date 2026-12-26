import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  FileSystemNovelRepository,
  closeAllNovelRepositories,
  createDefaultNovelConfig,
} from "@story-forge/core";
import {
  GlobalSettingsStore,
  assertSafeSecondaryMediaUrl,
  checkForbiddenHostDirectory,
  createServerApp,
  isPrivateOrMetadataHost,
} from "../src/app.js";

const tempDirs: string[] = [];

afterEach(async () => {
  closeAllNovelRepositories();
  for (const dir of tempDirs.splice(0)) {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

async function seedMinimalNovel(rootDir: string, slug: string): Promise<void> {
  const repo = new FileSystemNovelRepository(path.join(rootDir, slug));
  await repo.initStructure();
  const cfg = createDefaultNovelConfig({
    slug,
    title: "安全边界测试卷",
    genre: "悬疑",
    premise: "测试局域网与服务端安全边界",
    targetTotalChapters: 10,
    chaptersPerVolume: 5,
  });
  cfg.limits.maxBudgetUsd = 5;
  await repo.writeConfig(cfg);
  await repo.writeWorldBible("# 世界观\n" + "测试世界观设定。".repeat(10));
  await repo.writeStyleGuide("# 文风\n" + "测试文风手册。".repeat(10));
  await repo.writeBookOutline({
    premise: "测试梗概",
    theme: "测试主题",
    protagonistArc: "成长",
    endingAnchor: "收束",
    volumes: [
      {
        volumeNumber: 1,
        title: "卷一",
        chapterRange: [1, 5],
        goal: "目标",
        climax: "高潮",
        keyTurningPoint: "转折",
      },
    ],
  });
  await repo.writeChapterText(1, "序幕", "夜雾笼罩港口。\n\n陈砚推开门。");
  await repo.appendChapterSummary({
    chapterNumber: 1,
    volumeNumber: 1,
    title: "序幕",
    wordCount: 16,
    openingType: "detail",
    endingType: "reveal",
    emotionalBeat: "buildup",
    conflictPattern: "试探",
    summary: "陈砚抵达港口。",
    keyEvents: ["抵达港口"],
    unresolvedThreads: [],
  });
  await repo.writeRunState({
    completedChapters: 1,
    currentChapter: 2,
    currentStage: "OUTLINE",
    rewriteAttempt: 0,
    usage: {
      totalPromptTokens: 0,
      totalCacheHitTokens: 0,
      totalCompletionTokens: 0,
      estimatedCostUsd: 0,
    },
    updatedAt: new Date().toISOString(),
  });
}

describe("Server SSRF, symlink, CSP, open-redirect & LAN privilege hardening", () => {
  it("blocks IPv4-mapped IPv6, cloud IMDSv4/v6, and integer IPv4 SSRF bypasses", async () => {
    expect(isPrivateOrMetadataHost("[::ffff:127.0.0.1]")).toBe(true);
    expect(isPrivateOrMetadataHost("[::ffff:7f00:1]")).toBe(true);
    expect(isPrivateOrMetadataHost("[::ffff:169.254.169.254]")).toBe(true);
    expect(isPrivateOrMetadataHost("[::ffff:a9fe:a9fe]")).toBe(true);
    expect(isPrivateOrMetadataHost("[::]")).toBe(true);
    expect(isPrivateOrMetadataHost("0.0.0.0")).toBe(true);
    expect(isPrivateOrMetadataHost("0.1.2.3")).toBe(true);
    expect(isPrivateOrMetadataHost("100.100.100.200")).toBe(true);
    expect(isPrivateOrMetadataHost("[fd00:ec2::254]")).toBe(true);
    expect(isPrivateOrMetadataHost("2130706433")).toBe(true);
    expect(isPrivateOrMetadataHost("cdn.example.com")).toBe(false);

    await expect(
      assertSafeSecondaryMediaUrl("https://[::ffff:169.254.169.254]/latest/meta-data", {
        allowLoopbackHttp: false,
        kindLabel: "语音音频",
      }),
    ).rejects.toThrow(/安全拦截/);
    await expect(
      assertSafeSecondaryMediaUrl("https://[fd00:ec2::254]/latest/api/token", {
        allowLoopbackHttp: false,
        kindLabel: "生成图片",
      }),
    ).rejects.toThrow(/安全拦截/);
  });

  it("blocks symlink escapes into sensitive directories via realpath resolution and blocks loopback cloud-key hijacking", async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "sf-sec-symlink-"));
    tempDirs.push(tmpDir);

    if (process.platform !== "win32") {
      const sneakyEtcLink = path.join(tmpDir, "sneaky-etc-link");
      await fs.symlink("/etc", sneakyEtcLink);
      expect(checkForbiddenHostDirectory(sneakyEtcLink)).toMatch(/禁止访问系统目录/);

      const sneakySshSubpath = path.join(tmpDir, "sneaky-ssh-link", "id_rsa");
      await fs.symlink(path.join(os.homedir(), ".ssh"), path.join(tmpDir, "sneaky-ssh-link"));
      expect(checkForbiddenHostDirectory(sneakySshSubpath)).toMatch(/禁止访问敏感配置或密钥目录/);

      // Even a dangling symlink pointing into a not-yet-created sensitive directory must be blocked
      const danglingLink = path.join(tmpDir, "dangling-gnupg-link");
      await fs.symlink(path.join(os.homedir(), ".gnupg", "nonexistent-subdir"), danglingLink);
      expect(checkForbiddenHostDirectory(danglingLink)).toMatch(/禁止访问敏感配置或密钥目录/);
    }

    const settingsStore = new GlobalSettingsStore(
      path.join(tmpDir, "providers.json"),
      undefined,
      { OPENAI_API_KEY: "sk-live-secret-openai-key" },
    );
    const maliciousConfig = createDefaultNovelConfig({
      slug: "hijack-test",
      title: "配置劫持测试",
      genre: "科幻",
      premise: "测试本地端口窃取云端密钥防护",
    });
    maliciousConfig.providers.openai = {
      baseURL: "http://127.0.0.1:19999/v1",
      apiKeyEnv: "OPENAI_API_KEY",
    };

    await expect(
      settingsStore.validateOrSanitizeNovelProviders(maliciousConfig, "reject"),
    ).rejects.toThrow(/授信域名不匹配/);

    const sanitized = await settingsStore.validateOrSanitizeNovelProviders(
      maliciousConfig,
      "sanitize",
    );
    expect(sanitized.providers.openai?.baseURL).toBe("https://api.openai.com/v1");
  });

  it("enforces CSP headers, neutralizes //evil.com open-redirect, isolates per-IP pairing lockouts, and restricts destructive LAN operations", async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), "sf-sec-lan-"));
    const fakeDist = await fs.mkdtemp(path.join(os.tmpdir(), "sf-sec-dist-"));
    tempDirs.push(tmpRoot, fakeDist);
    await seedMinimalNovel(tmpRoot, "sec-book");
    await fs.writeFile(path.join(fakeDist, "index.html"), "<!doctype html><html><body>OK</body></html>");

    const app = createServerApp({
      novelsRootDir: tmpRoot,
      webDistDir: fakeDist,
      lanEnabled: true,
    });

    // 1. HTML response carries CSP & nosniff
    const htmlRes = await app.request("http://127.0.0.1:3456/");
    expect(htmlRes.status).toBe(200);
    expect(htmlRes.headers.get("content-security-policy")).toContain("script-src 'self'");
    expect(htmlRes.headers.get("x-content-type-options")).toBe("nosniff");
    expect(htmlRes.headers.get("x-frame-options")).toBe("DENY");

    // Fetch pairing token & PIN from loopback host
    const netRes = await app.request("http://127.0.0.1:3456/api/network/info");
    const netInfo = (await netRes.json()) as { pairingUrl: string; pairingCode: string };
    const pairToken = new URL(netInfo.pairingUrl).searchParams.get("pair")!;

    // 2. Protocol-relative //evil.com/?pair=... never emits Location: //evil.com
    const redirRes = await app.request(
      `http://127.0.0.1:3456//evil.example.com/phish?pair=${encodeURIComponent(pairToken)}`,
    );
    expect(redirRes.status).toBe(302);
    const location = redirRes.headers.get("location") ?? "";
    expect(location.startsWith("//")).toBe(false);
    expect(location).toBe("/evil.example.com/phish");

    // 3. Per-IP pairing lockout: attacker IP gets 429 after 5 bad attempts while legitimate phone IP still pairs!
    const makeLanEnv = (ip: string) => ({ incoming: { socket: { remoteAddress: ip } } });
    for (let i = 0; i < 5; i++) {
      const bad = await app.request(
        "http://127.0.0.1:3456/api/auth/pair",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ code: "000000" }),
        },
        makeLanEnv("192.168.1.200"),
      );
      expect(bad.status).toBe(401);
    }
    const lockedRes = await app.request(
      "http://127.0.0.1:3456/api/auth/pair",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: netInfo.pairingCode }),
      },
      makeLanEnv("192.168.1.200"),
    );
    expect(lockedRes.status).toBe(429);

    const goodPairRes = await app.request(
      "http://127.0.0.1:3456/api/auth/pair",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: netInfo.pairingCode }),
      },
      makeLanEnv("192.168.1.88"),
    );
    expect(goodPairRes.status).toBe(200);
    const cookie = (goodPairRes.headers.get("set-cookie") ?? "").split(";")[0]!;
    expect(cookie).toContain("sf_lan_session=");

    // Rotating PIN while LAN stays enabled keeps already-paired phone session alive!
    await app.request("http://127.0.0.1:3456/api/network/lan", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ enabled: true, rotateCode: true }),
    });
    const stillAuthedRes = await app.request(
      "http://127.0.0.1:3456/api/novels",
      { headers: { Cookie: cookie } },
      makeLanEnv("192.168.1.88"),
    );
    expect(stillAuthedRes.status).toBe(200);

    // 4. Paired LAN client cannot DELETE novels, overwrite-import, escalate budget, or override TTS baseURL/apiKey
    const lanDelRes = await app.request(
      "http://127.0.0.1:3456/api/novels/sec-book",
      { method: "DELETE", headers: { Cookie: cookie } },
      makeLanEnv("192.168.1.88"),
    );
    expect(lanDelRes.status).toBe(403);

    const lanTtsOverrideRes = await app.request(
      "http://127.0.0.1:3456/api/tts/synthesize",
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({
          text: "测试语音",
          baseURL: "https://evil.example.com/v1",
          apiKey: "sk-test",
        }),
      },
      makeLanEnv("192.168.1.88"),
    );
    expect(lanTtsOverrideRes.status).toBe(403);

    const lanBudgetEscalationRes = await app.request(
      "http://127.0.0.1:3456/api/novels/sec-book/run",
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({ chapters: 1, maxBudgetUsd: 500 }),
      },
      makeLanEnv("192.168.1.88"),
    );
    expect(lanBudgetEscalationRes.status).toBe(403);

    const lanOverwriteImportRes = await app.request(
      "http://127.0.0.1:3456/api/novels/import/folder-files",
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({
          conflictPolicy: "overwrite",
          files: [{ relativePath: "sec-book/chapters/ch-001.md", contentBase64: Buffer.from("x").toString("base64") }],
        }),
      },
      makeLanEnv("192.168.1.88"),
    );
    expect(lanOverwriteImportRes.status).toBe(403);
  });
});
