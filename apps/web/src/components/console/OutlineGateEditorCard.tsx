import { ClipboardList, Play, Save } from "lucide-react";
import type { BeatWeight, ChapterBeatsData, HookType } from "../../types";

const HOOK_TYPE_OPTIONS: Array<{ value: HookType; label: string }> = [
  { value: "cognitive_twist", label: "认知反转 / 信息颠覆" },
  { value: "reward_tease", label: "收获或破局临门一脚" },
  { value: "relational_shift", label: "人物关系 / 立场异动" },
  { value: "dilemma", label: "两难抉择 / 进退取舍" },
  { value: "escalation", label: "局势升级 / 新变数逼近" },
  { value: "lingering_aftermath", label: "余韵留白 / 暗涌回味" },
];

const BEAT_WEIGHT_OPTIONS: Array<{ value: BeatWeight; label: string; activeClass: string }> = [
  { value: "brief", label: "快切过渡", activeClass: "bg-sky-100 text-sky-800 border-sky-300" },
  { value: "normal", label: "常规展开", activeClass: "bg-stone-200 text-stone-800 border-stone-300" },
  { value: "spotlight", label: "重点特写", activeClass: "bg-amber-100 text-amber-900 border-amber-400" },
];

export interface OutlineGateEditorCardProps {
  pendingBeats: ChapterBeatsData;
  savingBeats: boolean;
  onChangeBeats: (next: ChapterBeatsData) => void;
  onSaveBeats: (draftImmediately: boolean) => void;
}

