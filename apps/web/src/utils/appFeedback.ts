export interface ConfirmDialogRequest {
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: "default" | "warning" | "danger";
}

export type ToastTone = "info" | "success" | "error";

export interface ToastItem {
  id: string;
  message: string;
  tone: ToastTone;
}

type ConfirmListener = (req: ConfirmDialogRequest, resolve: (ok: boolean) => void) => void;
type ToastListener = (item: ToastItem) => void;

let confirmListener: ConfirmListener | null = null;
const toastListeners = new Set<ToastListener>();

export function registerConfirmListener(listener: ConfirmListener | null): void {
  confirmListener = listener;
}

export function subscribeToasts(listener: ToastListener): () => void {
  toastListeners.add(listener);
  return () => {
    toastListeners.delete(listener);
  };
}

/**
 * In-app themed replacement for `window.confirm(...)`.
 * Resolves to `true` on confirm, `false` on cancel / Escape / backdrop dismissal.
 */
export function confirmDialog(req: ConfirmDialogRequest): Promise<boolean> {
  if (!confirmListener) {
    return Promise.resolve(false);
  }
  return new Promise<boolean>((resolve) => {
    confirmListener?.(req, resolve);
  });
}

/**
 * Non-blocking in-app replacement for `window.alert(...)`.
 */
export function notifyToast(message: string, tone: ToastTone = "error"): void {
  const item: ToastItem = {
    id: `toast_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    message,
    tone,
  };
  for (const listener of toastListeners) {
    listener(item);
  }
}
