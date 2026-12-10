import { useState } from "react";
import { Check, Copy, Download, ShieldAlert, Smartphone, Sparkles, X } from "lucide-react";
import type { PwaInstallState } from "../hooks/usePwaInstall";

interface PwaInstallModalProps {
  open: boolean;
  pwa: PwaInstallState;
  onClose: () => void;
}

const CHROME_INSECURE_FLAG_URL = "chrome://flags/#unsafely-treat-insecure-origin-as-secure";

async function copyTextReliable(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fallback below for plain HTTP LAN origins
  }
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    ta.style.left = "-9999px";
    document.body.appendChild(ta);
    ta.select();
    ta.setSelectionRange(0, text.length);
    const ok = document.execCommand("copy");
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

export function PwaInstallModal({ open, pwa, onClose }: PwaInstallModalProps) {
  const [copiedKey, setCopiedKey] = useState<"flag" | "origin" | null>(null);
  const [installing, setInstalling] = useState(false);

  if (!open) return null;

  const handleCopy = async (key: "flag" | "origin", text: string) => {
    const ok = await copyTextReliable(text);
    if (ok) {
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 2000);
    }
  };

  const handleNativeInstall = async () => {
    setInstalling(true);
    try {
      const result = await pwa.promptInstall();
      if (result === "accepted") {
        onClose();
      }
    } finally {
      setInstalling(false);
    }
  };

  const isLanHttp = !pwa.isSecureContext && pwa.origin.startsWith("http://");

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-stone-950/55 p-4 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-2xl bg-white p-5 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-stone-100 pb-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-stone-900 text-amber-400">
              <Smartphone className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-base font-bold text-stone-900">安装「墨工坊」到桌面</h2>
              <p className="text-xs text-stone-500">独立全屏阅读、进度同步与语音听书</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭安装引导"
            className="rounded-lg p-1.5 text-stone-400 hover:bg-stone-100 hover:text-stone-700"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="mt-4 space-y-3.5 text-xs leading-relaxed text-stone-700">
          {pwa.isInAppWebView && (
            <div className="flex items-start gap-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-amber-950">
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
              <div>
                <div className="font-semibold">当前处于内置扫码浏览器</div>
                <p className="mt-0.5">
                  微信 / 支付宝 / 系统扫码页不支持安装应用，请先点击右上角 <strong>「⋮ / …」</strong> →{" "}
                  <strong>「在浏览器中打开」</strong>（推荐 Chrome、Edge 或 Safari）。
                </p>
              </div>
            </div>
          )}

          {pwa.canPromptInstall && (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/80 p-3.5">
              <div className="flex items-center gap-1.5 font-semibold text-emerald-900">
                <Sparkles className="h-4 w-4 text-emerald-600" />
                当前浏览器已支持原生一键安装
              </div>
              <p className="mt-1 text-emerald-800">
                点击下方按钮即可直接把墨工坊安装为独立 App，无地址栏、支持离线缓存与自动刷新更新。
              </p>
              <button
                type="button"
                disabled={installing}
                onClick={() => void handleNativeInstall()}
                className="mt-3 inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2.5 text-xs font-semibold text-white shadow-xs transition hover:bg-emerald-700 disabled:opacity-60"
              >
                <Download className="h-4 w-4" />
                {installing ? "正在唤起安装窗口..." : "一键安装「墨工坊」App"}
              </button>
            </div>
          )}

          {pwa.isIOS ? (
            <div className="space-y-2 rounded-xl border border-stone-200 bg-stone-50 p-3.5">
              <div className="font-semibold text-stone-900">iPhone / iPad（Safari）安装步骤</div>
              <ol className="list-decimal space-y-1 pl-4 text-stone-600">
                <li>确认已在系统 <strong>Safari</strong> 浏览器中打开本页面。</li>
                <li>点击底部工具栏的 <strong>「分享」</strong> 图标（方框带向上箭头）。</li>
                <li>向上滑找到并点击 <strong>「添加到主屏幕」</strong> → 右上角 <strong>「添加」</strong>。</li>
              </ol>
            </div>
          ) : (
            <>
              <div className="space-y-1.5 rounded-xl border border-stone-200 bg-stone-50 p-3.5">
                <div className="font-semibold text-stone-900">
                  方案一：直接添加到主屏幕（1 秒完成）
                </div>
                <p className="text-stone-600">
                  在 Android <strong>Chrome / Edge / Firefox</strong> 点击右上角菜单 <strong>「⋮」</strong>，直接选择{" "}
                  <strong>「添加到主屏幕」</strong> 即可在桌面生成墨工坊图标。
                </p>
              </div>

              {(isLanHttp || pwa.isAndroid || !pwa.canPromptInstall) && (
                <div className="space-y-2.5 rounded-xl border border-amber-200 bg-amber-50/70 p-3.5 text-amber-950">
                  <div className="font-semibold">
                    方案二：开启 Android Chrome 完整「安装应用」（独立无地址栏 App）
                  </div>
                  <p className="text-[11px] text-amber-900/90">
                    Android Chrome 在局域网明文 HTTP（<code className="rounded bg-white/80 px-1 font-mono">{pwa.origin}</code>）下默认隐藏「安装应用」。只需把本局域网地址加入 Chrome 安全源即可永久解锁：
                  </p>
                  <ol className="list-decimal space-y-2 pl-4 text-[11px] text-amber-950">
                    <li>
                      <div>复制下方地址，粘贴到手机 Chrome 地址栏打开：</div>
                      <div className="mt-1 flex items-center gap-1.5 rounded-lg border border-amber-200 bg-white px-2 py-1.5">
                        <code className="min-w-0 flex-1 truncate font-mono text-[10px] text-stone-800">
                          {CHROME_INSECURE_FLAG_URL}
                        </code>
                        <button
                          type="button"
                          onClick={() => void handleCopy("flag", CHROME_INSECURE_FLAG_URL)}
                          className="inline-flex shrink-0 items-center gap-1 rounded-md bg-stone-900 px-2 py-1 text-[10px] font-medium text-white hover:bg-stone-800"
                        >
                          {copiedKey === "flag" ? (
                            <Check className="h-3 w-3 text-emerald-400" />
                          ) : (
                            <Copy className="h-3 w-3" />
                          )}
                          {copiedKey === "flag" ? "已复制" : "复制"}
                        </button>
                      </div>
                    </li>
                    <li>
                      <div>将开关改为 <strong>Enabled</strong>，在文本框填入当前局域网地址：</div>
                      <div className="mt-1 flex items-center gap-1.5 rounded-lg border border-amber-200 bg-white px-2 py-1.5">
                        <code className="min-w-0 flex-1 truncate font-mono text-[10px] text-stone-800">
                          {pwa.origin}
                        </code>
                        <button
                          type="button"
                          onClick={() => void handleCopy("origin", pwa.origin)}
                          className="inline-flex shrink-0 items-center gap-1 rounded-md bg-stone-900 px-2 py-1 text-[10px] font-medium text-white hover:bg-stone-800"
                        >
                          {copiedKey === "origin" ? (
                            <Check className="h-3 w-3 text-emerald-400" />
                          ) : (
                            <Copy className="h-3 w-3" />
                          )}
                          {copiedKey === "origin" ? "已复制" : "复制"}
                        </button>
                      </div>
                    </li>
                    <li>
                      点击底部 <strong>Relaunch</strong> 重启 Chrome 后再回到本页，即可看到{" "}
                      <strong>「安装应用」</strong> 按钮并解锁完整离线 PWA 体验。
                    </li>
                  </ol>
                  <p className="text-[11px] text-amber-800/85">
                    提示：若通过 Tailscale Serve 或反向代理以 <strong>HTTPS</strong> 访问，无需设置即可直接安装。
                  </p>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
