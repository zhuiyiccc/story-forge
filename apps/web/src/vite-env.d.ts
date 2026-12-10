/// <reference types="vite/client" />

declare const __APP_VERSION__: string;
declare const __APP_BUILD_ID__: string;

interface DesktopUpdateStateBridge {
  status:
    | "idle"
    | "checking"
    | "available"
    | "downloading"
    | "downloaded"
    | "up_to_date"
    | "error";
  mode: "native" | "self_replace" | "installer";
  currentVersion: string;
  latestVersion?: string;
  releaseNotes?: string;
  releaseUrl: string;
  downloadUrl?: string;
  downloadedFilePath?: string;
  detail?: string;
  autoInstallOnReady?: boolean;
  percent?: number;
  transferred?: number;
  total?: number;
  bytesPerSecond?: number;
  checkedAt?: string;
  error?: string;
}

interface StoryForgeDesktopBridge {
  isDesktop: boolean;
  platform: string;
  pickFolder?: (options?: { title?: string; defaultPath?: string }) => Promise<string | null>;
  updater?: {
    getState: () => Promise<DesktopUpdateStateBridge>;
    checkForUpdates: () => Promise<DesktopUpdateStateBridge>;
    downloadUpdate: () => Promise<DesktopUpdateStateBridge>;
    installUpdate: () => Promise<boolean>;
    setAutoInstallOnReady?: (enabled: boolean) => Promise<DesktopUpdateStateBridge>;
    openReleasePage: () => Promise<boolean>;
    onStateChange: (callback: (state: DesktopUpdateStateBridge) => void) => () => void;
  };
}

interface Window {
  storyForgeDesktop?: StoryForgeDesktopBridge;
}
