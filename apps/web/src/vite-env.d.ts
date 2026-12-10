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
  mode: "native" | "installer";
  currentVersion: string;
  latestVersion?: string;
  releaseNotes?: string;
  releaseUrl: string;
  downloadUrl?: string;
  downloadedFilePath?: string;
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
  updater?: {
    getState: () => Promise<DesktopUpdateStateBridge>;
    checkForUpdates: () => Promise<DesktopUpdateStateBridge>;
    downloadUpdate: () => Promise<DesktopUpdateStateBridge>;
    installUpdate: () => Promise<boolean>;
    openReleasePage: () => Promise<boolean>;
    onStateChange: (callback: (state: DesktopUpdateStateBridge) => void) => () => void;
  };
}

interface Window {
  storyForgeDesktop?: StoryForgeDesktopBridge;
}
