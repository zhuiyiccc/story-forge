import type { MutableRefObject } from "react";
import { RangeSetBuilder, StateEffect, StateField } from "@codemirror/state";
import {
  Decoration,
  EditorView,
  GutterMarker,
  WidgetType,
  gutter,
  type DecorationSet,
} from "@codemirror/view";
import type { FontSize, InlineRewriteAction, ReadingTheme } from "../../../types";
import { buildParagraphSpans } from "../../../utils/editorDiagnostics";

export interface InlineDiffEntry {
  key: string;
  source: "proposal" | "cmdk";
  proposalId?: string;
  hunkId?: string;
  label: string;
  reason?: string;
  mode: "replace" | "insert_after" | "delete";
  from: number;
  to: number;
  anchorPos: number;
  afterText: string;
  busy?: boolean;
}

export interface CmdKPreviewState {
  from: number;
  to: number;
  originalText: string;
  rewrittenText: string;
  action: InlineRewriteAction;
  customInstruction?: string;
}

export interface SearchHighlightState {
  matches: Array<{ from: number; to: number }>;
  activeIndex: number;
}

export const setInlineDiffsEffect = StateEffect.define<InlineDiffEntry[]>();
export const setFlashRangeEffect = StateEffect.define<{ from: number; to: number } | null>();
export const setGhostTextEffect = StateEffect.define<{ pos: number; text: string } | null>();
export const setSearchMatchesEffect = StateEffect.define<SearchHighlightState | null>();

class GhostTextWidget extends WidgetType {
  constructor(
    private readonly text: string,
    private readonly onAccept: () => void,
  ) {
    super();
  }

  eq(other: GhostTextWidget): boolean {
    return this.text === other.text;
  }

  toDOM(): HTMLElement {
    const span = document.createElement("span");
    span.className = "cm-ghost-text";
    span.setAttribute("data-testid", "cm-ghost-text");
    span.textContent = this.text;

    const hint = document.createElement("span");
    hint.className = "cm-ghost-hint";
    hint.textContent = "Tab 采纳 · Esc 取消";
    hint.addEventListener("mousedown", (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.onAccept();
    });
    span.appendChild(hint);
    return span;
  }

  ignoreEvent(): boolean {
    return true;
  }
}

class ParagraphNumberMarker extends GutterMarker {
  constructor(private readonly label: string) {
    super();
  }
  eq(other: ParagraphNumberMarker): boolean {
    return this.label === other.label;
  }
  toDOM(): HTMLElement {
    const el = document.createElement("span");
    el.className = "cm-para-marker";
    el.textContent = this.label;
    return el;
  }
}

export function createParagraphGutter() {
  return gutter({
    class: "cm-para-gutter",
    markers(view) {
      const docText = view.state.doc.toString();
      const spans = buildParagraphSpans(docText);
      const builder = new RangeSetBuilder<GutterMarker>();
      for (const sp of spans) {
        const line = view.state.doc.lineAt(sp.from);
        builder.add(line.from, line.from, new ParagraphNumberMarker(`P${sp.paragraphIndex + 1}`));
      }
      return builder.finish();
    },
    initialSpacer: () => new ParagraphNumberMarker("P99"),
  });
}

class InlineDiffWidget extends WidgetType {
  constructor(
    private readonly entry: InlineDiffEntry,
    private readonly callbacks: {
      onAccept: (entry: InlineDiffEntry) => void;
      onReject: (entry: InlineDiffEntry) => void;
      onRetryCmdK?: () => void;
    },
  ) {
    super();
  }

  eq(other: InlineDiffWidget): boolean {
    return (
      this.entry.key === other.entry.key &&
      this.entry.afterText === other.entry.afterText &&
      this.entry.busy === other.entry.busy
    );
  }