export function OutlineGateEditorCard({
  pendingBeats,
  savingBeats,
  onChangeBeats,
  onSaveBeats,
}: OutlineGateEditorCardProps) {
  return (
    <section className="rounded-2xl border-2 border-amber-300 bg-amber-50/40 p-5 shadow-xs">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-200 pb-3">
        <div>
          <h3 className="flex items-center gap-2 text-sm font-bold text-stone-900">
            <ClipboardList className="h-4 w-4 text-amber-600" />
            二段式共创 · 待确认第 {pendingBeats.chapterNumber} 章细纲
          </h3>
          <p className="mt-0.5 text-xs text-stone-600">
            可直接修改章名、情绪节拍、反转支点或每一拍的阻力/转折/结果，保存后点击右侧按钮即按此细纲撰写正文。
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={savingBeats}
            onClick={() => onSaveBeats(false)}
            className="inline-flex items-center gap-1 rounded-lg border border-stone-300 bg-white px-3 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-50"
          >
            <Save className="h-3.5 w-3.5" />
            仅保存细纲
          </button>
          <button
            type="button"
            disabled={savingBeats}
            onClick={() => onSaveBeats(true)}
            className="inline-flex items-center gap-1 rounded-lg bg-amber-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-amber-700"
          >
            <Play className="h-3.5 w-3.5" />
            确认细纲并写正文
          </button>
        </div>
      </div>

      <div className="mt-3 grid grid-cols-1 gap-3 text-xs sm:grid-cols-3">
        <div>
          <label className="mb-1 block font-medium text-stone-600">章节标题</label>
          <input
            value={pendingBeats.title}
            onChange={(e) => onChangeBeats({ ...pendingBeats, title: e.target.value })}
            className="w-full rounded-lg border border-stone-300 bg-white px-2.5 py-1.5"
          />
        </div>
        <div>
          <label className="mb-1 block font-medium text-stone-600">情绪节拍</label>
          <select
            value={pendingBeats.emotionalBeat ?? "buildup"}
            onChange={(e) => onChangeBeats({ ...pendingBeats, emotionalBeat: e.target.value })}
            className="w-full rounded-lg border border-stone-300 bg-white px-2.5 py-1.5"
          >
            <option value="buildup">buildup（蓄压/受阻）</option>
            <option value="payoff">payoff（反杀/爽点突破）</option>
            <option value="reversal">reversal（意外反转/升级）</option>
            <option value="breather">breather（人物温情/缓冲）</option>
            <option value="climax_closure">climax_closure（高潮清算）</option>
          </select>
        </div>
        <div>
          <label className="mb-1 block font-medium text-stone-600">本章钩子 / 反转支点</label>
          <input
            value={pendingBeats.chapterHook ?? ""}
            onChange={(e) => onChangeBeats({ ...pendingBeats, chapterHook: e.target.value })}
            placeholder="具体画面或信息差钩子..."
            className="w-full rounded-lg border border-stone-300 bg-white px-2.5 py-1.5"
          />
        </div>
      </div>

      <div className="mt-2.5 grid grid-cols-1 gap-2.5 text-xs sm:grid-cols-2">
        <div>
          <label className="mb-1 block font-medium text-stone-600">
            承上衔接方案（openingBridge）
          </label>
          <input
            value={pendingBeats.openingBridge ?? ""}
            onChange={(e) => onChangeBeats({ ...pendingBeats, openingBridge: e.target.value })}
            placeholder="第 1 拍如何正面承接上一章末尾的未完动作/悬念..."
            className="w-full rounded-lg border border-stone-300 bg-white px-2.5 py-1.5"
          />
        </div>
        <div>
          <label className="mb-1 block font-medium text-stone-600">
            核心矛盾与后果（coreConflict）
          </label>
          <input
            value={pendingBeats.coreConflict ?? ""}
            onChange={(e) => onChangeBeats({ ...pendingBeats, coreConflict: e.target.value })}
            placeholder="谁想达成什么 vs 谁拼死阻拦 + 失败后果..."
            className="w-full rounded-lg border border-stone-300 bg-white px-2.5 py-1.5"
          />
        </div>
        <div>
          <label className="mb-1 block font-medium text-stone-600">
            中段加速点（midChapterTurn）
          </label>
          <input
            value={pendingBeats.midChapterTurn ?? ""}
            onChange={(e) => onChangeBeats({ ...pendingBeats, midChapterTurn: e.target.value })}
            placeholder="40%-60%处的正面碰撞/线索拼合/小反转..."
            className="w-full rounded-lg border border-stone-300 bg-white px-2.5 py-1.5"
          />
        </div>
        <div>
          <label className="mb-1 block font-medium text-stone-600">
            爽点 / 情绪兑现点（payoffPoint）
          </label>
          <input
            value={pendingBeats.payoffPoint ?? ""}
            onChange={(e) => onChangeBeats({ ...pendingBeats, payoffPoint: e.target.value })}
            placeholder="主角反制/打脸/巧用规则破局/实质收获..."
            className="w-full rounded-lg border border-emerald-300 bg-emerald-50/30 px-2.5 py-1.5"
          />
        </div>
        <div>
          <label className="mb-1 block font-medium text-stone-600">
            本章情绪流向（emotionalArc，可选）
          </label>
          <input
            value={pendingBeats.emotionalArc ?? ""}
            onChange={(e) =>
              onChangeBeats({ ...pendingBeats, emotionalArc: e.target.value || undefined })
            }
            placeholder="例如：侥幸松气 → 察觉异常的冷意 → 针锋相对 → 险胜后的隐忧"
            className="w-full rounded-lg border border-violet-200 bg-violet-50/25 px-2.5 py-1.5"
          />
        </div>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <div>
            <label className="mb-1 block font-medium text-stone-600">
              钩子风味（hookType，可选）
            </label>
            <select
              value={pendingBeats.hookType ?? ""}
              onChange={(e) =>
                onChangeBeats({
                  ...pendingBeats,
                  hookType: (e.target.value || undefined) as HookType | undefined,
                })
              }
              className="w-full rounded-lg border border-stone-300 bg-white px-2.5 py-1.5"
            >
              <option value="">自动 / 不指定</option>
              {HOOK_TYPE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1 block font-medium text-stone-600">
              主线母题自然呼应（premiseEcho，可选）
            </label>
            <input
              value={pendingBeats.premiseEcho ?? ""}
              onChange={(e) =>
                onChangeBeats({ ...pendingBeats, premiseEcho: e.target.value || undefined })
              }
              placeholder="仅自然触及时填写，切忌生硬喊口号"
              className="w-full rounded-lg border border-stone-300 bg-white px-2.5 py-1.5"
            />
          </div>
        </div>
      </div>

      <div className="mt-3 space-y-2.5">
        {pendingBeats.beats.map((b, idx) => (
          <div
            key={b.order}
            className="space-y-2 rounded-xl border border-stone-200 bg-white p-3 text-xs"
          >
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded bg-stone-900 px-1.5 py-0.5 font-mono text-[11px] text-white">
                Beat {b.order}
              </span>
              <div className="inline-flex items-center gap-1" role="group" aria-label={`Beat ${b.order} 镜头权重`}>
                {BEAT_WEIGHT_OPTIONS.map((opt) => {
                  const active = (b.weight ?? "normal") === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => {
                        const next = [...pendingBeats.beats];
                        next[idx] = { ...b, weight: opt.value };
                        onChangeBeats({ ...pendingBeats, beats: next });
                      }}
                      className={`rounded-md border px-2 py-0.5 text-[11px] font-medium transition ${
                        active
                          ? opt.activeClass
                          : "border-stone-200 bg-stone-50 text-stone-500 hover:bg-stone-100"
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
              <input
                value={b.sceneLocation}
                onChange={(e) => {
                  const next = [...pendingBeats.beats];
                  next[idx] = { ...b, sceneLocation: e.target.value };
                  onChangeBeats({ ...pendingBeats, beats: next });
                }}
                className="w-40 rounded border border-stone-200 px-2 py-1 text-xs"
                placeholder="地点"
              />
              <span className="text-stone-400">人物：{b.characters.join("、")}</span>
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <input
                value={b.action}
                onChange={(e) => {
                  const next = [...pendingBeats.beats];
                  next[idx] = { ...b, action: e.target.value };
                  onChangeBeats({ ...pendingBeats, beats: next });
                }}
                className="rounded border border-stone-200 px-2 py-1"
                placeholder="核心行动"
              />
              <input
                value={b.delta}
                onChange={(e) => {
                  const next = [...pendingBeats.beats];
                  next[idx] = { ...b, delta: e.target.value };
                  onChangeBeats({ ...pendingBeats, beats: next });
                }}
                className="rounded border border-emerald-200 bg-emerald-50/30 px-2 py-1"
                placeholder="必须落地的变化 (delta)"
              />
              <input
                value={b.obstacle ?? ""}
                onChange={(e) => {
                  const next = [...pendingBeats.beats];
                  next[idx] = { ...b, obstacle: e.target.value };
                  onChangeBeats({ ...pendingBeats, beats: next });
                }}
                className="rounded border border-stone-200 px-2 py-1"
                placeholder="阻力/反制 (obstacle，可选)"
              />
              <input
                value={b.turn ?? ""}
                onChange={(e) => {
                  const next = [...pendingBeats.beats];
                  next[idx] = { ...b, turn: e.target.value };
                  onChangeBeats({ ...pendingBeats, beats: next });
                }}
                className="rounded border border-amber-200 bg-amber-50/30 px-2 py-1"
                placeholder="本拍转折/信息差揭露 (turn，可选)"
              />
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
