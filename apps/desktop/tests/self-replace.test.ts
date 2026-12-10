import { execFileSync } from "node:child_process";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  buildMacSelfReplaceScript,
  canSelfReplaceMacBundle,
  findExtractedAppBundle,
  resolveMacAppBundlePath,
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
});
