import { useEffect, useRef, useState } from "react";
import { AlertTriangle, CheckCircle2, Info, X } from "lucide-react";
import {
  registerConfirmListener,
  subscribeToasts,
  type ConfirmDialogRequest,
  type ToastItem,
} from "../../utils/appFeedback";
import { ModalShell } from "./ModalShell";

interface ActiveConfirm {
  req: ConfirmDialogRequest;
  resolve: (ok: boolean) => void;
}

export function FeedbackHost() {
  const [confirmQueue, setConfirmQueue] = useState<ActiveConfirm[]>([]);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const timersRef = useRef<Map<string, number>>(new Map());

  useEffect(() => {
    registerConfirmListener((req, resolve) => {
      setConfirmQueue((prev) => [...prev, { req, resolve }]);
    });
    const unsubToast = subscribeToasts((item) => {
      setToasts((prev) => [...prev.slice(-3), item]);
      const timer = window.setTimeout(() => {
        timersRef.current.delete(item.id);
        setToasts((prev) => prev.filter((t) => t.id !== item.id));
      }, 5200);
      timersRef.current.set(item.id, timer);
    });
    return () => {
      registerConfirmListener(null);
      unsubToast();
      for (const timer of timersRef.current.values()) {
        window.clearTimeout(timer);
      }
      timersRef.current.clear();
    };
  }, []);

  const currentConfirm = confirmQueue[0] ?? null;

  const finishConfirm = (accepted: boolean) => {
    if (!currentConfirm) return;
    currentConfirm.resolve(accepted);
    setConfirmQueue((prev) => prev.slice(1));
  };

  const dismissToast = (id: string) => {
    const timer = timersRef.current.get(id);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      timersRef.current.delete(id);
    }
    setToasts((prev) => prev.filter((t) => t.id !== id));
  };

  const tone = currentConfirm?.req.tone ?? "default";

  return (
    <>
      <ModalShell
        open={Boolean(currentConfirm)}
        label={currentConfirm?.req.title ?? "确认操作"}
        testId="app-confirm-dialog"
        onClose={() => finishConfirm(false)}
        panelClassName="w-full max-w-md rounded-2xl bg-white p-5 text-stone-900 shadow-2xl"
      >
        {currentConfirm && (
          <div>
            <div className="flex items-start gap-3">
              <div
                className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${
                  tone === "danger"
                    ? "bg-rose-50 text-rose-700"
                    : tone === "warning"
                      ? "bg-amber-50 text-amber-800"
                      : "bg-stone-100 text-stone-700"
                }`}
              >
                <AlertTriangle className="h-4.5 w-4.5" aria-hidden="true" />
              </div>
              <div className="min-w-0 flex-1">
                <h2 className="text-balance text-sm font-bold text-stone-900">
                  {currentConfirm.req.title}
                </h2>
                <p className="mt-1.5 whitespace-pre-line text-xs leading-relaxed text-stone-600">
                  {currentConfirm.req.message}
                </p>
              </div>
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                data-testid="app-confirm-cancel"
                onClick={() => finishConfirm(false)}
                className="rounded-xl border border-stone-200 bg-white px-3.5 py-2 text-xs font-medium text-stone-700 transition hover:bg-stone-50"
              >
                {currentConfirm.req.cancelLabel ?? "取消"}
              </button>
              <button
                type="button"
                data-testid="app-confirm-ok"
                data-autofocus
                onClick={() => finishConfirm(true)}
                className={`rounded-xl px-4 py-2 text-xs font-semibold transition ${
                  tone === "danger"
                    ? "bg-rose-700 text-white hover:bg-rose-800 dark:bg-rose-600 dark:hover:bg-rose-500"
                    : tone === "warning"
                      ? "bg-amber-700 text-white hover:bg-amber-800"
                      : "bg-stone-900 text-amber-50 hover:bg-stone-800"
                }`}
              >
                {currentConfirm.req.confirmLabel ?? "确定"}
              </button>
            </div>
          </div>
        )}
      </ModalShell>

      {toasts.length > 0 && (
        <div
          data-testid="app-toast-region"
          role="status"
          aria-live="polite"
          className="sf-studio-surface pointer-events-none fixed right-4 bottom-20 z-50 flex w-full max-w-sm flex-col gap-2 sm:bottom-5"
        >
          {toasts.map((t) => (
            <div
              key={t.id}
              className={`sf-pop-in pointer-events-auto flex items-start gap-2.5 rounded-2xl border px-3.5 py-2.5 text-xs shadow-xl ${
                t.tone === "error"
                  ? "border-rose-200 bg-rose-50 text-rose-900"
                  : t.tone === "success"
                    ? "border-emerald-200 bg-emerald-50 text-emerald-900"
                    : "border-stone-200 bg-white text-stone-900"
              }`}
            >
              {t.tone === "error" ? (
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" aria-hidden="true" />
              ) : t.tone === "success" ? (
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" aria-hidden="true" />
              ) : (
                <Info className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" aria-hidden="true" />
              )}
              <span className="min-w-0 flex-1 leading-relaxed wrap-anywhere">{t.message}</span>
              <button
                type="button"
                aria-label="关闭通知"
                title="关闭通知"
                onClick={() => dismissToast(t.id)}
                className="shrink-0 rounded p-0.5 opacity-70 transition hover:opacity-100"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          ))}
        </div>
      )}
    </>
  );
}
