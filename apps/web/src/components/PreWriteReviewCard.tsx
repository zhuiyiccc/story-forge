import { useEffect, useState } from "react";
import { BookMarked, Check, Sparkles, Users, X } from "lucide-react";
import { api } from "../api";
import type { CharacterItem } from "../types";

interface PreWriteReviewCardProps {
  slug: string;
  onOpenBible?: () => void;
  onOpenMemory?: () => void;
  onPlanFirstChapter?: () => void;
}

const ROLE_LABELS: Record<string, string> = {
  protagonist: "主角",
  major: "核心",
  supporting: "配角",
  antagonist: "对手",
  minor: "次要",
};

function stripMarkdownPreview(md: string, maxChars = 280): string {
  const cleaned = md
    .replace(/^#+\s*/gm, "")
    .replace(/\*\*/g, "")
    .replace(/^\s*[-*]\s+/gm, "· ")
    .replace(/\n{2,}/g, "\n")
    .trim();
  if (cleaned.length <= maxChars) return cleaned;
  return `${cleaned.slice(0, maxChars).trim()}…`;
}

export function PreWriteReviewCard({
  slug,
  onOpenBible,
  onOpenMemory,
  onPlanFirstChapter,
}: PreWriteReviewCardProps) {
  const storageKey = `sf_prewrite_review_dismissed_${slug}`;
  const [dismissed, setDismissed] = useState<boolean>(() => {
    try {
      return localStorage.getItem(storageKey) === "1";
    } catch {
      return false;
    }
  });
  const [loading, setLoading] = useState(true);
  const [stylePreview, setStylePreview] = useState<string>("");
  const [characters, setCharacters] = useState<CharacterItem[]>([]);

  useEffect(() => {
    try {
      setDismissed(localStorage.getItem(storageKey) === "1");
    } catch {
      setDismissed(false);
    }
  }, [storageKey]);

  useEffect(() => {
    if (dismissed) return;
    let cancelled = false;
    setLoading(true);
    void Promise.all([api.getBible(slug).catch(() => null), api.getMemory(slug).catch(() => null)])
      .then(([bible, mem]) => {
        if (cancelled) return;
        setStylePreview(stripMarkdownPreview(bible?.styleGuideMarkdown ?? "", 300));
        setCharacters((mem?.characters ?? []).slice(0, 6));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [slug, dismissed]);

  if (dismissed) return null;

  const handleDismiss = () => {
    setDismissed(true);
    try {
      localStorage.setItem(storageKey, "1");
    } catch {
      // ignore storage errors
    }
  };

  return (
    <section
      data-testid="prewrite-review-card"
      className="rounded-2xl border border-amber-200 bg-gradient-to-br from-amber-50/80 via-white to-stone-50 p-4 text-left shadow-xs sm:p-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex items-start gap-2.5">
          <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-amber-100 text-amber-800">
            <Sparkles className="h-4 w-4" />
          </div>
          <div>
            <h3 className="text-sm font-bold text-stone-900">
              开写前 30 秒核对 · 把控全书语感与初始人设
            </h3>
            <p className="mt-0.5 text-xs text-stone-600">
              AI 刚为你生成了初始《文风手册》和核心人物档案，后续每一章都会严格遵循它们。建议先扫一眼，不合心意的语感或口癖在第 1 章前微调最省力。
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={handleDismiss}
          title="已确认，收起引导"
          className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium text-stone-500 hover:bg-stone-100 hover:text-stone-800"
        >
          <X className="h-3.5 w-3.5" />
          收起
        </button>
      </div>

      {loading ? (
        <div className="mt-3 rounded-xl border border-stone-200/70 bg-white/80 p-3 text-xs text-stone-500">
          正在读取初始文风手册与角色档案…
        </div>
      ) : (
        <div className="mt-3.5 grid grid-cols-1 gap-3 lg:grid-cols-2">
          {/* Style Guide Snapshot */}
          <div className="flex flex-col justify-between rounded-xl border border-stone-200/80 bg-white p-3.5">
            <div>
              <div className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-stone-800">
                <BookMarked className="h-3.5 w-3.5 text-amber-600" />
                文风手册摘要（bible/style-guide.md）
              </div>
              <p className="whitespace-pre-line text-xs leading-relaxed text-stone-600">
                {stylePreview || "尚未填写文风手册，可前往蓝本大纲补充你偏好的叙事口吻。"}
              </p>
            </div>
            {onOpenBible && (
              <div className="mt-3 pt-2 border-t border-stone-100">
                <button
                  type="button"
                  onClick={onOpenBible}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-100"
                >
                  <BookMarked className="h-3.5 w-3.5" aria-hidden="true" />
                  微调文风手册与世界观
                </button>
              </div>
            )}
          </div>

          {/* Initial Cast Snapshot */}
          <div className="flex flex-col justify-between rounded-xl border border-stone-200/80 bg-white p-3.5">
            <div>
              <div className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-stone-800">
                <Users className="h-3.5 w-3.5 text-amber-600" aria-hidden="true" />
                初始核心人设（{characters.length} 位）
              </div>
              {characters.length > 0 ? (
                <ul className="space-y-1.5 text-xs text-stone-600">
                  {characters.map((ch) => (
                    <li key={ch.id} className="leading-snug">
                      <span className="font-semibold text-stone-900">{ch.name}</span>
                      <span className="ml-1 rounded bg-stone-100 px-1 py-0.5 text-[10px] text-stone-600">
                        {ROLE_LABELS[ch.role] ?? ch.role}
                      </span>
                      <span className="ml-1.5 text-stone-600">
                        {ch.personalityCore}
                        {ch.speechStyle ? ` · 声线：${ch.speechStyle}` : ""}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-xs text-stone-500">暂无初始人物档案，可前往记忆档案添加。</p>
              )}
            </div>
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-stone-100 pt-2">
              {onOpenMemory ? (
                <button
                  type="button"
                  onClick={onOpenMemory}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-stone-300 bg-white px-3 py-1.5 text-xs font-semibold text-stone-800 hover:bg-stone-50"
                >
                  <Users className="h-3.5 w-3.5" aria-hidden="true" />
                  微调初始人设与势力
                </button>
              ) : (
                <span />
              )}
              <div className="flex flex-wrap items-center gap-1.5">
                {onPlanFirstChapter && (
                  <button
                    type="button"
                    onClick={onPlanFirstChapter}
                    className="inline-flex items-center gap-1 rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-100"
                  >
                    先规划第 1 章细纲
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleDismiss}
                  className="inline-flex items-center gap-1 rounded-lg bg-stone-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-stone-800"
                >
                  <Check className="h-3.5 w-3.5" aria-hidden="true" />
                  确认无误，准备开写
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