  toDOM(): HTMLElement {
    const wrap = document.createElement("div");
    wrap.className = "cm-inline-diff-widget";
    wrap.setAttribute("data-testid", `cm-inline-diff-${this.entry.key}`);

    const header = document.createElement("div");
    header.className = "cm-inline-diff-header";

    const titleSpan = document.createElement("span");
    titleSpan.className = "cm-inline-diff-title";
    titleSpan.textContent = this.entry.reason
      ? `${this.entry.label} · ${this.entry.reason}`
      : this.entry.label;
    header.appendChild(titleSpan);

    const actions = document.createElement("div");
    actions.className = "cm-inline-diff-actions";

    if (this.entry.source === "cmdk" && this.callbacks.onRetryCmdK) {
      const retryBtn = document.createElement("button");
      retryBtn.type = "button";
      retryBtn.className = "cm-inline-diff-btn cm-inline-diff-btn-neutral";
      retryBtn.textContent = "换一版";
      retryBtn.disabled = Boolean(this.entry.busy);
      retryBtn.addEventListener("mousedown", (e) => e.preventDefault());
      retryBtn.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.callbacks.onRetryCmdK?.();
      });
      actions.appendChild(retryBtn);
    }

    const rejectBtn = document.createElement("button");
    rejectBtn.type = "button";
    rejectBtn.className = "cm-inline-diff-btn cm-inline-diff-btn-reject";
    rejectBtn.textContent = this.entry.source === "cmdk" ? "放弃 (Esc)" : "拒绝";
    rejectBtn.disabled = Boolean(this.entry.busy);
    rejectBtn.addEventListener("mousedown", (e) => e.preventDefault());
    rejectBtn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.callbacks.onReject(this.entry);
    });
    actions.appendChild(rejectBtn);

    const acceptBtn = document.createElement("button");
    acceptBtn.type = "button";
    acceptBtn.className = "cm-inline-diff-btn cm-inline-diff-btn-accept";
    acceptBtn.textContent = this.entry.busy
      ? "应用中…"
      : this.entry.source === "cmdk"
        ? "接受修改"
        : "接受此块";
    acceptBtn.disabled = Boolean(this.entry.busy);
    acceptBtn.addEventListener("mousedown", (e) => e.preventDefault());
    acceptBtn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.callbacks.onAccept(this.entry);
    });
    actions.appendChild(acceptBtn);

    header.appendChild(actions);
    wrap.appendChild(header);

    const body = document.createElement("div");
    body.className = "cm-inline-diff-body reader-serif";
    if (this.entry.mode === "delete") {
      body.textContent = "（此修改块将删除上方标红段落）";
      body.classList.add("cm-inline-diff-delete-note");
    } else {
      body.textContent = this.entry.afterText;
    }
    wrap.appendChild(body);
    return wrap;
  }

  ignoreEvent(): boolean {
    return true;
  }
}

const FONT_PX: Record<FontSize, string> = {
  sm: "14px",
  md: "16px",
  lg: "18px",
};

export function buildEditorTheme(theme: ReadingTheme, fontSize: FontSize) {
  const isDark = theme === "dark";
  const isSepia = theme === "sepia";
  const bg = isDark ? "#1c1917" : isSepia ? "#f4ecd8" : "#ffffff";
  const fg = isDark ? "#e7e5e4" : isSepia ? "#3d3122" : "#1c1917";
  const gutterBg = isDark ? "#171412" : isSepia ? "#ede3ca" : "#fafaf9";
  const gutterFg = isDark ? "#78716c" : isSepia ? "#8c7a62" : "#a8a29e";
  const borderCol = isDark ? "#292524" : isSepia ? "#e2d4b7" : "#e7e5e4";
  const selBg = isDark ? "rgba(245, 158, 11, 0.28)" : "rgba(245, 158, 11, 0.22)";

  return EditorView.theme(
    {
      "&": {
        backgroundColor: bg,
        color: fg,
        fontSize: FONT_PX[fontSize],
        minHeight: "480px",
      },
      ".cm-scroller": {
        fontFamily:
          '"Songti SC", "STSong", "Noto Serif SC", "Source Han Serif SC", "PingFang SC", Georgia, serif',
        lineHeight: "1.95",
        letterSpacing: "0.015em",
      },
      ".cm-content": {
        padding: "18px 20px 48px 16px",
        caretColor: "#d97706",
      },
      ".cm-gutters": {
        backgroundColor: gutterBg,
        color: gutterFg,
        borderRight: `1px solid ${borderCol}`,
        fontFamily: "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace",
        fontSize: "11px",
        userSelect: "none",
      },
      ".cm-para-gutter .cm-gutterElement": {
        padding: "0 8px 0 6px",
        display: "flex",
        alignItems: "flex-start",
        justifyContent: "flex-end",
      },
      ".cm-selectionBackground, ::selection": {
        backgroundColor: `${selBg} !important`,
      },
      ".cm-cursor": {
        borderLeftColor: "#d97706",
        borderLeftWidth: "2px",
      },
      ".cm-tooltip": {
        backgroundColor: isDark ? "#292524" : "#ffffff",
        color: fg,
        border: `1px solid ${borderCol}`,
        borderRadius: "10px",
        boxShadow: "0 10px 25px rgba(0,0,0,0.16)",
        fontFamily: '"PingFang SC", system-ui, sans-serif',
        fontSize: "12px",
      },
    },
    { dark: isDark },
  );
}

