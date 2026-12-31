import { GitCompareArrows, X } from "lucide-react";
import type { BeatWeight, ChapterDetail, HookType, LintReport } from "../../types";
import type { ReaderPalette } from "./readerTheme";

const BEAT_WEIGHT_META: Record<BeatWeight, { label: string; badgeClass: string }> = {
  brief: { label: "快切过渡", badgeClass: "bg-sky-500/15 text-sky-700 dark:text-sky-300" },
  normal: { label: "常规展开", badgeClass: "bg-stone-500/15 text-stone-700 dark:text-stone-300" },
  spotlight: { label: "重点特写", badgeClass: "bg-amber-500/20 text-amber-800 dark:text-amber-300" },
};

const HOOK_TYPE_LABELS: Record<HookType, string> = {
  cognitive_twist: "认知反转 / 信息颠覆",
  reward_tease: "收获或破局临门一脚",
  relational_shift: "人物关系 / 立场异动",
  dilemma: "两难抉择 / 进退取舍",
  escalation: "局势升级 / 新变数逼近",
  lingering_aftermath: "余韵留白 / 暗涌回味",
};

export interface ReaderInspectorContentProps {
  detail: ChapterDetail | null;
  activeLint?: LintReport;
  palette: ReaderPalette;
  onOpenDiff: () => void;
  showHeaderClose?: boolean;
  onClose?: () => void;
}

