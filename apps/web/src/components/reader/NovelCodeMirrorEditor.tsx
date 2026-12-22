import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from "react";
import { Compartment, EditorState, RangeSetBuilder, StateEffect, StateField } from "@codemirror/state";
import {
  Decoration,
  EditorView,
  GutterMarker,
  WidgetType,
  gutter,
  keymap,
  placeholder as cmPlaceholder,
  type DecorationSet,
} from "@codemirror/view";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { lintGutter, setDiagnostics, type Diagnostic } from "@codemirror/lint";
import { AtSign, Loader2, Sparkles, Wand2, X } from "lucide-react";
import { api } from "../../api";
import type {
  ChatProposal,
  FontSize,
  IdeDiagnosticItem,
  InlineRewriteAction,
  ReadingTheme,
} from "../../types";
import {
  buildParagraphSpans,
  locateDiagnosticRange,
  locateHunkRange,
} from "../../utils/editorDiagnostics";
import type { ReaderPalette } from "./readerTheme";

export interface NovelCodeMirrorEditorHandle {
  jumpToParagraph: (paragraphIndex: number) => void;
  openCmdK: () => void;
  focus: () => void;
}

interface InlineDiffEntry {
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

interface CmdKPreviewState {
  from: number;
  to: number;
  originalText: string;
  rewrittenText: string;
  action: InlineRewriteAction;
  customInstruction?: string;
}

const setInlineDiffsEffect = StateEffect.define<InlineDiffEntry[]>();
const setFlashRangeEffect = StateEffect.define<{ from: number; to: number } | null>();
const setGhostTextEffect = StateEffect.define<{ pos: number; text: string } | null>();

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

function createParagraphGutter() {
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

function buildEditorTheme(theme: ReadingTheme, fontSize: FontSize) {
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

const CMDK_PRESETS: Array<{ action: InlineRewriteAction; label: string }> = [
  { action: "expand", label: "扩写细节" },
  { action: "tighten", label: "压精去水" },
  { action: "dialogue", label: "打磨对白" },
  { action: "sensory", label: "增强画面" },
];

export interface NovelCodeMirrorEditorProps {
  slug: string;
  chapterNumber?: number;
  chapterTitle?: string;
  value: string;
  onChange: (next: string) => void;
  theme: ReadingTheme;
  fontSize: FontSize;
  palette: ReaderPalette;
  placeholder?: string;
  diagnostics?: IdeDiagnosticItem[];
  pendingProposals?: ChatProposal[];
  proposalBusyId?: string | null;
  enableCmdK?: boolean;
  onSave?: () => void;
  onAskAiFix?: (item: IdeDiagnosticItem) => void;
  onMentionSelection?: (payload: {
    paragraphStart: number;
    paragraphEnd: number;
    text: string;
  }) => void;
  onAcceptProposalHunk?: (proposalId: string, hunkId: string) => void;
  onRejectProposal?: (proposalId: string) => void;
}

export const NovelCodeMirrorEditor = forwardRef<
  NovelCodeMirrorEditorHandle,
  NovelCodeMirrorEditorProps
>(function NovelCodeMirrorEditor(
  {
    slug,
    chapterNumber,
    chapterTitle,
    value,
    onChange,
    theme,
    fontSize,
    palette,
    placeholder = "直接撰写或修改正文… 支持 ⌘K 行内改写、实时 0-Token 波浪线诊断与 ⌘S 保存",
    diagnostics = [],
    pendingProposals = [],
    proposalBusyId = null,
    enableCmdK = true,
    onSave,
    onAskAiFix,
    onMentionSelection,
    onAcceptProposalHunk,
    onRejectProposal,
  },
  ref,
) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<EditorView | null>(null);
  const themeCompartmentRef = useRef(new Compartment());

  // Latest callback refs so CM6 extensions never capture stale closures
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const onSaveRef = useRef(onSave);
  onSaveRef.current = onSave;
  const onAskAiFixRef = useRef(onAskAiFix);
  onAskAiFixRef.current = onAskAiFix;
  const onAcceptHunkRef = useRef(onAcceptProposalHunk);
  onAcceptHunkRef.current = onAcceptProposalHunk;
  const onRejectPropRef = useRef(onRejectProposal);
  onRejectPropRef.current = onRejectProposal;

  // Cmd+K inline rewrite overlay state
  const [cmdKOpen, setCmdKOpen] = useState(false);
  const [cmdKSelection, setCmdKSelection] = useState<{
    from: number;
    to: number;
    text: string;
  } | null>(null);
  const [cmdKInstruction, setCmdKInstruction] = useState("");
  const [cmdKBusy, setCmdKBusy] = useState(false);
  const [cmdKError, setCmdKError] = useState<string | null>(null);
  const [cmdKPreview, setCmdKPreview] = useState<CmdKPreviewState | null>(null);
  const [ghostBusy, setGhostBusy] = useState(false);
  const [ghostError, setGhostError] = useState<string | null>(null);
  const ghostSeqRef = useRef(0);
  const ghostStateRef = useRef<{ pos: number; text: string } | null>(null);
  const cmdKInputRef = useRef<HTMLInputElement | null>(null);

  const acceptGhostText = useCallback((): boolean => {
    const view = viewRef.current;
    const ghost = ghostStateRef.current;
    if (!view || !ghost) return false;
    const pos = Math.max(0, Math.min(ghost.pos, view.state.doc.length));
    const insertText = ghost.text;
    ghostStateRef.current = null;
    view.dispatch({
      changes: { from: pos, to: pos, insert: insertText },
      selection: { anchor: pos + insertText.length },
      effects: setGhostTextEffect.of(null),
    });
    view.focus();
    return true;
  }, []);

  const acceptGhostRef = useRef(acceptGhostText);
  acceptGhostRef.current = acceptGhostText;

  const triggerGhostCompletion = useCallback(async () => {
    if (!chapterNumber) return;
    const view = viewRef.current;
    if (!view) return;
    const docText = view.state.doc.toString();
    const cursorPos = view.state.selection.main.head;
    const prefix = docText.slice(0, cursorPos);
    if (!prefix.trim()) return;

    const seq = ++ghostSeqRef.current;
    setGhostBusy(true);
    setGhostError(null);
    ghostStateRef.current = null;
    view.dispatch({ effects: setGhostTextEffect.of(null) });

    try {
      const res = await api.continueChapter(slug, chapterNumber, {
        title: chapterTitle || `第${chapterNumber}章`,
        currentBody: prefix,
        mode: "paragraph",
        writerIntent: "紧接光标处自然续写 1–2 句，保持当前语气与节奏，用于编辑器行内联想补全。",
      });
      // Ignore stale result if user kept typing or triggered another completion
      const curView = viewRef.current;
      if (seq !== ghostSeqRef.current || !curView) return;
      if (curView.state.doc.toString() !== docText) return;

      const rawSuggestion = res.continuation.trim();
      if (!rawSuggestion) return;
      const needsSeparator =
        prefix.length > 0 && !/[\n\s]$/.test(prefix) && rawSuggestion.includes("\n");
      const suggestionText = needsSeparator ? `\n\n${rawSuggestion}` : rawSuggestion;
      const payload = { pos: cursorPos, text: suggestionText };
      ghostStateRef.current = payload;
      curView.dispatch({ effects: setGhostTextEffect.of(payload) });
      curView.focus();
    } catch (err) {
      if (seq === ghostSeqRef.current) {
        setGhostError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      if (seq === ghostSeqRef.current) {
        setGhostBusy(false);
      }
    }
  }, [slug, chapterNumber, chapterTitle]);

  const triggerGhostRef = useRef(triggerGhostCompletion);
  triggerGhostRef.current = triggerGhostCompletion;

  const openCmdKFromEditor = useCallback(() => {
    if (!enableCmdK || !chapterNumber) return;
    const view = viewRef.current;
    if (!view) return;
    const docText = view.state.doc.toString();
    if (!docText.trim()) return;

    const sel = view.state.selection.main;
    let from = sel.from;
    let to = sel.to;
    if (from === to) {
      // No explicit selection: auto-select the paragraph containing cursor
      const spans = buildParagraphSpans(docText);
      const hit =
        spans.find((s) => sel.from >= s.from && sel.from <= s.to) ??
        spans.find((s) => s.from >= sel.from) ??
        spans[spans.length - 1];
      if (!hit) return;
      from = hit.from;
      to = hit.to;
      view.dispatch({ selection: { anchor: from, head: to } });
    }
    const text = docText.slice(from, to).trim();
    if (!text) return;

    setCmdKSelection({ from, to, text });
    setCmdKError(null);
    setCmdKPreview(null);
    setCmdKOpen(true);
    window.setTimeout(() => cmdKInputRef.current?.focus(), 30);
  }, [enableCmdK, chapterNumber]);

  const openCmdKRef = useRef(openCmdKFromEditor);
  openCmdKRef.current = openCmdKFromEditor;

  const runCmdKRewrite = useCallback(
    async (action: InlineRewriteAction, customInstruction?: string) => {
      if (!chapterNumber || !cmdKSelection) return;
      const view = viewRef.current;
      const fullBody = view ? view.state.doc.toString() : value;
      setCmdKBusy(true);
      setCmdKError(null);
      try {
        const res = await api.inlineRewriteChapter(slug, chapterNumber, {
          action,
          selectedText: cmdKSelection.text,
          startOffset: cmdKSelection.from,
          endOffset: cmdKSelection.to,
          body: fullBody,
          instruction: customInstruction?.trim() || undefined,
        });
        setCmdKPreview({
          from: cmdKSelection.from,
          to: cmdKSelection.to,
          originalText: cmdKSelection.text,
          rewrittenText: res.rewrittenText,
          action,
          customInstruction: customInstruction?.trim() || undefined,
        });
        setCmdKOpen(false);
      } catch (err) {
        setCmdKError(err instanceof Error ? err.message : String(err));
      } finally {
        setCmdKBusy(false);
      }
    },
    [slug, chapterNumber, cmdKSelection, value],
  );

  const retryCmdKRef = useRef<(() => void) | undefined>(undefined);
  retryCmdKRef.current = cmdKPreview
    ? () => {
        setCmdKSelection({
          from: cmdKPreview.from,
          to: cmdKPreview.to,
          text: cmdKPreview.originalText,
        });
        void runCmdKRewrite(cmdKPreview.action, cmdKPreview.customInstruction);
      }
    : undefined;

  const handleAcceptInlineDiff = useCallback((entry: InlineDiffEntry) => {
    if (entry.source === "cmdk") {
      const view = viewRef.current;
      if (view) {
        const docLen = view.state.doc.length;
        const from = Math.max(0, Math.min(entry.from, docLen));
        const to = Math.max(from, Math.min(entry.to, docLen));
        view.dispatch({
          changes: { from, to, insert: entry.afterText },
          selection: { anchor: from + entry.afterText.length },
        });
      }
      setCmdKPreview(null);
      setCmdKSelection(null);
      setCmdKInstruction("");
      return;
    }
    if (entry.proposalId && entry.hunkId) {
      onAcceptHunkRef.current?.(entry.proposalId, entry.hunkId);
    }
  }, []);

  const handleRejectInlineDiff = useCallback((entry: InlineDiffEntry) => {
    if (entry.source === "cmdk") {
      setCmdKPreview(null);
      return;
    }
    if (entry.proposalId) {
      onRejectPropRef.current?.(entry.proposalId);
    }
  }, []);

  const diffCallbacksRef = useRef({
    onAccept: handleAcceptInlineDiff,
    onReject: handleRejectInlineDiff,
    onRetryCmdK: () => retryCmdKRef.current?.(),
  });
  diffCallbacksRef.current = {
    onAccept: handleAcceptInlineDiff,
    onReject: handleRejectInlineDiff,
    onRetryCmdK: () => retryCmdKRef.current?.(),
  };

  // Mount CodeMirror 6 EditorView once
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    const inlineDiffField = StateField.define<DecorationSet>({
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

              // Place block widget cleanly at the end of anchor line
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

    const flashField = StateField.define<DecorationSet>({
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
            return Decoration.set([
              Decoration.mark({ class: "cm-para-flash" }).range(from, to),
            ]);
          }
        }
        return decos.map(tr.changes);
      },
      provide: (f) => EditorView.decorations.from(f),
    });

    const ghostTextField = StateField.define<DecorationSet>({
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

    const state = EditorState.create({
      doc: value,
      extensions: [
        EditorView.lineWrapping,
        history(),
        createParagraphGutter(),
        lintGutter(),
        inlineDiffField,
        flashField,
        ghostTextField,
        cmPlaceholder(placeholder),
        themeCompartmentRef.current.of(buildEditorTheme(theme, fontSize)),
        keymap.of([
          {
            key: "Tab",
            run: () => acceptGhostRef.current(),
          },
          {
            key: "Alt-\\",
            run: () => {
              void triggerGhostRef.current();
              return true;
            },
          },
          {
            key: "Mod-s",
            run: () => {
              onSaveRef.current?.();
              return true;
            },
          },
          {
            key: "Mod-k",
            run: () => {
              openCmdKRef.current();
              return true;
            },
          },
          {
            key: "Escape",
            run: (view) => {
              if (ghostStateRef.current) {
                ghostStateRef.current = null;
                view.dispatch({ effects: setGhostTextEffect.of(null) });
                return true;
              }
              setCmdKOpen(false);
              setCmdKPreview(null);
              return false;
            },
          },
          ...defaultKeymap,
          ...historyKeymap,
        ]),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) {
            onChangeRef.current(update.state.doc.toString());
          }
        }),
      ],
    });

    const view = new EditorView({ state, parent: host });
    viewRef.current = view;

    return () => {
      view.destroy();
      viewRef.current = null;
    };
  }, []);