export function createInlineDiffField(
  diffCallbacksRef: MutableRefObject<{
    onAccept: (entry: InlineDiffEntry) => void;
    onReject: (entry: InlineDiffEntry) => void;
    onRetryCmdK?: () => void;
  }>,
) {
  return StateField.define<DecorationSet>({
    create() {
      return Decoration.none;
    },
    update(decos, tr) {
      for (const eff of tr.effects) {
        if (eff.is(setInlineDiffsEffect)) {
          const entries = eff.value;
          if (entries.length === 0) return Decoration.none;
          const docLen = tr.state.doc.length;
          const ranges: Array<{ from: number; to: number; deco: Decoration }> = [];

          for (const entry of entries) {
            const from = Math.max(0, Math.min(entry.from, docLen));
            const to = Math.max(from, Math.min(entry.to, docLen));
            const anchor = Math.max(0, Math.min(entry.anchorPos, docLen));

            if (entry.mode !== "insert_after" && to > from) {
              ranges.push({
                from,
                to,
                deco: Decoration.mark({ class: "cm-inline-diff-del" }),
              });
            }

            const anchorLine = tr.state.doc.lineAt(anchor);
            ranges.push({
              from: anchorLine.to,
              to: anchorLine.to,
              deco: Decoration.widget({
                widget: new InlineDiffWidget(entry, {
                  onAccept: (e) => diffCallbacksRef.current.onAccept(e),
                  onReject: (e) => diffCallbacksRef.current.onReject(e),
                  onRetryCmdK: () => diffCallbacksRef.current.onRetryCmdK?.(),
                }),
                block: true,
                side: 1,
              }),
            });
          }

          ranges.sort((a, b) => (a.from !== b.from ? a.from - b.from : a.to - b.to));
          return Decoration.set(
            ranges.map((r) => r.deco.range(r.from, r.to)),
            true,
          );
        }
      }
      return decos.map(tr.changes);
    },
    provide: (f) => EditorView.decorations.from(f),
  });
}

export function createFlashField() {
  return StateField.define<DecorationSet>({
    create() {
      return Decoration.none;
    },
    update(decos, tr) {
      for (const eff of tr.effects) {
        if (eff.is(setFlashRangeEffect)) {
          if (!eff.value) return Decoration.none;
          const docLen = tr.state.doc.length;
          const from = Math.max(0, Math.min(eff.value.from, docLen));
          const to = Math.max(from, Math.min(eff.value.to, docLen));
          if (to <= from) return Decoration.none;
          return Decoration.set([Decoration.mark({ class: "cm-para-flash" }).range(from, to)]);
        }
      }
      return decos.map(tr.changes);
    },
    provide: (f) => EditorView.decorations.from(f),
  });
}

export function createGhostTextField(
  ghostStateRef: MutableRefObject<{ pos: number; text: string } | null>,
  acceptGhostRef: MutableRefObject<() => boolean>,
) {
  return StateField.define<DecorationSet>({
    create() {
      return Decoration.none;
    },
    update(decos, tr) {
      for (const eff of tr.effects) {
        if (eff.is(setGhostTextEffect)) {
          if (!eff.value || !eff.value.text) return Decoration.none;
          const pos = Math.max(0, Math.min(eff.value.pos, tr.state.doc.length));
          return Decoration.set([
            Decoration.widget({
              widget: new GhostTextWidget(eff.value.text, () => {
                acceptGhostRef.current();
              }),
              side: 1,
            }).range(pos),
          ]);
        }
      }
      if (tr.docChanged) {
        ghostStateRef.current = null;
        return Decoration.none;
      }
      return decos;
    },
    provide: (f) => EditorView.decorations.from(f),
  });
}

export function createSearchHighlightField() {
  return StateField.define<DecorationSet>({
    create() {
      return Decoration.none;
    },
    update(decos, tr) {
      for (const eff of tr.effects) {
        if (eff.is(setSearchMatchesEffect)) {
          const val = eff.value;
          if (!val || val.matches.length === 0) return Decoration.none;
          const docLen = tr.state.doc.length;
          const ranges = val.matches
            .map((m, idx) => {
              const from = Math.max(0, Math.min(m.from, docLen));
              const to = Math.max(from, Math.min(m.to, docLen));
              if (to <= from) return null;
              return Decoration.mark({
                class:
                  idx === val.activeIndex
                    ? "cm-search-match cm-search-match-active"
                    : "cm-search-match",
              }).range(from, to);
            })
            .filter((r): r is NonNullable<typeof r> => r !== null);
          return Decoration.set(ranges, true);
        }
      }
      return decos.map(tr.changes);
    },
    provide: (f) => EditorView.decorations.from(f),
  });
}
