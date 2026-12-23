import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from "react";
import { Compartment, EditorState } from "@codemirror/state";
import {
  EditorView,
  keymap,
  placeholder as cmPlaceholder,
} from "@codemirror/view";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { lintGutter, setDiagnostics, type Diagnostic } from "@codemirror/lint";
import { AtSign, Loader2, Sparkles, Wand2 } from "lucide-react";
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
import {
  buildEditorTheme,
  createFlashField,
  createGhostTextField,
  createInlineDiffField,
  createParagraphGutter,
  setFlashRangeEffect,
  setGhostTextEffect,
  setInlineDiffsEffect,
  type CmdKPreviewState,
  type InlineDiffEntry,
} from "./editor/cmExtensions";
import { CmdKCommandBar } from "./editor/CmdKCommandBar";

export interface NovelCodeMirrorEditorHandle {
  jumpToParagraph: (paragraphIndex: number) => void;
  openCmdK: () => void;
  focus: () => void;
}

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

    const state = EditorState.create({
      doc: value,
      extensions: [
        EditorView.lineWrapping,
        history(),
        createParagraphGutter(),
        lintGutter(),
        createInlineDiffField(diffCallbacksRef),
        createFlashField(),
        createGhostTextField(ghostStateRef, acceptGhostRef),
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
      const endSpan = spans.find((s) => sel.to >= s.from && sel.to <= s.to) ?? startSpan;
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
        <CmdKCommandBar
          chapterTitle={chapterTitle}
          selectedLength={cmdKSelection.text.length}
          instruction={cmdKInstruction}
          busy={cmdKBusy}
          error={cmdKError}
          palette={palette}
          inputRef={cmdKInputRef}
          onChangeInstruction={setCmdKInstruction}
          onRunRewrite={(action, custom) => void runCmdKRewrite(action, custom)}
          onClose={() => setCmdKOpen(false)}
        />
      )}

      {/* CodeMirror 6 Mount Container */}
      <div
        ref={hostRef}
        onKeyDownCapture={(e) => {
          if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k" && enableCmdK && chapterNumber) {
            e.stopPropagation();
          }
        }}
      />
    </div>
  );
});