export function ReaderInspectorContent({
  detail,
  activeLint,
  palette,
  onOpenDiff,
  showHeaderClose = false,
  onClose,
}: ReaderInspectorContentProps) {
  return (
    <div data-testid="reader-inspector-content" className="p-4 sm:p-5">
      <div className="mb-4 flex items-center justify-between">
        <h3 className="text-sm font-bold">本章质检与精修档案</h3>
        {showHeaderClose && onClose && (
          <button
            type="button"
            onClick={onClose}
            title="关闭档案抽屉"
            aria-label="关闭档案抽屉"
            className="rounded p-1 hover:bg-stone-500/10"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        )}
      </div>

      {!detail ? (
        <p className={`text-xs ${palette.muted}`}>请先打开一章以查看质检与细纲档案。</p>
      ) : (
        <>
          {detail.review ? (
            <div className="space-y-4 text-xs">
              <div className={`rounded-xl border p-3 leading-6 ${palette.border} ${palette.bg}`}>
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold">
                    {detail.review.draftPick
                      ? `你选了 ${detail.review.draftPick.candidates} 稿里的第 ${detail.review.draftPick.index} 稿`
                      : "本章正文"}
                  </span>
                  {detail.hasDiff && (
                    <button
                      type="button"
                      onClick={onOpenDiff}
                      className="inline-flex items-center gap-1 rounded-md bg-amber-500/15 px-2 py-0.5 text-[11px] font-semibold text-amber-800 hover:bg-amber-500/25 dark:text-amber-300"
                    >
                      <GitCompareArrows className="h-3 w-3" aria-hidden="true" />
                      查看改动
                    </button>
                  )}
                </div>
                <div className={palette.muted}>
                  文字检查 {activeLint?.score ?? "-"} 分，只看用词和句式，不评好不好看。
                </div>
              </div>

              {activeLint && (
                <div className={`rounded-xl border p-3 ${palette.border} ${palette.bg}`}>
                  <div className="mb-1.5 font-semibold">双向零成本检测指标</div>
                  <div className="grid grid-cols-2 gap-1.5 tabular-nums">
                    <span>Tier1 套话：{activeLint.metrics.tier1Count}</span>
                    <span>Tier2 套话：{activeLint.metrics.tier2Count}</span>
                    <span>跨章回声：{activeLint.metrics.crossChapterEchoCount}</span>
                    <span>解释墙：{activeLint.metrics.expositionWallCount}</span>
                    <span>电报体：{activeLint.metrics.telegraphicRuns}</span>
                    <span>汇报对白：{activeLint.metrics.lectureDialogueCount}</span>
                    <span>微动作癖：{activeLint.metrics.microTicCount ?? 0}</span>
                    <span>收尾复读：{activeLint.metrics.endingMotifEchoCount ?? 0}</span>
                  </div>
                  {activeLint.issues.length > 0 && (
                    <ul className="mt-2 space-y-1 border-t border-stone-500/15 pt-2 text-[11px] text-amber-800 dark:text-amber-300">
                      {activeLint.issues.map((iss, i) => (
                        <li key={i}>• [{iss.code}] {iss.detail}</li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </div>
          ) : (
            <p className={`text-xs ${palette.muted}`}>本章暂无检查记录。</p>
          )}

          {detail.beats && detail.review?.draftPick && (
            <div className={`mt-4 space-y-3 rounded-xl border p-3 text-xs leading-6 ${palette.border} ${palette.bg}`}>
              <div>
                <div className="font-semibold">从哪开始</div>
                {detail.beats.openingBridge}
              </div>
              <div>
                <div className="font-semibold">到哪结束</div>
                {detail.beats.chapterHook}
              </div>
              {(
                [
                  ["说好要变的", detail.beats.agreedChanges],
                  ["不能违背的事实", detail.beats.contextGrounding],
                ] as const
              ).map(
                ([label, items]) =>
                  items &&
                  items.length > 0 && (
                    <div key={label}>
                      <div className="font-semibold">{label}</div>
                      <ul className="list-disc space-y-1 pl-4">
                        {items.map((text) => (
                          <li key={text}>{text}</li>
                        ))}
                      </ul>
                    </div>
                  ),
              )}
              {detail.beats.offstage && (
                <div>
                  <div className="font-semibold">暗处发生的事</div>
                  {detail.beats.offstage}
                </div>
              )}
            </div>
          )}

          {detail.beats && !detail.review?.draftPick && (
            <div className={`mt-4 rounded-xl border p-3 text-xs ${palette.border} ${palette.bg}`}>
              <div className="mb-2 font-semibold">本章 L3 细纲节拍（{detail.beats.beats.length}）</div>
              {(detail.beats.openingBridge ||
                detail.beats.coreConflict ||
                detail.beats.midChapterTurn ||
                detail.beats.payoffPoint ||
                detail.beats.emotionalArc ||
                detail.beats.premiseEcho ||
                detail.beats.hookType) && (
                <div className={`mb-2.5 space-y-1 border-b pb-2.5 text-[11px] leading-relaxed ${palette.border}`}>
                  {detail.beats.emotionalArc && (
                    <div className="text-violet-700 dark:text-violet-300">
                      <strong>情绪流向：</strong>{detail.beats.emotionalArc}
                    </div>
                  )}
                  {detail.beats.openingBridge && (
                    <div><strong>承上衔接：</strong>{detail.beats.openingBridge}</div>
                  )}
                  {detail.beats.coreConflict && (
                    <div className="text-rose-700 dark:text-rose-300">
                      <strong>核心矛盾：</strong>{detail.beats.coreConflict}
                    </div>
                  )}
                  {detail.beats.midChapterTurn && (
                    <div className="text-amber-800 dark:text-amber-300">
                      <strong>中段加速：</strong>{detail.beats.midChapterTurn}
                    </div>
                  )}
                  {detail.beats.payoffPoint && (
                    <div className="text-emerald-700 dark:text-emerald-300">
                      <strong>爽点兑现：</strong>{detail.beats.payoffPoint}
                    </div>
                  )}
                  {detail.beats.hookType && (
                    <div className="text-sky-700 dark:text-sky-300">
                      <strong>钩子风味：</strong>{HOOK_TYPE_LABELS[detail.beats.hookType]}
                    </div>
                  )}
                  {detail.beats.premiseEcho && (
                    <div className={palette.muted}><strong>主线呼应：</strong>{detail.beats.premiseEcho}</div>
                  )}
                </div>
              )}
              <ol className="space-y-2">
                {detail.beats.beats.map((b) => {
                  const weightMeta = b.weight ? BEAT_WEIGHT_META[b.weight] : null;
                  return (
                    <li key={b.order} className="leading-relaxed">
                      <strong>{b.order}. [{b.sceneLocation}]</strong>{" "}
                      {weightMeta && (
                        <span className={`mr-1 rounded px-1.5 py-0.5 text-[10px] font-semibold ${weightMeta.badgeClass}`}>
                          {weightMeta.label}
                        </span>
                      )}
                      {b.action}
                      {b.obstacle && (
                        <div className="text-rose-700 dark:text-rose-300">↳ 阻力：{b.obstacle}</div>
                      )}
                      {b.turn && (
                        <div className="text-amber-800 dark:text-amber-300">↳ 转折：{b.turn}</div>
                      )}
                      <div className="text-emerald-700 dark:text-emerald-300">↳ 变化：{b.delta}</div>
                    </li>
                  );
                })}
              </ol>
            </div>
          )}
        </>
      )}
    </div>
  );
}

export interface ReaderInspectorDrawerProps {
  detail: ChapterDetail;
  activeLint?: LintReport;
  palette: ReaderPalette;
  onClose: () => void;
  onOpenDiff: () => void;
}

export function ReaderInspectorDrawer({
  detail,
  activeLint,
  palette,
  onClose,
  onOpenDiff,
}: ReaderInspectorDrawerProps) {
  return (
    <aside
      className={`fixed inset-y-0 right-0 z-40 w-full max-w-md overflow-y-auto border-l shadow-2xl xl:sticky xl:top-14 xl:z-auto xl:h-[calc(100vh-3.5rem)] xl:w-96 xl:self-start xl:shadow-none ${palette.border} ${palette.card}`}
    >
      <ReaderInspectorContent
        detail={detail}
        activeLint={activeLint}
        palette={palette}
        onOpenDiff={onOpenDiff}
        showHeaderClose
        onClose={onClose}
      />
    </aside>
  );
}
