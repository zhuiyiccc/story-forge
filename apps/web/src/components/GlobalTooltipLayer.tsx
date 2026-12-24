import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

interface TooltipState {
  text: string;
  left: number;
  top: number;
  placement: "bottom" | "top";
}

const INTERACTIVE_SELECTOR = 'button, a, [role="button"], [data-tooltip]';
const HOVER_DELAY_MS = 160;

function readTooltipText(el: HTMLElement): string {
  const explicit =
    el.getAttribute("data-tooltip") ??
    el.getAttribute("title") ??
    el.getAttribute("data-sf-native-title");
  if (explicit && explicit.trim()) {
    return explicit.trim();
  }
  // Fallback to aria-label for icon buttons so hovering any icon always reveals its Chinese name
  const aria = el.getAttribute("aria-label")?.trim();
  if (aria && el.querySelector("svg")) {
    return aria;
  }
  return "";
}

function suppressNativeTitle(el: HTMLElement): void {
  const nativeTitle = el.getAttribute("title");
  if (nativeTitle) {
    el.setAttribute("data-sf-native-title", nativeTitle);
    el.removeAttribute("title");
  }
}

function restoreNativeTitle(el: HTMLElement | null): void {
  if (!el) return;
  const saved = el.getAttribute("data-sf-native-title");
  if (saved !== null) {
    el.setAttribute("title", saved);
    el.removeAttribute("data-sf-native-title");
  }
}

/**
 * Lightweight app-wide instant hover tooltip layer.
 * Replaces sluggish 1.5s OS native title delays with crisp 160ms tooltips
 * and automatically falls back to `aria-label` on icon buttons.
 */
export function GlobalTooltipLayer() {
  const [tooltip, setTooltip] = useState<TooltipState | null>(null);
  const activeTargetRef = useRef<HTMLElement | null>(null);
  const anchorRectRef = useRef<{ left: number; top: number } | null>(null);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    const clearTimer = () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };

    const hide = () => {
      clearTimer();
      restoreNativeTitle(activeTargetRef.current);
      activeTargetRef.current = null;
      anchorRectRef.current = null;
      setTooltip(null);
    };

    const showFor = (el: HTMLElement, immediate = false) => {
      const text = readTooltipText(el);
      if (!text) {
        hide();
        return;
      }
      if (activeTargetRef.current && activeTargetRef.current !== el) {
        restoreNativeTitle(activeTargetRef.current);
      }
      activeTargetRef.current = el;
      const initialRect = el.getBoundingClientRect();
      anchorRectRef.current = { left: initialRect.left, top: initialRect.top };
      suppressNativeTitle(el);
      clearTimer();

      const computeAndShow = () => {
        if (activeTargetRef.current !== el || !el.isConnected) return;
        const rect = el.getBoundingClientRect();
        if (rect.width === 0 && rect.height === 0) return;
        anchorRectRef.current = { left: rect.left, top: rect.top };

        const vw = window.innerWidth;
        const vh = window.innerHeight;
        const preferTop = rect.bottom + 42 > vh && rect.top > 48;
        const rawCenterX = rect.left + rect.width / 2;
        const clampedX = Math.max(16, Math.min(vw - 16, rawCenterX));
        const top = preferTop ? rect.top - 8 : rect.bottom + 8;

        setTooltip({
          text,
          left: clampedX,
          top,
          placement: preferTop ? "top" : "bottom",
        });
      };

      if (immediate) {
        computeAndShow();
      } else {
        timerRef.current = window.setTimeout(computeAndShow, HOVER_DELAY_MS);
      }
    };

    const findTarget = (raw: EventTarget | null): HTMLElement | null => {
      if (!(raw instanceof Element)) return null;
      const hit = raw.closest(INTERACTIVE_SELECTOR);
      return hit instanceof HTMLElement ? hit : null;
    };

    const onPointerOver = (e: PointerEvent) => {
      if (e.pointerType === "touch") return;
      const target = findTarget(e.target);
      if (!target) {
        if (activeTargetRef.current) hide();
        return;
      }
      if (target === activeTargetRef.current) return;
      showFor(target, false);
    };

    const onPointerOut = (e: PointerEvent) => {
      if (!activeTargetRef.current) return;
      const next = findTarget(e.relatedTarget);
      if (next === activeTargetRef.current) return;
      hide();
    };

    const onFocusIn = (e: FocusEvent) => {
      const target = findTarget(e.target);
      if (!target || !target.matches(":focus-visible")) return;
      showFor(target, false);
    };

    const onFocusOut = () => {
      if (activeTargetRef.current) hide();
    };

    const onScroll = (e: Event) => {
      const active = activeTargetRef.current;
      if (!active) return;
      if (!active.isConnected) {
        hide();
        return;
      }
      // Ignore scroll events from unrelated sibling panes (e.g. chat auto-scroll or chapter restore)
      if (e.target instanceof Node && e.target !== document && !e.target.contains(active)) {
        return;
      }
      const prev = anchorRectRef.current;
      const rect = active.getBoundingClientRect();
      if (prev && Math.abs(rect.left - prev.left) <= 2 && Math.abs(rect.top - prev.top) <= 2) {
        return;
      }
      hide();
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") hide();
    };

    document.addEventListener("pointerover", onPointerOver, true);
    document.addEventListener("pointerout", onPointerOut, true);
    document.addEventListener("pointerdown", hide, true);
    document.addEventListener("focusin", onFocusIn, true);
    document.addEventListener("focusout", onFocusOut, true);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("blur", hide);
    window.addEventListener("keydown", onKeyDown);

    return () => {
      hide();
      document.removeEventListener("pointerover", onPointerOver, true);
      document.removeEventListener("pointerout", onPointerOut, true);
      document.removeEventListener("pointerdown", hide, true);
      document.removeEventListener("focusin", onFocusIn, true);
      document.removeEventListener("focusout", onFocusOut, true);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("blur", hide);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, []);

  if (!tooltip || typeof document === "undefined") return null;

  return createPortal(
    <div
      role="tooltip"
      data-testid="global-tooltip"
      style={{
        left: `${tooltip.left}px`,
        top: `${tooltip.top}px`,
        transform:
          tooltip.placement === "top"
            ? "translate(-50%, -100%)"
            : "translate(-50%, 0)",
      }}
      className="pointer-events-none fixed z-[9999] max-w-[280px] rounded-lg bg-stone-900/95 px-2.5 py-1.5 text-[11px] font-medium leading-snug text-amber-50 shadow-lg ring-1 ring-white/15 backdrop-blur-xs"
    >
      {tooltip.text}
    </div>,
    document.body,
  );
}
