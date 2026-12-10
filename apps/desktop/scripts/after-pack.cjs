const { execFileSync } = require("node:child_process");
const { existsSync } = require("node:fs");
const path = require("node:path");

/**
 * Ensures unsigned macOS builds (CSC_IDENTITY_AUTO_DISCOVERY=false) receive a
 * consistent ad-hoc signature so Apple Silicon (arm64) Macs can run the app
 * cleanly after clearing com.apple.quarantine (`xattr -cr`).
 */
module.exports = async function afterPack(context) {
  if (context.electronPlatformName !== "darwin") {
    return;
  }

  const hasDeveloperCert = Boolean(process.env.CSC_LINK && process.env.CSC_LINK.trim());
  if (hasDeveloperCert && process.env.CSC_IDENTITY_AUTO_DISCOVERY !== "false") {
    return;
  }

  const appName = `${context.packager.appInfo.productFilename}.app`;
  const appPath = path.join(context.appOutDir, appName);
  if (!existsSync(appPath)) {
    console.warn(`[afterPack] macOS app bundle not found at ${appPath}, skipping ad-hoc sign.`);
    return;
  }

  console.log(`[afterPack] Applying ad-hoc codesign to ${appPath}...`);
  execFileSync("codesign", ["--force", "--deep", "--sign", "-", appPath], {
    stdio: "inherit",
  });
};
