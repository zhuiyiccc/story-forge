import { useCallback, useEffect, useState } from "react";

interface BeforeInstallPromptEvent extends Event {
  readonly platforms?: string[];
  prompt(): Promise<void>;
  readonly userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
}

export interface PwaInstallState {
  isDesktopApp: boolean;
  isStandalone: boolean;
  isAndroid: boolean;
  isIOS: boolean;
  isMobile: boolean;
  isInAppWebView: boolean;
  isSecureContext: boolean;
  origin: string;
  canPromptInstall: boolean;
  installed: boolean;
  shouldShowInstallEntry: boolean;
  promptInstall: () => Promise<"accepted" | "dismissed" | "unavailable">;
}

function detectStandalone(): boolean {
  if (typeof window === "undefined") return false;
  const nav = navigator as Navigator & { standalone?: boolean };
  return (
    Boolean(window.matchMedia?.("(display-mode: standalone)")?.matches) ||
    Boolean(window.matchMedia?.("(display-mode: fullscreen)")?.matches) ||
    nav.standalone === true
  );
}

export function usePwaInstall(): PwaInstallState {
  const isDesktopApp =
    typeof window !== "undefined" && Boolean(window.storyForgeDesktop?.isDesktop);
  const ua = typeof navigator !== "undefined" ? navigator.userAgent : "";
  const isAndroid = /android/i.test(ua);
  const isIOS = /iphone|ipad|ipod/i.test(ua);
  const isMobile = isAndroid || isIOS || /mobile/i.test(ua);
  const isInAppWebView = /micromessenger|alipay|dingtalk|qq\/|weibo|baiduboxapp/i.test(ua);
  const isSecureContext = typeof window !== "undefined" ? Boolean(window.isSecureContext) : false;
  const origin = typeof window !== "undefined" ? window.location.origin : "";

  const [isStandalone, setIsStandalone] = useState<boolean>(() => detectStandalone());
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [installed, setInstalled] = useState<boolean>(false);

  useEffect(() => {
    if (typeof window === "undefined" || isDesktopApp) return;

    const handleBeforeInstall = (ev: Event) => {
      ev.preventDefault();
      setDeferredPrompt(ev as BeforeInstallPromptEvent);
    };

    const handleAppInstalled = () => {
      setDeferredPrompt(null);
      setInstalled(true);
      setIsStandalone(true);
    };

    const media = window.matchMedia?.("(display-mode: standalone)");
    const handleMediaChange = () => setIsStandalone(detectStandalone());

    window.addEventListener("beforeinstallprompt", handleBeforeInstall);
    window.addEventListener("appinstalled", handleAppInstalled);
    media?.addEventListener?.("change", handleMediaChange);

    return () => {
      window.removeEventListener("beforeinstallprompt", handleBeforeInstall);
      window.removeEventListener("appinstalled", handleAppInstalled);
      media?.removeEventListener?.("change", handleMediaChange);
    };
  }, [isDesktopApp]);

  const promptInstall = useCallback(async (): Promise<"accepted" | "dismissed" | "unavailable"> => {
    if (!deferredPrompt) return "unavailable";
    try {
      await deferredPrompt.prompt();
      const choice = await deferredPrompt.userChoice;
      if (choice.outcome === "accepted") {
        setDeferredPrompt(null);
        setInstalled(true);
      }
      return choice.outcome;
    } catch {
      return "unavailable";
    }
  }, [deferredPrompt]);

  const shouldShowInstallEntry = !isDesktopApp && !isStandalone && !installed;

  return {
    isDesktopApp,
    isStandalone,
    isAndroid,
    isIOS,
    isMobile,
    isInAppWebView,
    isSecureContext,
    origin,
    canPromptInstall: deferredPrompt !== null,
    installed,
    shouldShowInstallEntry,
    promptInstall,
  };
}
