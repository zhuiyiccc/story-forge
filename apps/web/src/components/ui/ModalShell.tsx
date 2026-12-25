import { useEffect, useRef, type ReactNode } from "react";
import { isImeComposing } from "../../utils/keyboard";

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(", ");

export interface ModalShellProps {
  open: boolean;
  label: string;
  onClose: () => void;
  children: ReactNode;
  panelClassName?: string;
  backdropClassName?: string;
  align?: "center" | "top";
  closeOnBackdrop?: boolean;
  closeOnEscape?: boolean;
  preservePanelTheme?: boolean;
  testId?: string;
}

/**
 * Accessible dialog shell implementing WCAG 2.2 AA dialog semantics:
 * - role="dialog" + aria-modal="true" + aria-label
 * - Keyboard Tab / Shift+Tab focus trap
 * - Escape key dismissal (IME-safe)
 * - Automatic focus restoration to the invoking control on close
 * - Seamless 3-theme adaptation via `.sf-studio-surface` and `--sf-scrim`
 */
export function ModalShell({
  open,
  label,
  onClose,
  children,
  panelClassName = "w-full max-w-lg rounded-2xl bg-white p-6 text-stone-900 shadow-2xl",
  backdropClassName = "",
  align = "center",
  closeOnBackdrop = true,
  closeOnEscape = true,
  preservePanelTheme = false,
  testId,
}: ModalShellProps) {
  const panelRef = useRef<HTMLDivElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return;

    const previouslyFocused =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;

    const rafId = window.requestAnimationFrame(() => {
      const panel = panelRef.current;
      if (!panel) return;
      if (panel.contains(document.activeElement)) return;
      const autoFocused = panel.querySelector<HTMLElement>("[autofocus], [data-autofocus]");
      if (autoFocused) {
        autoFocused.focus({ preventScroll: true });
        return;
      }
      const firstFocusable = panel.querySelector<HTMLElement>(FOCUSABLE_SELECTOR);
      if (firstFocusable) {
        firstFocusable.focus({ preventScroll: true });
      } else {
        panel.focus({ preventScroll: true });
      }
    });

    const onKeyDown = (e: KeyboardEvent) => {
      if (isImeComposing(e)) return;

      if (e.key === "Escape" && closeOnEscape) {
        e.preventDefault();
        e.stopPropagation();
        onCloseRef.current();
        return;
      }

      if (e.key !== "Tab") return;
      const panel = panelRef.current;
      if (!panel) return;

      const focusables = Array.from(
        panel.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
      ).filter((el) => el.offsetParent !== null || el.getClientRects().length > 0);

      if (focusables.length === 0) {
        e.preventDefault();
        panel.focus();
        return;
      }

      const first = focusables[0]!;
      const last = focusables[focusables.length - 1]!;
      const active = document.activeElement as HTMLElement | null;

      if (e.shiftKey) {
        if (!active || active === first || !panel.contains(active)) {
          e.preventDefault();
          last.focus();
        }
      } else if (!active || active === last || !panel.contains(active)) {
        e.preventDefault();
        first.focus();
      }
    };

    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener("keydown", onKeyDown, true);
      if (previouslyFocused && previouslyFocused.isConnected) {
        previouslyFocused.focus({ preventScroll: true });
      }
    };
  }, [open, closeOnEscape]);

  if (!open) return null;

  return (
    <div
      data-testid={testId}
      className={`fixed inset-0 z-50 flex justify-center bg-[var(--sf-scrim)] p-3 backdrop-blur-xs sm:p-5 ${
        align === "top" ? "items-start pt-[10vh]" : "items-center"
      } ${preservePanelTheme ? "" : "sf-studio-surface"} ${backdropClassName}`}
      onClick={() => {
        if (closeOnBackdrop) onClose();
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        tabIndex={-1}
        className={`sf-pop-in border border-[var(--sf-border)] focus:outline-none ${panelClassName}`}
        onClick={(e) => e.stopPropagation()}
      >
        {children}
      </div>
    </div>
  );
}
