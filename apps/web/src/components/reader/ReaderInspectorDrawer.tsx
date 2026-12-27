import { GitCompareArrows, X } from "lucide-react";
import type { BeatWeight, ChapterDetail, HookType, LintReport } from "../../types";
import type { ReaderPalette } from "./readerTheme";

const ELEVATION_ISSUE_LABELS: Record<string, string> = {
  weak_opening_hook: "开篇抓力偏弱",
  flat_spotlight: "焦点戏写扁",
  missing_emotional_pulse: "缺少情绪脉冲",
  weak_chapter_hook: "章末翻页欲偏弱",
};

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
              {detail.review.draftPick ? (
                <div className={`rounded-xl border p-3 leading-6 ${palette.border} ${palette.bg}`}>
                  <div className="font-semibold">
                    {detail.review.draftPick.by === "user" ? "你选了" : "自动选了"} {detail.review.draftPick.candidates}{" "}
                    稿里的第 {detail.review.draftPick.index} 稿
                  </div>
                  <div className={palette.muted}>
                    文风检查 {activeLint?.score ?? "-"} 分，只看用词和句式，不评好不好看。
                  </div>
                </div>
              ) : (
                <>
              <div className="grid grid-cols-3 gap-2 tabular-nums">
                <div className={`rounded-xl border p-2.5 text-center ${palette.border} ${palette.bg}`}>
                  <div className={palette.muted}>Linter</div>
                  <div className="mt-0.5 text-lg font-bold text-emerald-700 dark:text-emerald-300">
                    {activeLint?.score ?? "-"}
                  </div>
                </div>
                <div className={`rounded-xl border p-2.5 text-center ${palette.border} ${palette.bg}`}>
                  <div className={palette.muted}>Critic 综合</div>
                  <div className="mt-0.5 text-lg font-bold">{detail.review.criticReview.overallScore}</div>
                </div>
                <div className={`rounded-xl border p-2.5 text-center ${palette.border} ${palette.bg}`}>
                  <div className={palette.muted}>人味自然度</div>
                  <div className={`mt-0.5 text-lg font-bold ${palette.accentText}`}>
                    {detail.review.criticReview.naturalnessScore}
                  </div>
                </div>
              </div>

              {(typeof detail.review.criticReview.clarityScore === "number" ||
                typeof detail.review.criticReview.engagementScore === "number" ||
                typeof detail.review.criticReview.hookPullScore === "number") && (
                <div className="grid grid-cols-3 gap-2 tabular-nums">
                  <div className={`rounded-xl border p-2.5 text-center ${palette.border} ${palette.bg}`}>
                    <div className={palette.muted}>剧情清晰度</div>
                    <div className="mt-0.5 text-lg font-bold text-sky-700 dark:text-sky-300">
                      {detail.review.criticReview.clarityScore ?? "-"}
                    </div>
                  </div>
                  <div className={`rounded-xl border p-2.5 text-center ${palette.border} ${palette.bg}`}>
                    <div className={palette.muted}>矛盾 / 爽感</div>
                    <div className="mt-0.5 text-lg font-bold text-rose-700 dark:text-rose-300">
                      {detail.review.criticReview.engagementScore ?? "-"}
                    </div>
                  </div>
                  <div className={`rounded-xl border p-2.5 text-center ${palette.border} ${palette.bg}`}>
                    <div className={palette.muted}>追读拉力</div>
                    <div className="mt-0.5 text-lg font-bold text-violet-700 dark:text-violet-300">
                      {detail.review.criticReview.hookPullScore ?? "-"}
                    </div>
                  </div>
                </div>
              )}

              <div className={`rounded-xl border p-3 ${palette.border} ${palette.bg}`}>
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <span className="font-semibold">LineEditor 定点精修</span>
                  {detail.hasDiff && (
                    <button
                      type="button"
                      onClick={onOpenDiff}
                      className="inline-flex items-center gap-1 rounded-md bg-amber-500/15 px-2 py-0.5 text-[11px] font-semibold text-amber-800 hover:bg-amber-500/25 dark:text-amber-300"
                    >
                      <GitCompareArrows className="h-3 w-3" aria-hidden="true" />
                      查看 Diff
                    </button>
                  )}
                </div>
                <div className={`tabular-nums ${palette.muted}`}>
                  状态：<strong>{detail.review.lineEditorDecision}</strong> · 字数：
                  {detail.review.wordCountBeforePolish} → {detail.review.wordCountAfterPolish}
                </div>
              </div>
                </>
              )}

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

              {(detail.review.criticReview.engagementIssues?.length ?? 0) > 0 && (
                <div className={`rounded-xl border p-3 ${palette.border} ${palette.bg}`}>
                  <div className="mb-1.5 font-semibold">Critic 标出的清晰度 / 张力 / 追读升华点</div>
                  <ul className="space-y-2">
                    {detail.review.criticReview.engagementIssues!.map((eng, i) => {
                      const elevationLabel = ELEVATION_ISSUE_LABELS[eng.type];
                      return (
                        <li key={i} className="leading-relaxed">
                          <span
                            className={`font-medium ${
                              elevationLabel
                                ? "text-violet-700 dark:text-violet-300"
                                : "text-sky-700 dark:text-sky-300"
                            }`}
                          >
                            [{eng.paragraphIndex !== undefined ? `P${eng.paragraphIndex}/` : ""}
                            {elevationLabel ? `追读升华·${elevationLabel}` : eng.type}]
                          </span>{" "}
                          {eng.fixAdvice}
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}

              {detail.review.criticReview.oocIssues.length > 0 && (
                <div className={`rounded-xl border p-3 ${palette.border} ${palette.bg}`}>
                  <div className="mb-1.5 font-semibold">Critic 标出的声线/OOC 修正点</div>
                  <ul className="space-y-1.5">
                    {detail.review.criticReview.oocIssues.map((o, i) => (
                      <li key={i} className="leading-relaxed">
                        <span className="font-medium text-purple-700 dark:text-purple-300">[{o.character}]</span>{" "}
                        {o.description}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {detail.review.criticReview.naturalnessIssues.length > 0 && (
                <div className={`rounded-xl border p-3 ${palette.border} ${palette.bg}`}>
                  <div className="mb-1.5 font-semibold">Critic 标出的人味润色点</div>
                  <ul className="space-y-2">
                    {detail.review.criticReview.naturalnessIssues.map((n, i) => (
                      <li key={i} className="leading-relaxed">
                        <span className="font-medium text-amber-800 dark:text-amber-300">
                          [P{n.paragraphIndex}/{n.type}]
                        </span>{" "}
                        {n.polishAdvice}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {detail.review.criticReview.bloatIssues.length > 0 && (
                <div className={`rounded-xl border p-3 ${palette.border} ${palette.bg}`}>
                  <div className="mb-1.5 font-semibold">Critic 标出的废话删减点</div>
                  <ul className="space-y-2">
                    {detail.review.criticReview.bloatIssues.map((b, i) => (
                      <li key={i} className="leading-relaxed">
                        <span className="font-medium text-rose-700 dark:text-rose-300">
                          [P{b.paragraphIndex}/{b.type}]
                        </span>{" "}
                        {b.trimAdvice}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          ) : (
            <p className={`text-xs ${palette.muted}`}>本章暂无审校日志。</p>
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
