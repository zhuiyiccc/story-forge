import { useState } from "react";
import {
  Check,
  ChevronDown,
  ChevronRight,
  FileDiff,
  Loader2,
  RotateCcw,
  X,
} from "lucide-react";
import type { ChatCheckpoint, ChatProposal } from "../../../types";
import { computeInlineDiff } from "../../../utils/textDiff";
import type { ReaderPalette } from "../readerTheme";

export interface ProposalApprovalCardProps {
  proposal: ChatProposal;
  checkpoint?: ChatCheckpoint;
  busy: boolean;
  palette: ReaderPalette;
  onApply: (proposalId: string, acceptedHunkIds?: string[]) => void;
  onReject: (proposalId: string) => void;
  onRestore: (checkpointId: string) => void;
  onInspectInEditor?: (chapterNumber: number, firstParagraphIdx: number) => void;
}

export function ProposalApprovalCard({
  proposal,
  checkpoint,
  busy,
  palette,
  onApply,
  onReject,
  onRestore,
  onInspectInEditor,
}: ProposalApprovalCardProps) {
  const [selectedHunkIds, setSelectedHunkIds] = useState<string[]>(() =>
    proposal.payload.target === "chapter"
      ? proposal.payload.hunks.map((h) => h.id)
      : proposal.payload.target === "multi_chapter"
        ? proposal.payload.chapters.flatMap((ch) => ch.hunks.map((h) => h.id))
        : [],
  );
  const [expanded, setExpanded] = useState(proposal.status === "pending");

  const toggleHunk = (id: string) => {
    setSelectedHunkIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  };

  const targetBadge =
    proposal.payload.target === "chapter"
      ? `第 ${proposal.payload.chapterNumber} 章正文`
      : proposal.payload.target === "multi_chapter"
        ? `跨章联动 · ${proposal.payload.chapters.length} 章`
        : proposal.payload.target === "chapter_beats"
          ? `第 ${proposal.payload.chapterNumber} 章细纲`
          : proposal.payload.target === "world_bible"
            ? "世界观 world.md"
            : proposal.payload.target === "style_guide"
              ? "文风手册"
              : `设定档案 · ${proposal.payload.entityLabel}`;

  const statusBadge =
    proposal.status === "applied"
      ? { text: "已应用", cls: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300" }
      : proposal.status === "rejected"
        ? { text: "已拒绝", cls: "bg-stone-500/15 text-stone-600 dark:text-stone-400" }
        : proposal.status === "superseded"
          ? { text: "已撤销", cls: "bg-amber-500/15 text-amber-800 dark:text-amber-300" }
          : { text: "待审批", cls: "bg-sky-500/15 text-sky-700 dark:text-sky-300" };

  return (
    <div
      data-testid={`chat-proposal-${proposal.id}`}
      className={`mt-2 overflow-hidden rounded-xl border text-xs ${
        proposal.status === "pending"
          ? "border-amber-400/80 bg-amber-500/[0.04]"
          : `${palette.border} ${palette.bg}`
      }`}
    >
      <div className="flex items-center justify-between gap-2 px-3 py-2">
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          title={expanded ? "收起提案详情" : "展开提案详情"}
          aria-label={expanded ? "收起提案详情" : "展开提案详情"}
          aria-expanded={expanded}
          className="flex min-w-0 flex-1 items-center gap-1.5 text-left font-semibold"
        >
          {expanded ? (
            <ChevronDown className="h-3.5 w-3.5 shrink-0 opacity-70" />
          ) : (
            <ChevronRight className="h-3.5 w-3.5 shrink-0 opacity-70" />
          )}
          <FileDiff className="h-3.5 w-3.5 shrink-0 text-amber-600" />
          <span className="truncate">{proposal.summary}</span>
        </button>
        <div className="flex shrink-0 items-center gap-1">
          <span className="rounded bg-stone-500/10 px-1.5 py-0.5 text-[10px] font-medium">
            {targetBadge}
          </span>
          <span className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${statusBadge.cls}`}>
            {statusBadge.text}
          </span>
        </div>
      </div>

      {expanded && (
        <div className={`space-y-2 border-t px-3 py-2.5 ${palette.border}`}>
          {proposal.payload.target === "chapter" ? (
            <div className="space-y-2">
              {proposal.payload.beforeTitle !== proposal.payload.afterTitle && (
                <div className="rounded-lg border border-amber-300/60 bg-amber-500/5 px-2.5 py-1.5 text-[11px]">
                  <span className="font-semibold">标题变更：</span>
                  <span className="line-through opacity-65">{proposal.payload.beforeTitle}</span>
                  {" → "}
                  <span className="font-semibold text-emerald-700 dark:text-emerald-300">
                    {proposal.payload.afterTitle}
                  </span>
                </div>
              )}
              {proposal.payload.hunks.map((hunk) => {
                const checked = selectedHunkIds.includes(hunk.id);
                const spans =
                  hunk.mode === "replace"
                    ? computeInlineDiff(hunk.beforeText, hunk.afterText)
                    : hunk.mode === "delete"
                      ? [{ kind: "del" as const, text: hunk.beforeText }]
                      : [{ kind: "ins" as const, text: hunk.afterText }];
                return (
                  <div
                    key={hunk.id}
                    className={`rounded-lg border p-2 ${palette.border} ${palette.card}`}
                  >
                    <div className="mb-1.5 flex items-center justify-between gap-2 text-[11px]">
                      <label className="flex cursor-pointer items-center gap-1.5 font-medium">
                        {proposal.status === "pending" && (
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleHunk(hunk.id)}
                            className="h-3.5 w-3.5 rounded accent-amber-600"
                          />
                        )}
                        <span className="font-mono text-[10px] text-amber-700 dark:text-amber-300">
                          P{hunk.paragraphStart + 1}
                          {hunk.paragraphEnd > hunk.paragraphStart
                            ? `–P${hunk.paragraphEnd + 1}`
                            : ""}
                        </span>
                        <span className="opacity-75">
                          {hunk.mode === "replace"
                            ? "替换"
                            : hunk.mode === "insert_after"
                              ? "段后插入"
                              : "删除"}
                        </span>
                      </label>
                      {hunk.reason && (
                        <span className={`truncate text-[10px] ${palette.muted}`}>
                          {hunk.reason}
                        </span>
                      )}
                    </div>
                    <div className="reader-serif max-h-44 overflow-y-auto whitespace-pre-wrap rounded bg-stone-500/5 p-2 text-[12px] leading-6">
                      {spans.map((sp, idx) =>
                        sp.kind === "same" ? (
                          <span key={idx}>{sp.text}</span>
                        ) : sp.kind === "del" ? (
                          <del
                            key={idx}
                            className="rounded bg-rose-500/20 px-0.5 text-rose-700 line-through dark:text-rose-300"
                          >
                            {sp.text}
                          </del>
                        ) : (
                          <ins
                            key={idx}
                            className="rounded bg-emerald-500/20 px-0.5 text-emerald-800 no-underline dark:text-emerald-300"
                          >
                            {sp.text}
                          </ins>
                        ),
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          ) : proposal.payload.target === "multi_chapter" ? (
            <div className="space-y-2.5" data-testid="multi-chapter-proposal-list">
              {proposal.payload.chapters.map((chEdit) => (
                <div
                  key={chEdit.chapterNumber}
                  className={`space-y-1.5 rounded-xl border p-2 ${palette.border} ${palette.bg}`}
                >
                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <span className="font-bold text-amber-800 dark:text-amber-300">
                      第 {chEdit.chapterNumber} 章《{chEdit.afterTitle}》（{chEdit.hunks.length} 处）
                    </span>
                    {onInspectInEditor && (
                      <button
                        type="button"
                        onClick={() =>
                          onInspectInEditor(
                            chEdit.chapterNumber,
                            chEdit.hunks[0]?.paragraphStart ?? 0,
                          )
                        }
                        className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-medium hover:border-amber-400 hover:bg-amber-500/10 ${palette.border}`}
                      >
                        <FileDiff className="h-3 w-3 text-amber-600" />
                        跳转查看
                      </button>
                    )}
                  </div>
                  {chEdit.beforeTitle !== chEdit.afterTitle && (
                    <div className="rounded bg-amber-500/5 px-2 py-1 text-[10px]">
                      标题：<span className="line-through opacity-65">{chEdit.beforeTitle}</span> →{" "}
                      <span className="font-semibold text-emerald-700 dark:text-emerald-300">{chEdit.afterTitle}</span>
                    </div>
                  )}
                  {chEdit.hunks.map((hunk) => {
                    const checked = selectedHunkIds.includes(hunk.id);
                    const spans =
                      hunk.mode === "replace"
                        ? computeInlineDiff(hunk.beforeText, hunk.afterText)
                        : hunk.mode === "delete"
                          ? [{ kind: "del" as const, text: hunk.beforeText }]
                          : [{ kind: "ins" as const, text: hunk.afterText }];
                    return (
                      <div
                        key={hunk.id}
                        className={`rounded-lg border p-2 ${palette.border} ${palette.card}`}
                      >
                        <div className="mb-1 flex items-center justify-between gap-2 text-[10px]">
                          <label className="flex cursor-pointer items-center gap-1.5 font-medium">
                            {proposal.status === "pending" && (
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => toggleHunk(hunk.id)}
                                className="h-3.5 w-3.5 rounded accent-amber-600"
                              />
                            )}
                            <span className="font-mono text-amber-700 dark:text-amber-300">
                              P{hunk.paragraphStart + 1}
                              {hunk.paragraphEnd > hunk.paragraphStart
                                ? `–P${hunk.paragraphEnd + 1}`
                                : ""}
                            </span>
                            <span className="opacity-75">
                              {hunk.mode === "replace"
                                ? "替换"
                                : hunk.mode === "insert_after"
                                  ? "段后插入"
                                  : "删除"}
                            </span>
                          </label>
                          {hunk.reason && (
                            <span className={`truncate ${palette.muted}`}>{hunk.reason}</span>
                          )}
                        </div>
                        <div className="reader-serif max-h-36 overflow-y-auto whitespace-pre-wrap rounded bg-stone-500/5 p-2 text-[12px] leading-6">
                          {spans.map((sp, idx) =>
                            sp.kind === "same" ? (
                              <span key={idx}>{sp.text}</span>
                            ) : sp.kind === "del" ? (
                              <del
                                key={idx}
                                className="rounded bg-rose-500/20 px-0.5 text-rose-700 line-through dark:text-rose-300"
                              >
                                {sp.text}
                              </del>
                            ) : (
                              <ins
                                key={idx}
                                className="rounded bg-emerald-500/20 px-0.5 text-emerald-800 no-underline dark:text-emerald-300"
                              >
                                {sp.text}
                              </ins>
                            ),
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              ))}
            </div>
          ) : (
            <div className="max-h-48 overflow-y-auto whitespace-pre-wrap rounded-lg bg-stone-500/5 p-2 font-mono text-[11px] leading-5">
              {proposal.payload.target === "world_bible" ||
              proposal.payload.target === "style_guide"
                ? proposal.payload.afterText.slice(0, 1400)
                : proposal.payload.afterJson.slice(0, 1400)}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-end gap-1.5 pt-1">
            {proposal.status === "pending" &&
              proposal.payload.target === "chapter" &&
              onInspectInEditor && (
                <button
                  type="button"
                  onClick={() => {
                    if (proposal.payload.target !== "chapter") return;
                    const firstP = proposal.payload.hunks[0]?.paragraphStart ?? 0;
                    onInspectInEditor(proposal.payload.chapterNumber, firstP);
                  }}
                  className={`mr-auto inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium hover:border-amber-400 hover:bg-amber-500/10 ${palette.border}`}
                >
                  <FileDiff className="h-3 w-3 text-amber-600" />
                  正文内 Diff
                </button>
              )}
            {proposal.status === "pending" && (
              <>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => onReject(proposal.id)}
                  className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-medium hover:bg-stone-500/10 disabled:opacity-45 ${palette.border}`}
                >
                  <X className="h-3 w-3" />
                  拒绝
                </button>
                <button
                  type="button"
                  disabled={
                    busy ||
                    ((proposal.payload.target === "chapter" ||
                      proposal.payload.target === "multi_chapter") &&
                      selectedHunkIds.length === 0)
                  }
                  onClick={() =>
                    onApply(
                      proposal.id,
                      proposal.payload.target === "chapter" ||
                        proposal.payload.target === "multi_chapter"
                        ? selectedHunkIds
                        : undefined,
                    )
                  }
                  className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1 text-[11px] font-semibold text-white hover:bg-emerald-700 disabled:opacity-45"
                >
                  {busy ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <Check className="h-3 w-3" />
                  )}
                  {proposal.payload.target === "multi_chapter"
                    ? `批量应用 (${selectedHunkIds.length} 处)`
                    : "审批并应用"}
                </button>
              </>
            )}

            {proposal.status === "applied" && proposal.checkpointId && !checkpoint?.restoredAt && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => onRestore(proposal.checkpointId!)}
                  className="inline-flex items-center gap-1 rounded-lg border border-amber-400/70 bg-amber-500/12 px-2.5 py-1 text-[11px] font-medium text-amber-800 hover:bg-amber-500/20 disabled:opacity-45 dark:text-amber-300"
                >
                  <RotateCcw className="h-3 w-3" aria-hidden="true" />
                  撤销本次修改
                </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
