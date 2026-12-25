import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../api";
import type { DesktopUpdateState, UpdateCheckResult } from "../types";

export interface AppUpdaterController {
  isDesktop: boolean;
  currentVersion: string;
  checking: boolean;
  feedbackMessage: string | null;
  dismissed: boolean;
  dismiss: () => void;

  // Desktop Electron native/self-replace/installer updater
  desktopState: DesktopUpdateState | null;
  downloadDesktopUpdate: () => Promise<void>;
  installDesktopUpdate: () => Promise<void>;
  setDesktopAutoInstall: (enabled: boolean) => Promise<void>;
  openReleasePage: () => Promise<void>;

  // Mobile / Web PWA hot-update
  pwaUpdateAvailable: boolean;
  pwaLatestVersion: string | null;
  pwaUpdating: boolean;
  applyPwaUpdate: () => Promise<void>;

  // Remote GitHub release check (for Web/Mobile informing about newer host release)
  remoteRelease: UpdateCheckResult | null;

  // Trigger manual check (Desktop or Mobile/Web)
  checkForUpdates: () => Promise<void>;
}

const PWA_POLL_INTERVAL_MS = 5 * 60 * 1000;

export interface UseAppUpdaterOptions {
  deferAutoReload?: boolean;
}

export function useAppUpdater(options: UseAppUpdaterOptions = {}): AppUpdaterController {
  const deferAutoReloadRef = useRef(Boolean(options.deferAutoReload));
  deferAutoReloadRef.current = Boolean(options.deferAutoReload);
  const desktopBridge = typeof window !== "undefined" ? window.storyForgeDesktop : undefined;
  const isDesktop = Boolean(desktopBridge?.isDesktop && desktopBridge?.updater);

  const currentVersion =
    typeof __APP_VERSION__ === "string" && __APP_VERSION__ ? __APP_VERSION__ : "0.4.0";
  const currentBuildId =
    typeof __APP_BUILD_ID__ === "string" && __APP_BUILD_ID__ ? __APP_BUILD_ID__ : "dev";

  const [desktopState, setDesktopState] = useState<DesktopUpdateState | null>(null);
  const [pwaUpdateAvailable, setPwaUpdateAvailable] = useState(false);
  const [pwaLatestVersion, setPwaLatestVersion] = useState<string | null>(null);
  const [pwaUpdating, setPwaUpdating] = useState(false);
  const [remoteRelease, setRemoteRelease] = useState<UpdateCheckResult | null>(null);
  const [checking, setChecking] = useState(false);
  const [feedbackMessage, setFeedbackMessage] = useState<string | null>(null);
  const [dismissed, setDismissed] = useState(false);

  const swRegRef = useRef<ServiceWorkerRegistration | null>(null);
  const reloadingRef = useRef(false);
  const applyingPwaUpdateRef = useRef(false);
  const hadControllerRef = useRef(
    typeof navigator !== "undefined" &&
      "serviceWorker" in navigator &&
      Boolean(navigator.serviceWorker.controller),
  );
  const feedbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showTransientFeedback = useCallback((msg: string) => {
    setFeedbackMessage(msg);
    if (feedbackTimerRef.current) clearTimeout(feedbackTimerRef.current);
    feedbackTimerRef.current = setTimeout(() => {
      setFeedbackMessage(null);
    }, 4500);
  }, []);

  // 1. Desktop Electron IPC wiring
  useEffect(() => {
    if (!isDesktop || !desktopBridge?.updater) return;
    let active = true;

    void desktopBridge.updater.getState().then((state) => {
      if (active) setDesktopState(state);
    });

    const unsubscribe = desktopBridge.updater.onStateChange((next) => {
      if (!active) return;
      setDesktopState(next);
      if (next.status === "available" || next.status === "downloaded") {
        setDismissed(false);
      }
      if (next.status !== "checking") {
        setChecking(false);
      }
    });

    return () => {
      active = false;
      unsubscribe();
    };
  }, [isDesktop, desktopBridge]);

  // 2. Mobile / Web PWA check helper (SW update + /version.json buildId diff + host release check)
  const probeWebAndPwa = useCallback(
    async (options: { forceRemote?: boolean; notifyUpToDate?: boolean } = {}) => {
      if (isDesktop) return;

      let foundLocalPwaUpdate = false;

      // 2a. Ask browser to check sw.js byte-for-byte
      if (swRegRef.current) {
        try {
          await swRegRef.current.update();
          if (swRegRef.current.waiting) {
            foundLocalPwaUpdate = true;
            setPwaUpdateAvailable(true);
            setDismissed(false);
          }
        } catch {
          // Offline or SW blocked; continue to version.json probe
        }
      }

      // 2b. Compare deployed /version.json buildId against running JS bundle
      const remoteVer = await api.fetchWebVersion();
      if (
        remoteVer &&
        remoteVer.buildId &&
        !remoteVer.buildId.endsWith("-dev") &&
        !currentBuildId.endsWith("-dev") &&
        remoteVer.buildId !== currentBuildId
      ) {
        foundLocalPwaUpdate = true;
        setPwaLatestVersion(remoteVer.version);
        setPwaUpdateAvailable(true);
        setDismissed(false);
      } else if (remoteVer?.version) {
        setPwaLatestVersion(remoteVer.version);
      }

      // 2c. Check if host computer has a newer GitHub Release
      let hostHasUpdate = false;
      try {
        const check = await api.checkUpdate(Boolean(options.forceRemote));
        setRemoteRelease(check);
        if (check.hasUpdate) {
          hostHasUpdate = true;
          if (options.notifyUpToDate) {
            setDismissed(false);
          }
        }
      } catch {
        // Offline / local-only mode
      }

      if (options.notifyUpToDate && !foundLocalPwaUpdate && !hostHasUpdate) {
        showTransientFeedback(`当前已是最新版本 v${currentVersion}`);
      }
    },
    [isDesktop, currentBuildId, currentVersion, showTransientFeedback],
  );

  // 3. Register Service Worker & lifecycle listeners for Mobile PWA / Web
  useEffect(() => {
    if (isDesktop) return;

    const handleControllerChange = () => {
      // First-time SW install claiming an initially uncontrolled tab must NOT force-reload the page
      if (!hadControllerRef.current && !applyingPwaUpdateRef.current) {
        hadControllerRef.current = true;
        return;
      }
      // Never auto-reload over unsaved author drafts unless the user explicitly clicked "立即刷新更新"
      if (deferAutoReloadRef.current && !applyingPwaUpdateRef.current) {
        setPwaUpdateAvailable(true);
        setDismissed(false);
        return;
      }
      if (reloadingRef.current) return;
      reloadingRef.current = true;
      window.location.reload();
    };

    if ("serviceWorker" in navigator && import.meta.env.PROD) {
      navigator.serviceWorker.addEventListener("controllerchange", handleControllerChange);

      void navigator.serviceWorker
        .register("/sw.js", { updateViaCache: "none" })
        .then((reg) => {
          swRegRef.current = reg;
          if (reg.waiting) {
            setPwaUpdateAvailable(true);
            setDismissed(false);
          }
          reg.addEventListener("updatefound", () => {
            const installing = reg.installing;
            if (!installing) return;
            installing.addEventListener("statechange", () => {
              if (installing.state === "installed" && navigator.serviceWorker.controller) {
                setPwaUpdateAvailable(true);
                setDismissed(false);
              }
            });
          });
        })
        .catch(() => {
          // Ignore SW registration failure on insecure LAN HTTP origins; version.json probe still works!
        });
    }

    // Initial check shortly after mount
    const startupTimer = setTimeout(() => {
      void probeWebAndPwa({ forceRemote: false, notifyUpToDate: false });
    }, 2500);

    // Re-check whenever user switches back to the mobile PWA or reconnects Wi-Fi
    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        void probeWebAndPwa({ forceRemote: false, notifyUpToDate: false });
      }
    };
    const onOnline = () => {
      void probeWebAndPwa({ forceRemote: false, notifyUpToDate: false });
    };

    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("online", onOnline);
    const interval = setInterval(() => {
      void probeWebAndPwa({ forceRemote: false, notifyUpToDate: false });
    }, PWA_POLL_INTERVAL_MS);

    return () => {
      clearTimeout(startupTimer);
      clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("online", onOnline);
      if ("serviceWorker" in navigator) {
        navigator.serviceWorker.removeEventListener("controllerchange", handleControllerChange);
      }
    };
  }, [isDesktop, probeWebAndPwa]);

  useEffect(() => {
    return () => {
      if (feedbackTimerRef.current) clearTimeout(feedbackTimerRef.current);
    };
  }, []);

  const checkForUpdates = useCallback(async () => {
    setChecking(true);
    setDismissed(false);
    try {
      if (isDesktop && desktopBridge?.updater) {
        const next = await desktopBridge.updater.checkForUpdates();
        setDesktopState(next);
        if (next.status === "up_to_date") {
          showTransientFeedback(`已是最新版本 v${next.currentVersion}`);
        } else if (next.status === "error") {
          showTransientFeedback(next.error ?? "检查更新失败");
        }
      } else {
        await probeWebAndPwa({ forceRemote: true, notifyUpToDate: true });
      }
    } finally {
      setChecking(false);
    }
  }, [isDesktop, desktopBridge, probeWebAndPwa, showTransientFeedback]);

  const downloadDesktopUpdate = useCallback(async () => {
    if (!desktopBridge?.updater) return;
    setDismissed(false);
    const next = await desktopBridge.updater.downloadUpdate();
    setDesktopState(next);
  }, [desktopBridge]);

  const installDesktopUpdate = useCallback(async () => {
    if (!desktopBridge?.updater) return;
    await desktopBridge.updater.installUpdate();
  }, [desktopBridge]);

  const setDesktopAutoInstall = useCallback(
    async (enabled: boolean) => {
      if (!desktopBridge?.updater?.setAutoInstallOnReady) return;
      const next = await desktopBridge.updater.setAutoInstallOnReady(enabled);
      setDesktopState(next);
    },
    [desktopBridge],
  );

  const openReleasePage = useCallback(async () => {
    if (desktopBridge?.updater) {
      await desktopBridge.updater.openReleasePage();
      return;
    }
    const url = remoteRelease?.releaseUrl ?? "https://github.com/zhuiyiccc/story-forge/releases";
    window.open(url, "_blank", "noopener,noreferrer");
  }, [desktopBridge, remoteRelease]);

  const applyPwaUpdate = useCallback(async () => {
    setPwaUpdating(true);
    applyingPwaUpdateRef.current = true;
    try {
      const reg = swRegRef.current;
      if (reg?.waiting) {
        // Activate the waiting SW directly; its activate event deletes older story-forge-shell-* caches
        // while keeping the newly installed precache intact!
        reg.waiting.postMessage({ type: "SKIP_WAITING" });
        // Fallback reload in case controllerchange doesn't fire within 900ms
        setTimeout(() => {
          if (!reloadingRef.current) {
            reloadingRef.current = true;
            window.location.reload();
          }
        }, 900);
        return;
      }

      const activeSw = reg?.active ?? navigator.serviceWorker?.controller;
      if (activeSw) {
        await new Promise<void>((resolve) => {
          const channel = new MessageChannel();
          const timeout = setTimeout(resolve, 400);
          channel.port1.onmessage = () => {
            clearTimeout(timeout);
            resolve();
          };
          activeSw.postMessage({ type: "CLEAR_CACHES" }, [channel.port2]);
        });
      }
      // Clear Cache Storage directly as belt-and-suspenders (covers HTTP LAN without SW)
      if ("caches" in window) {
        const keys = await caches.keys();
        await Promise.all(
          keys.filter((k) => k.startsWith("story-forge-shell-")).map((k) => caches.delete(k)),
        );
      }
      window.location.reload();
    } catch {
      window.location.reload();
    }
  }, []);

  return {
    isDesktop,
    currentVersion: desktopState?.currentVersion ?? currentVersion,
    checking: checking || desktopState?.status === "checking",
    feedbackMessage,
    dismissed,
    dismiss: () => setDismissed(true),
    desktopState,
    downloadDesktopUpdate,
    installDesktopUpdate,
    setDesktopAutoInstall,
    openReleasePage,
    pwaUpdateAvailable,
    pwaLatestVersion,
    pwaUpdating,
    applyPwaUpdate,
    remoteRelease,
    checkForUpdates,
  };
}
