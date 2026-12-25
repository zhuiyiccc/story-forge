import { useEffect, useState } from "react";
import {
  Check,
  Copy,
  KeyRound,
  Loader2,
  Power,
  QrCode,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Wifi,
  X,
} from "lucide-react";
import { api } from "../api";
import type { NetworkQrInfo } from "../types";
import { ModalShell } from "./ui/ModalShell";

interface QrPairingModalProps {
  open: boolean;
  onClose: () => void;
}

export function QrPairingModal({ open, onClose }: QrPairingModalProps) {
  const [info, setInfo] = useState<NetworkQrInfo | null>(null);
  const [loading, setLoading] = useState(false);
  const [toggling, setToggling] = useState(false);
  const [rotating, setRotating] = useState(false);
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

  const lanEnabled = Boolean(info?.lanEnabled);

  const handleToggleLan = async (nextEnabled: boolean) => {
    setToggling(true);
    setError(null);
    try {
      const res = await api.setLanSharing({
        enabled: nextEnabled,
        url: info?.preferredUrl,
      });
      setInfo(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setToggling(false);
    }
  };

  const handleRotateCode = async () => {
    if (!info) return;
    setRotating(true);
    setError(null);
    try {
      const res = await api.setLanSharing({
        enabled: true,
        rotateCode: true,
        url: info.preferredUrl,
      });
      setInfo(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setRotating(false);
    }
  };

  const copyUrl = async () => {
    if (!info) return;
    const text = lanEnabled ? (info.pairingUrl ?? info.preferredUrl) : info.preferredUrl;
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
    <ModalShell
      open={open}
      label="手机 / 平板扫码配对"
      onClose={onClose}
      panelClassName="w-full max-w-md rounded-2xl bg-white p-6 text-stone-900 shadow-2xl"
    >
        <div className="flex items-center justify-between border-b border-stone-100 pb-3">
          <div className="flex items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-stone-900 text-amber-400">
              <QrCode className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-base font-bold text-stone-900">手机 / 平板扫码直连追更</h2>
              <p className="text-xs text-stone-500">同一 Wi-Fi 下扫码配对直连，支持添加到主屏幕（PWA）</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            title="关闭手机扫码弹窗"
            aria-label="关闭手机扫码弹窗"
            className="rounded-lg p-1.5 text-stone-400 hover:bg-stone-100 hover:text-stone-700"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="mt-4 flex flex-col items-center">
          {loading ? (
            <div className="flex h-60 items-center justify-center text-sm text-stone-500">
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              正在读取局域网安全状态…
            </div>
          ) : error ? (
            <div className="w-full rounded-xl bg-rose-50 px-4 py-3 text-xs text-rose-700">{error}</div>
          ) : info ? (
            <>
              <div className="flex w-full items-center justify-between gap-3 rounded-xl border border-stone-200 bg-stone-50 px-3.5 py-2.5 text-xs">
                <div className="flex items-center gap-2">
                  <ShieldCheck
                    className={`h-4 w-4 shrink-0 ${lanEnabled ? "text-emerald-600" : "text-stone-500"}`}
                  />
                  <div>
                    <div className="font-semibold text-stone-900">
                      {lanEnabled ? "局域网共享已开启（扫码/PIN 鉴权保护中）" : "仅本机安全模式（127.0.0.1）"}
                    </div>
                    <div className="text-[11px] text-stone-500">
                      {lanEnabled
                        ? "陌生设备未扫码或无 6 位配对码无法访问书库"
                        : "默认不监听局域网网卡，杜绝公共 Wi-Fi 未授权访问"}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={toggling}
                  onClick={() => void handleToggleLan(!lanEnabled)}
                  className={`inline-flex shrink-0 items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition disabled:opacity-50 ${
                    lanEnabled
                      ? "border border-stone-300 bg-white text-stone-700 hover:bg-stone-100"
                      : "bg-stone-900 text-white hover:bg-stone-800"
                  }`}
                >
                  {toggling ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Power className="h-3.5 w-3.5" />
                  )}
                  {lanEnabled ? "关闭共享" : "开启共享"}
                </button>
              </div>

              {!lanEnabled ? (
                <div className="mt-4 flex w-full flex-col items-center rounded-2xl border border-dashed border-stone-300 bg-stone-50/70 px-5 py-7 text-center">
                  <Smartphone className="h-8 w-8 text-amber-600" />
                  <h3 className="mt-2.5 text-sm font-bold text-stone-900">按需开启局域网手机追更</h3>
                  <p className="mt-1.5 text-xs leading-relaxed text-stone-600">
                    开启后将切换监听局域网，并自动生成专属<strong>一次性配对二维码</strong>与<strong>6 位动态配对码</strong>。关闭共享时已配对会话将立即失效。
                  </p>
                  <button
                    type="button"
                    disabled={toggling}
                    onClick={() => void handleToggleLan(true)}
                    className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-stone-900 px-4 py-2.5 text-xs font-semibold text-white shadow-xs hover:bg-stone-800 disabled:opacity-50"
                  >
                    {toggling ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Wifi className="h-4 w-4 text-amber-400" />
                    )}
                    开启局域网手机追更
                  </button>
                </div>
              ) : (
                <>
                  <div
                    data-sf-static-surface
                    className="mt-4 overflow-hidden rounded-2xl border border-stone-200 bg-white p-3 shadow-xs"
                  >
                    <img
                      src={`data:image/svg+xml;utf8,${encodeURIComponent(info.qrSvg)}`}
                      alt="局域网扫码配对二维码"
                      className="h-56 w-56"
                    />
                  </div>

                  {info.pairingCode && (
                    <div className="mt-3 flex w-full items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50/80 px-3.5 py-2 text-xs">
                      <div className="flex items-center gap-2 text-amber-950">
                        <KeyRound className="h-3.5 w-3.5 shrink-0 text-amber-700" />
                        <span>6 位配对码：</span>
                        <code className="rounded bg-white px-2 py-0.5 font-mono text-sm font-bold tracking-widest text-stone-900 ring-1 ring-amber-200">
                          {info.pairingCode}
                        </code>
                      </div>
                      <button
                        type="button"
                        disabled={rotating}
                        onClick={() => void handleRotateCode()}
                        className="inline-flex items-center gap-1 rounded-lg border border-amber-300 bg-white px-2 py-1 text-[11px] font-medium text-amber-900 hover:bg-amber-100 disabled:opacity-50"
                        title="重置二维码令牌与 6 位配对码并吊销旧会话"
                      >
                        <RefreshCw className={`h-3 w-3 ${rotating ? "animate-spin" : ""}`} />
                        重置配对码
                      </button>
                    </div>
                  )}

                  <div className="mt-3 flex w-full items-center gap-2 rounded-xl border border-stone-200 bg-stone-50 px-3 py-2">
                    <Wifi className="h-4 w-4 shrink-0 text-emerald-600" />
                    <code className="min-w-0 flex-1 truncate font-mono text-xs text-stone-800">
                      {info.pairingUrl ?? info.preferredUrl}
                    </code>
                    <button
                      type="button"
                      onClick={() => void copyUrl()}
                      className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-stone-900 px-2.5 py-1 text-xs font-medium text-white hover:bg-stone-800"
                    >
                      {copied ? (
                        <Check className="h-3.5 w-3.5 text-emerald-400" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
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
                </>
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
    </ModalShell>
  );
}
