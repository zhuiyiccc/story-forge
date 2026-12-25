import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  assertSafeExtractedMacBundle,
  buildMacSelfReplaceScript,
  canSelfReplaceMacBundle,
  findExtractedAppBundle,
  isSafeExternalHttpUrl,
  isTrustedGithubReleaseUrl,
  parseLatestMacYmlSha512,
  parseReleaseYmlSha512,
  resolveMacAppBundlePath,
  resolveSafeDownloadFileName,
  verifyFileSha512,
  verifyZipHeader,
} from "../src/self-replace.js";

const tempDirs: string[] = [];

afterEach(async () => {
  for (const d of tempDirs.splice(0)) {
    await fs.rm(d, { recursive: true, force: true });
  }
});

async function createMockAppBundle(appPath: string, versionMarker: string): Promise<void> {
  await fs.mkdir(path.join(appPath, "Contents", "MacOS"), { recursive: true });
  await fs.writeFile(
    path.join(appPath, "Contents", "Info.plist"),
    `<plist><string>${versionMarker}</string></plist>`,
    "utf8",
  );
  await fs.writeFile(path.join(appPath, "Contents", "MacOS", "Story Forge"), `#!/bin/sh\necho ${versionMarker}\n`, "utf8");
}

describe("macOS self-replace auto-updater helpers", () => {
  it("resolves enclosing .app bundle path and guards read-only/translocated mounts", async () => {
    expect(
      resolveMacAppBundlePath("/Applications/Story Forge.app/Contents/MacOS/Story Forge"),
    ).toBe("/Applications/Story Forge.app");
    expect(resolveMacAppBundlePath("/usr/local/bin/node")).toBeNull();

    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "sf-selfreplace-check-"));
    tempDirs.push(tmp);
    const mockApp = path.join(tmp, "Story Forge.app");
    await createMockAppBundle(mockApp, "0.5.0");

    expect(
      canSelfReplaceMacBundle({ bundlePath: mockApp, isPackaged: true, platform: "darwin" }),
    ).toBe(true);
    expect(
      canSelfReplaceMacBundle({ bundlePath: mockApp, isPackaged: false, platform: "darwin" }),
    ).toBe(false);
    expect(
      canSelfReplaceMacBundle({
        bundlePath: "/Volumes/Story Forge/Story Forge.app",
        isPackaged: true,
        platform: "darwin",
      }),
    ).toBe(false);
    expect(
      canSelfReplaceMacBundle({
        bundlePath: "/private/var/folders/xx/AppTranslocation/abc/d/Story Forge.app",
        isPackaged: true,
        platform: "darwin",
      }),
    ).toBe(false);
  });

  it("validates ZIP magic bytes and locates extracted .app bundles", async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "sf-zip-check-"));
    tempDirs.push(tmp);

    const validZip = path.join(tmp, "ok.zip");
    const badZip = path.join(tmp, "bad.zip");
    await fs.writeFile(validZip, Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x00, 0x00]));
    await fs.writeFile(badZip, Buffer.from("<html>404</html>", "utf8"));

    expect(await verifyZipHeader(validZip)).toBe(true);
    expect(await verifyZipHeader(badZip)).toBe(false);

    const extractDir = path.join(tmp, "extracted");
    const nestedApp = path.join(extractDir, "Story Forge.app");
    await createMockAppBundle(nestedApp, "0.5.1");
    expect(findExtractedAppBundle(extractDir)).toBe(nestedApp);
  });

  it("atomically swaps an existing .app bundle (including spaces in path) and rolls back on broken bundle", async () => {
    if (process.platform === "win32") return;

    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "sf-swap-e2e-"));
    tempDirs.push(tmp);

    const appsDir = path.join(tmp, "My Applications");
    const targetApp = path.join(appsDir, "Story Forge.app");
    const stagingDir = path.join(tmp, "updates", "v0.5.1");
    const newApp = path.join(stagingDir, "extracted", "Story Forge.app");
    const logFile = path.join(tmp, "last-update.log");
    const scriptPath = path.join(stagingDir, "apply-update.sh");

    await createMockAppBundle(targetApp, "0.5.0");
    await createMockAppBundle(newApp, "0.5.1");
    await fs.writeFile(scriptPath, buildMacSelfReplaceScript(), { mode: 0o755 });

    // Execute swap script with OLD_PID=0 (no wait) and SF_SKIP_RELAUNCH=1 (skip `open -n`)
    execFileSync("/bin/sh", [scriptPath, "0", targetApp, newApp, stagingDir, logFile], {
      env: { ...process.env, SF_SKIP_RELAUNCH: "1" },
    });

    const updatedPlist = await fs.readFile(path.join(targetApp, "Contents", "Info.plist"), "utf8");
    expect(updatedPlist).toContain("0.5.1");
    // Backup and staging dir are cleaned up automatically
    await expect(fs.access(`${targetApp}.sf-backup`)).rejects.toThrow();
    await expect(fs.access(stagingDir)).rejects.toThrow();

    // Rollback test: broken newApp missing Contents/MacOS must restore 0.5.1 untouched!
    const brokenStaging = path.join(tmp, "updates", "v0.5.2-broken");
    const brokenApp = path.join(brokenStaging, "extracted", "Story Forge.app");
    const brokenScript = path.join(brokenStaging, "apply-update.sh");
    await fs.mkdir(path.join(brokenApp, "Contents"), { recursive: true });
    await fs.writeFile(path.join(brokenApp, "Contents", "Info.plist"), "<plist>0.5.2</plist>");
    await fs.writeFile(brokenScript, buildMacSelfReplaceScript(), { mode: 0o755 });

    expect(() =>
      execFileSync("/bin/sh", [brokenScript, "0", targetApp, brokenApp, brokenStaging, logFile], {
        env: { ...process.env, SF_SKIP_RELAUNCH: "1" },
      }),
    ).toThrow();

    const rolledBackPlist = await fs.readFile(path.join(targetApp, "Contents", "Info.plist"), "utf8");
    expect(rolledBackPlist).toContain("0.5.1");
  });

  it("enforces external URL schemes, decode-safe download filenames, SHA-512 verification, symlink/bundle-id checks, and fixed PATH", async () => {
    // 1. Safe URL & trusted GitHub Release checks
    expect(isSafeExternalHttpUrl("https://github.com/zhuiyiccc/story-forge/releases")).toBe(true);
    expect(isSafeExternalHttpUrl("file:///System/Applications/Calculator.app")).toBe(false);
    expect(isSafeExternalHttpUrl("javascript:alert(1)")).toBe(false);

    expect(
      isTrustedGithubReleaseUrl(
        "https://github.com/zhuiyiccc/story-forge/releases/download/v0.7.1/Story-Forge-0.7.1-arm64-mac.zip",
      ),
    ).toBe(true);
    expect(
      isTrustedGithubReleaseUrl("https://objects.githubusercontent.com/github-production-release-asset/foo"),
    ).toBe(true);
    expect(
      isTrustedGithubReleaseUrl("http://github.com/zhuiyiccc/story-forge/releases/download/v0.7.1/a.zip"),
    ).toBe(false);
    expect(isTrustedGithubReleaseUrl("https://evil.example.com/Story-Forge.zip")).toBe(false);

    // 2. Decode-before-basename neutralizes %2F..%2F path traversal in download filenames
    expect(
      resolveSafeDownloadFileName(
        "https://github.com/zhuiyiccc/story-forge/releases/download/v0.7.1/..%2F..%2Fevil.sh",
        "fallback.dmg",
      ),
    ).toBe("evil.sh");
    expect(
      resolveSafeDownloadFileName("https://github.com/%2E", "Story-Forge.dmg"),
    ).toBe("Story-Forge.dmg");

    // 3. latest-mac.yml SHA-512 parsing & file hash verification
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "sf-sha512-bundle-"));
    tempDirs.push(tmp);

    const payload = Buffer.from("Story Forge signed mac archive payload", "utf8");
    const expectedSha512 = crypto.createHash("sha512").update(payload).digest("base64");
    const archivePath = path.join(tmp, "Story-Forge-0.7.1-arm64-mac.zip");
    await fs.writeFile(archivePath, payload);

    const yml = [
      "version: 0.7.1",
      "files:",
      "  - url: Story-Forge-0.7.1-arm64-mac.zip",
      `    sha512: ${expectedSha512}`,
      `    size: ${payload.length}`,
      "  - url: Story-Forge-0.7.1-arm64.dmg",
      "    sha512: AAAA",
      "    size: 999",
      `path: Story-Forge-0.7.1-arm64-mac.zip`,
      `sha512: ${expectedSha512}`,
      "releaseDate: '2026-12-11T00:00:00.000Z'",
    ].join("\n");

    const parsedEntry = parseLatestMacYmlSha512(yml, "Story-Forge-0.7.1-arm64-mac.zip");
    expect(parsedEntry).toEqual({ sha512: expectedSha512, size: payload.length });
    expect(await verifyFileSha512(archivePath, expectedSha512)).toBe(true);

    await fs.writeFile(archivePath, Buffer.from("tampered payload", "utf8"));
    expect(await verifyFileSha512(archivePath, expectedSha512)).toBe(false);

    // 4. Extracted .app bundle safety: CFBundleIdentifier check & anti-symlink escape
    const extractDir = path.join(tmp, "extract-staging");
    const validApp = path.join(extractDir, "Valid.app");
    await fs.mkdir(path.join(validApp, "Contents", "MacOS"), { recursive: true });
    await fs.writeFile(
      path.join(validApp, "Contents", "Info.plist"),
      "<plist><dict><key>CFBundleIdentifier</key><string>com.storyforge.desktop</string></dict></plist>",
      "utf8",
    );
    await fs.writeFile(path.join(validApp, "Contents", "MacOS", "Story Forge"), "#!/bin/sh\n");
    await expect(
      assertSafeExtractedMacBundle(validApp, extractDir, "com.storyforge.desktop"),
    ).resolves.toBeUndefined();
    await expect(
      assertSafeExtractedMacBundle(validApp, extractDir, "com.other.app"),
    ).rejects.toThrow(/应用标识校验失败/);

    if (process.platform !== "win32") {
      // Intra-bundle relative symlink (standard macOS Electron Frameworks layout) is allowed
      await fs.mkdir(path.join(validApp, "Contents", "Frameworks"), { recursive: true });
      await fs.symlink(
        "../MacOS/Story Forge",
        path.join(validApp, "Contents", "Frameworks", "HelperLink"),
      );
      await expect(
        assertSafeExtractedMacBundle(validApp, extractDir, "com.storyforge.desktop"),
      ).resolves.toBeUndefined();

      // Symlink escaping .app into sibling file inside extractDir MUST be rejected!
      const siblingInsideExtract = path.join(extractDir, "sibling-payload.txt");
      await fs.writeFile(siblingInsideExtract, "payload");
      const siblingLink = path.join(validApp, "Contents", "sibling-escape-link");
      await fs.symlink(siblingInsideExtract, siblingLink);
      await expect(
        assertSafeExtractedMacBundle(validApp, extractDir, "com.storyforge.desktop"),
      ).rejects.toThrow(/符号链接/);
      await fs.unlink(siblingLink);

      const outsideTarget = path.join(tmp, "outside-secret.txt");
      await fs.writeFile(outsideTarget, "secret");
      await fs.symlink(outsideTarget, path.join(validApp, "Contents", "escape-link"));
      await expect(
        assertSafeExtractedMacBundle(validApp, extractDir, "com.storyforge.desktop"),
      ).rejects.toThrow(/符号链接/);
    }

    // 5. Cross-platform latest.yml SHA-512 parsing & single-instance relaunch command
    const winYml = [
      "version: 0.15.0",
      "files:",
      "  - url: Story-Forge-Setup-0.15.0.exe",
      `    sha512: ${expectedSha512}`,
      "    size: 4096",
      "path: Story-Forge-Setup-0.15.0.exe",
      `sha512: ${expectedSha512}`,
    ].join("\n");
    expect(parseReleaseYmlSha512(winYml, "Story-Forge-Setup-0.15.0.exe")).toEqual({
      sha512: expectedSha512,
      size: 4096,
    });

    const script = buildMacSelfReplaceScript();
    expect(script).toContain('export PATH="/usr/bin:/bin:/usr/sbin:/sbin"');
    expect(script).toContain('/usr/bin/open "$TARGET_APP"');
    expect(script).not.toContain("open -n");
  });
});
