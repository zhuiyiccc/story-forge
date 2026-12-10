import { useEffect, useState } from "react";
import { Check, Copy, Loader2, QrCode, Smartphone, Wifi, X } from "lucide-react";
import { api } from "../api";
import type { NetworkQrInfo } from "../types";

interface QrPairingModalProps {
  open: boolean;
  onClose: () => void;
}

export function QrPairingModal({ open, onClose }: QrPairingModalProps) {
  const [info, setInfo] = useState<NetworkQrInfo | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const loadNetwork = async (url?: string) => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.getNetworkInfo(url);
      setInfo(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (open) {
      void loadNetwork();
    }
  }, [open]);

  if (!open) return null;

  const copyUrl = async () => {
    if (!info) return;
    const text = info.preferredUrl;
    let ok = false;
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
        ok = true;
      }
    } catch {
      // fallback below
    }
    if (!ok) {
      try {
        const ta = document.createElement("textarea");
        ta.value = text;
        ta.setAttribute("readonly", "");
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        ok = document.execCommand("copy");
        document.body.removeChild(ta);
      } catch {
        // ignore clipboard restrictions
      }
    }
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-stone-950/55 p-4 backdrop-blur-xs">
      <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl">
        <div className="flex items-center justify-between border-b border-stone-100 pb-3">
          <div className="flex items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-stone-900 text-amber-400">
              <QrCode className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-base font-bold text-stone-900">手机 / 平板扫码直连追更</h2>
              <p className="text-xs text-stone-500">同一 Wi-Fi 下扫码即进，支持添加到主屏幕（PWA）</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-stone-400 hover:bg-stone-100 hover:text-stone-700"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="mt-5 flex flex-col items-center">
          {loading ? (
            <div className="flex h-60 items-center justify-center text-sm text-stone-500">
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              正在生成局域网二维码…
            </div>
          ) : error ? (
            <div className="rounded-xl bg-rose-50 px-4 py-3 text-xs text-rose-700">{error}</div>
          ) : info ? (
            <>
              <div
                className="overflow-hidden rounded-2xl border border-stone-200 bg-white p-3 shadow-xs [&>svg]:h-56 [&>svg]:w-56"
                dangerouslySetInnerHTML={{ __html: info.qrSvg }}
              />

              <div className="mt-4 flex w-full items-center gap-2 rounded-xl border border-stone-200 bg-stone-50 px-3 py-2">
                <Wifi className="h-4 w-4 shrink-0 text-emerald-600" />
                <code className="min-w-0 flex-1 truncate font-mono text-xs text-stone-800">
                  {info.preferredUrl}
                </code>
                <button
                  type="button"
                  onClick={() => void copyUrl()}
                  className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-stone-900 px-2.5 py-1 text-xs font-medium text-white hover:bg-stone-800"
                >
                  {copied ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                  {copied ? "已复制" : "复制"}
                </button>
              </div>

              {info.lanUrls.length > 1 && (
                <div className="mt-2.5 flex w-full flex-wrap items-center gap-1.5 text-[11px] text-stone-500">
                  <span>切换网卡：</span>
                  {info.lanUrls.map((u) => (
                    <button
                      key={u}
                      type="button"
                      onClick={() => void loadNetwork(u)}
                      className={`rounded-md px-2 py-0.5 font-mono transition ${
                        info.preferredUrl === u
                          ? "bg-stone-900 text-white"
                          : "bg-stone-100 text-stone-700 hover:bg-stone-200"
                      }`}
                    >
                      {u.replace(/^https?:\/\//, "")}
                    </button>
                  ))}
                </div>
              )}

              <div className="mt-4 w-full space-y-1.5 rounded-xl bg-amber-50/80 p-3 text-xs leading-relaxed text-amber-950 ring-1 ring-amber-200/80">
                <div className="flex items-center gap-1.5 font-semibold">
                  <Smartphone className="h-3.5 w-3.5 text-amber-700" />
                  变身独立手机 App（支持阅读进度同步、语音听书与自动更新）
                </div>
                <p>· iPhone / iPad：Safari 打开后点底部「分享」→「添加到主屏幕」</p>
                <p>
                  · Android：先在 <strong>Chrome / Edge</strong> 中打开（微信扫码请点右上角「在浏览器中打开」），菜单点「添加到主屏幕」；若需完整独立 App「安装应用」，点手机端顶栏「安装 App」一键复制 Chrome 局域网安全源设置。
                </p>
                <p className="text-[11px] text-amber-800/80">
                  电脑端升级后，手机端切回前台会自动提示一键无感刷新更新。
                </p>
              </div>
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
}