  // Reconfigure theme & font size dynamically without recreating EditorView
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: themeCompartmentRef.current.reconfigure(buildEditorTheme(theme, fontSize)),
    });
  }, [theme, fontSize]);

  // Sync external `value` changes (respecting active IME composition)
  useEffect(() => {
    const view = viewRef.current;
    if (!view || view.composing) return;
    const currentDoc = view.state.doc.toString();
    if (value !== currentDoc) {
      view.dispatch({
        changes: { from: 0, to: currentDoc.length, insert: value },
      });
    }
  }, [value]);

  // Push 0-token StyleLinter + ConsistencyChecker diagnostics into CodeMirror squigglies
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const docText = view.state.doc.toString();
    const cmDiagnostics: Diagnostic[] = diagnostics.map((item) => {
      const { from, to } = locateDiagnosticRange(docText, item);
      const sourceTag = item.source === "consistency" ? "设定冲突" : "文风 Linter";
      const message = item.suggestion
        ? `[${sourceTag}] ${item.detail}\n建议：${item.suggestion}`
        : `[${sourceTag}] ${item.detail}`;
      return {
        from,
        to: Math.max(from, to),
        severity: item.severity === "error" ? "error" : "warning",
        source: sourceTag,
        message,
        ...(onAskAiFixRef.current
          ? {
              actions: [
                {
                  name: "AI 修复",
                  apply: () => {
                    onAskAiFixRef.current?.(item);
                  },
                },
              ],
            }
          : {}),
      };
    });
    view.dispatch(setDiagnostics(view.state, cmDiagnostics));
  }, [diagnostics, value]);

  // Push pending chapter proposals + Cmd+K preview as Inline Diff widgets
  const inlineDiffEntries = useMemo<InlineDiffEntry[]>(() => {
    const list: InlineDiffEntry[] = [];
    if (cmdKPreview) {
      list.push({
        key: "cmdk_preview",
        source: "cmdk",
        label: "⌘K 行内改写建议",
        mode: "replace",
        from: cmdKPreview.from,
        to: cmdKPreview.to,
        anchorPos: cmdKPreview.to,
        afterText: cmdKPreview.rewrittenText,
        busy: cmdKBusy,
      });
    }
    if (chapterNumber) {
      for (const prop of pendingProposals) {
        if (
          prop.status !== "pending" ||
          prop.payload.target !== "chapter" ||
          prop.payload.chapterNumber !== chapterNumber
        ) {
          continue;
        }
        for (const hunk of prop.payload.hunks) {
          const range = locateHunkRange(value, hunk);
          list.push({
            key: `${prop.id}_${hunk.id}`,
            source: "proposal",
            proposalId: prop.id,
            hunkId: hunk.id,
            label: `AI 提案 · P${hunk.paragraphStart + 1}${hunk.paragraphEnd > hunk.paragraphStart ? `–P${hunk.paragraphEnd + 1}` : ""} · ${prop.summary}`,
            reason: hunk.reason,
            mode: hunk.mode,
            from: range.from,
            to: range.to,
            anchorPos: range.anchorPos,
            afterText: hunk.afterText,
            busy: proposalBusyId === prop.id,
          });
        }
      }
    }
    return list;
  }, [cmdKPreview, cmdKBusy, chapterNumber, pendingProposals, value, proposalBusyId]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({ effects: setInlineDiffsEffect.of(inlineDiffEntries) });
  }, [inlineDiffEntries]);

  useImperativeHandle(
    ref,
    () => ({
      jumpToParagraph(paragraphIndex: number) {
        const view = viewRef.current;
        if (!view) return;
        const spans = buildParagraphSpans(view.state.doc.toString());
        const target = spans[paragraphIndex];
        if (!target) return;
        view.dispatch({
          selection: { anchor: target.from },
          effects: [
            EditorView.scrollIntoView(target.from, { y: "center" }),
            setFlashRangeEffect.of({ from: target.from, to: target.to }),
          ],
        });
        view.focus();
        window.setTimeout(() => {
          viewRef.current?.dispatch({ effects: setFlashRangeEffect.of(null) });
        }, 2200);
      },
      openCmdK() {
        openCmdKFromEditor();
      },
      focus() {
        viewRef.current?.focus();
      },
    }),
    [openCmdKFromEditor],
  );

  const handleMentionCurrentSelection = () => {
    if (!onMentionSelection) return;
    const view = viewRef.current;
    if (!view) return;
    const docText = view.state.doc.toString();
    const spans = buildParagraphSpans(docText);
    const sel = view.state.selection.main;
    let text = docText.slice(sel.from, sel.to).trim();
    let pStart = 0;
    let pEnd = 0;

    if (spans.length > 0) {
      const startSpan =
        spans.find((s) => sel.from >= s.from && sel.from <= s.to) ??
        spans.find((s) => s.from >= sel.from) ??
        spans[0]!;
      const endSpan =
        spans.find((s) => sel.to >= s.from && sel.to <= s.to) ?? startSpan;
      pStart = startSpan.paragraphIndex;
      pEnd = Math.max(pStart, endSpan.paragraphIndex);
      if (!text) text = startSpan.text;
    }
    if (text) {
      onMentionSelection({ paragraphStart: pStart, paragraphEnd: pEnd, text });
    }
  };

  const stats = useMemo(() => {
    const spans = buildParagraphSpans(value);
    const words = value.replace(/\s+/g, "").length;
    return { paragraphs: spans.length, words };
  }, [value]);

  const errorCount = diagnostics.filter((d) => d.severity === "error").length;
  const warnCount = diagnostics.filter((d) => d.severity === "warn").length;

  return (
    <div
      data-testid="novel-codemirror-wrapper"
      className={`relative overflow-hidden rounded-xl border ${palette.border} ${palette.card}`}
    >
      {/* Compact IDE Editor Action Bar */}
      <div
        className={`flex flex-wrap items-center justify-between gap-2 border-b px-3 py-1.5 text-[11px] ${palette.border} ${palette.card}`}
      >
        <div className={`flex flex-wrap items-center gap-2 ${palette.muted}`}>
          <span className="font-mono font-semibold text-amber-700">CodeMirror</span>
          <span>
            {stats.words} 字 · {stats.paragraphs} 段
          </span>
          {errorCount > 0 && (
            <span className="rounded bg-rose-500/15 px-1.5 py-0.5 font-semibold text-rose-700">
              {errorCount} 冲突波浪线
            </span>
          )}
          {warnCount > 0 && (
            <span className="rounded bg-amber-500/15 px-1.5 py-0.5 font-medium text-amber-800">
              {warnCount} 文风提示
            </span>
          )}
          {inlineDiffEntries.length > 0 && (
            <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 font-semibold text-emerald-700">
              {inlineDiffEntries.length} 处行内 Diff 待确认
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          {chapterNumber && (
            <button
              type="button"
              disabled={ghostBusy}
              onClick={() => void triggerGhostCompletion()}
              className={`inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 font-medium transition hover:border-amber-400 hover:bg-amber-500/10 disabled:opacity-50 ${palette.border}`}
              title="在光标处触发 AI 灰色续写（Alt+\，按 Tab 采纳）"
            >
              {ghostBusy ? (
                <Loader2 className="h-3 w-3 animate-spin text-amber-600" />
              ) : (
                <Sparkles className="h-3 w-3 text-amber-600" />
              )}
              <span>{ghostBusy ? "联想中…" : "Tab 续写"}</span>
            </button>
          )}
          {enableCmdK && chapterNumber && (
            <button
              type="button"
              onClick={openCmdKFromEditor}
              className={`inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 font-medium transition hover:border-amber-400 hover:bg-amber-500/10 ${palette.border}`}
              title="选中文字或光标处按 ⌘K / Ctrl+K 触发 AI 行内改写"
            >
              <Wand2 className="h-3 w-3 text-amber-600" />
              <span>⌘K 行内改写</span>
            </button>
          )}
          {onMentionSelection && (
            <button
              type="button"
              onClick={handleMentionCurrentSelection}
              className={`inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 font-medium transition hover:bg-stone-500/10 ${palette.border}`}
              title="将当前选中段落挂载为右侧 AI 对话的 @选区"
            >
              <AtSign className="h-3 w-3 text-amber-600" />
              <span>引用到 AI</span>
            </button>
          )}
          {onSave && (
            <span className={`hidden font-mono text-[10px] sm:inline ${palette.muted}`}>⌘S 保存</span>
          )}
        </div>
      </div>

      {ghostError && (
        <div className="border-b border-rose-300/70 bg-rose-500/10 px-3 py-1 text-[11px] text-rose-700">
          行内续写失败：{ghostError}
        </div>
      )}

      {/* Cmd+K Floating Inline Rewrite Command Bar */}
      {cmdKOpen && cmdKSelection && (
        <div
          data-testid="cm-cmdk-bar"
          className={`border-b border-amber-400/80 bg-amber-500/[0.06] px-3 py-2.5 text-xs ${palette.text}`}
        >
          <div className="mb-2 flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-1.5 font-semibold text-amber-800">
              <Sparkles className="h-3.5 w-3.5 shrink-0 text-amber-600" />
              <span className="truncate">
                ⌘K 行内改写{chapterTitle ? ` · ${chapterTitle}` : ""}（已选 {cmdKSelection.text.length} 字）
              </span>
            </div>
            <button
              type="button"
              onClick={() => setCmdKOpen(false)}
              aria-label="关闭行内改写条"
              className="rounded p-0.5 opacity-70 hover:opacity-100"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="mb-2 flex flex-wrap gap-1.5">
            {CMDK_PRESETS.map((preset) => (
              <button
                key={preset.action}
                type="button"
                disabled={cmdKBusy}
                onClick={() => void runCmdKRewrite(preset.action)}
                className={`rounded-lg border px-2.5 py-1 text-[11px] font-medium transition hover:border-amber-500 hover:bg-amber-500/15 disabled:opacity-50 ${palette.border} ${palette.card}`}
              >
                {preset.label}
              </button>
            ))}
          </div>

          <div className="flex gap-1.5">
            <input
              ref={cmdKInputRef}
              value={cmdKInstruction}
              disabled={cmdKBusy}
              onChange={(e) => setCmdKInstruction(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && cmdKInstruction.trim()) {
                  e.preventDefault();
                  void runCmdKRewrite("custom", cmdKInstruction);
                } else if (e.key === "Escape") {
                  e.preventDefault();
                  setCmdKOpen(false);
                }
              }}
              placeholder="输入自定义行内改写指令（例如：把这段压紧为两句，加强压迫感），按 Enter 生成行内 Diff…"
              className={`min-w-0 flex-1 rounded-lg border px-2.5 py-1.5 text-xs focus:border-amber-500 focus:outline-none ${palette.border} ${palette.bg} ${palette.text}`}
            />
            <button
              type="button"
              disabled={cmdKBusy || !cmdKInstruction.trim()}
              onClick={() => void runCmdKRewrite("custom", cmdKInstruction)}
              className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-stone-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-stone-800 disabled:opacity-45"
            >
              {cmdKBusy ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Sparkles className="h-3.5 w-3.5 text-amber-400" />
              )}
              生成 Diff
            </button>
          </div>

          {cmdKError && (
            <p className="mt-1.5 text-[11px] text-rose-600">{cmdKError}</p>
          )}
        </div>
      )}

      {/* CodeMirror 6 Mount Container */}
      <div
        ref={hostRef}
        onKeyDownCapture={(e) => {
          // Keep Mod+K inside editor so global search modal does not steal focus
          if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k" && enableCmdK && chapterNumber) {
            e.stopPropagation();
          }
        }}
      />
    </div>
  );
});
