import { useState } from "react";
import { RotateCcw, X } from "lucide-react";

export interface RedoGuidanceBoxProps {
  kind: "drafts" | "beats" | "directions";
  busy: boolean;
  initialGuidance?: string;
  onCancel: () => void;
  onSubmit: (guidance: string) => void;
}

const QUICK_HINTS: Record<"drafts" | "beats" | "directions", string[]> = {
  drafts: [
    "开头直接进入冲突，减少铺垫和心理描写",
    "节奏更紧凑，强化人物对话交锋",
    "多写人物当下的感受，少交代来龙去脉",
    "把最要紧的那一场放慢写足",
  ],
  beats: [
    "情节太满，减掉一两个情节点",
    "起因不够清楚，补上人物为什么这么做",
    "阻力换一种来源",
    "结尾停在更早的地方",
  ],
  directions: [
    "偏悬疑查案与线索博弈，减少正面硬碰硬",
    "让配角或对手先主动出招打破局面",
    "放慢节奏，侧重人物关系拉扯与秘密试探",
    "离本卷目标更近一点，别绕支线",
  ],
};

export function RedoGuidanceBox({
  kind,
  busy,
  initialGuidance = "",
  onCancel,
  onSubmit,
}: RedoGuidanceBoxProps) {
  const [guidance, setGuidance] = useState(initialGuidance);
  const isDrafts = kind === "drafts";
  const isBeats = kind === "beats";
  const trimmed = guidance.trim();

  const appendHint = (hint: string) => {
    setGuidance((prev) => {
      const clean = prev.trim();
      if (!clean) return hint;
      if (clean.includes(hint)) return clean;
      return `${clean}；${hint}`;
    });
  };

  return (
    <div
      role="region"
      aria-label={isDrafts ? "重写新稿要求" : isBeats ? "重写细纲要求" : "换一批走向要求"}
      className="mt-3 rounded-xl border border-amber-300 bg-amber-50/60 p-3.5 text-xs"
    >
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="font-semibold text-stone-900">
            {isDrafts ? "告诉 AI 新稿要怎么写（选填）" : isBeats ? "告诉 AI 细纲要怎么改（选填）" : "告诉 AI 新一批走向要怎么想（选填）"}
          </p>
          <p className="mt-0.5 text-[11px] text-stone-600">
            {isDrafts
              ? "写下你对新稿的关键要求、想避开的问题或必须出现的情节，留空则直接换切入角度重写。"
              : isBeats
                ? "写下哪里不对、想换成什么，留空则按同一个走向换一种安排。"
                : "写下你偏好的冲突类型、人物行动或想避开的套路，留空则自动避开已否掉的走向重新构思。"}
          </p>
        </div>
        <button
          type="button"
          onClick={onCancel}
          aria-label="收起要求输入"
          title="收起"
          className="rounded-lg p-1 text-stone-500 hover:bg-amber-100 hover:text-stone-800"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      <div className="mt-2 flex flex-wrap gap-1.5">
        {QUICK_HINTS[kind].map((hint) => (
          <button
            key={hint}
            type="button"
            disabled={busy}
            onClick={() => appendHint(hint)}
            className="rounded-full border border-amber-200 bg-white px-2.5 py-0.5 text-[11px] text-stone-700 transition hover:border-amber-400 hover:bg-amber-50 disabled:opacity-50"
          >
            + {hint}
          </button>
        ))}
      </div>

      <textarea
        rows={2}
        maxLength={1500}
        disabled={busy}
        value={guidance}
        onChange={(e) => setGuidance(e.target.value)}
        onKeyDown={(e) => {
          if ((e.metaKey || e.ctrlKey) && e.key === "Enter" && !e.nativeEvent.isComposing && !busy) {
            e.preventDefault();
            onSubmit(trimmed);
          }
        }}
        placeholder={
          isDrafts
            ? "例如：上一批节奏太拖沓，这次从两人推门对峙直接写起；必须让林霜先试探出钥匙的下落；结尾停在门外脚步声。"
            : isBeats
              ? "例如：第三个情节点去掉，让两人在门口就吵起来。"
              : "例如：别走硬闯仓库的路线，我想看陈砚先去找老何的家人。"
        }
        aria-label={isDrafts ? "重写新稿关键信息" : isBeats ? "重写细纲关键信息" : "换一批走向关键信息"}
        className="mt-2 w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm text-stone-800 focus:border-amber-600 focus:outline-none"
      />

      <div className="mt-2.5 flex flex-wrap items-center justify-end gap-2">
        <button
          type="button"
          disabled={busy}
          onClick={onCancel}
          className="rounded-lg border border-stone-300 bg-white px-3 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-50 disabled:opacity-50"
        >
          取消
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => onSubmit(trimmed)}
          className="inline-flex items-center gap-1 rounded-lg bg-amber-700 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-amber-800 disabled:opacity-50"
        >
          <RotateCcw className="h-3.5 w-3.5" />
          {isDrafts
            ? trimmed
              ? "按要求重写新稿"
              : "直接重写一批新稿"
            : isBeats
              ? trimmed
                ? "按要求重写细纲"
                : "直接重写细纲"
              : trimmed
              ? "按要求换一批走向"
              : "直接换一批走向"}
        </button>
      </div>
    </div>
  );
}
