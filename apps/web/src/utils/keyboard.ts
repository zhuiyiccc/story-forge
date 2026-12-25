/**
 * Detects whether a React or native KeyboardEvent occurred while an IME
 * (e.g. macOS / Windows / iOS Chinese Pinyin, Japanese, Korean) composition
 * session is active. Pressing Enter / Tab / Escape / Arrow keys during active
 * composition confirms or navigates IME candidates and must NOT submit forms,
 * trigger LLM calls, or close modals.
 */
export interface ComposableKeyEventLike {
  isComposing?: boolean;
  keyCode?: number;
  nativeEvent?: {
    isComposing?: boolean;
    keyCode?: number;
  };
}

export function isImeComposing(event: ComposableKeyEventLike): boolean {
  const native = event.nativeEvent;
  if (native?.isComposing || event.isComposing) {
    return true;
  }
  // Legacy / Safari IME composition keyCode fallback (229 = Process key)
  if (native?.keyCode === 229 || event.keyCode === 229) {
    return true;
  }
  return false;
}
