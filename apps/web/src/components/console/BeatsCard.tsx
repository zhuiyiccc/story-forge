import { useState } from "react";
import { ArrowDown, ArrowLeft, ArrowUp, Play, Plus, RotateCcw, Trash2 } from "lucide-react";
import type { ChapterBeatItem, ChapterBeatsData, PendingPickData, PickAnswerData } from "../../types";
import { RedoGuidanceBox } from "./RedoGuidanceBox";

type BeatsPick = Extract<PendingPickData, { kind: "beats" }>;

export interface BeatsCardProps {
  pick: BeatsPick;
  busy: boolean;
  onAnswer: (answer: PickAnswerData) => void;
}

const MIN_BEATS = 2;
const MAX_BEATS = 6;
const FIELD = "w-full rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 text-sm text-stone-800 focus:border-amber-600 focus:outline-none";
const SMALL_BUTTON =
  "inline-flex items-center gap-1 rounded-lg border border-stone-300 bg-white px-3 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-50 disabled:opacity-50";

export function BeatsCard({ pick, busy, onAnswer }: BeatsCardProps) {
  const [draft, setDraft] = useState<ChapterBeatsData>(pick.beats);
  const [showRedoBox, setShowRedoBox] = useState(false);

  const setBeats = (beats: ChapterBeatItem[]) =>
    setDraft((d) => ({ ...d, beats: beats.map((b, i) => ({ ...b, order: i + 1 })) }));
  const patchBeat = (i: number, patch: Partial<ChapterBeatItem>) =>
    setBeats(draft.beats.map((b, k) => (k === i ? { ...b, ...patch } : b)));
  const move = (i: number, to: number) => {
    const next = [...draft.beats];
    const [b] = next.splice(i, 1);
    if (b) next.splice(to, 0, b);
    setBeats(next);
  };
  const addBeat = () => {
    const last = draft.beats.at(-1);
    setBeats([
      ...draft.beats,
      {
        order: 0,
        sceneLocation: last?.sceneLocation ?? "",
        characters: last?.characters ?? [draft.povCharacter],
        action: "",
        delta: "",
      },
    ]);
  };
  const incomplete =
    !draft.title.trim() ||
    draft.beats.some((b) => !b.sceneLocation.trim() || !b.action.trim() || !b.delta.trim());

  return (
    <section aria-label="定细纲" className="rounded-2xl border-2 border-amber-300 bg-white p-5 shadow-xs">
      <h3 className="text-sm font-bold text-stone-900">第 {pick.chapterNumber} 章细纲，确认后照着写</h3>
      <p className="mt-0.5 text-xs text-stone-600">
        几稿都会按这里的情节和顺序写，不同的只是写法。想改情节，现在改最省事。
      </p>

      <dl className="mt-3 space-y-1 rounded-xl border border-stone-200 bg-[#faf8f4] p-3 text-xs leading-5 text-stone-700">
        {pick.outline.volumeGoal && (
          <div>
            <dt className="inline font-semibold">本卷目标：</dt>
            <dd className="inline">{pick.outline.volumeGoal}</dd>
          </div>
        )}
        <div>
          <dt className="inline font-semibold">全书结局：</dt>
          <dd className="inline">{pick.outline.ending}</dd>
        </div>
      </dl>

      <div className="mt-3 grid grid-cols-1 gap-3 text-xs text-stone-600 sm:grid-cols-2">
        <label className="block">
          <span className="mb-1 block font-medium">章名</span>
          <input className={FIELD} value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} />
        </label>
        <label className="block">
          <span className="mb-1 block font-medium">这一章把本卷推进到哪一步</span>
          <input
            className={FIELD}
            value={draft.outlineStep ?? ""}
            onChange={(e) => setDraft({ ...draft, outlineStep: e.target.value })}
          />
        </label>
        <label className="block">
          <span className="mb-1 block font-medium">从这里开始</span>
          <textarea
            rows={2}
            className={FIELD}
            value={draft.openingBridge ?? ""}
            onChange={(e) => setDraft({ ...draft, openingBridge: e.target.value })}
          />
        </label>
        <label className="block">
          <span className="mb-1 block font-medium">到这里结束</span>
          <textarea
            rows={2}
            className={FIELD}
            value={draft.chapterHook ?? ""}
            onChange={(e) => setDraft({ ...draft, chapterHook: e.target.value })}
          />
        </label>
      </div>

      <ol className="mt-3 space-y-2.5">
        {draft.beats.map((b, i) => (
          <li key={i} aria-label={`情节点 ${i + 1}`} className="rounded-xl border border-stone-200 bg-[#faf8f4] p-3">
            <div className="flex flex-wrap items-center gap-2 text-xs text-stone-600">
              <span className="font-bold text-stone-900">{i + 1}</span>
              <input
                aria-label={`情节点 ${i + 1} 地点`}
                className="w-44 rounded-lg border border-stone-300 bg-white px-2 py-1"
                value={b.sceneLocation}
                onChange={(e) => patchBeat(i, { sceneLocation: e.target.value })}
              />
              <span>{b.characters.join("、")}</span>
              <span className="ml-auto inline-flex gap-1">
                <button type="button" aria-label={`情节点 ${i + 1} 上移`} disabled={busy || i === 0} onClick={() => move(i, i - 1)} className="rounded p-1 hover:bg-stone-200 disabled:opacity-30">
                  <ArrowUp className="h-3.5 w-3.5" />
                </button>
                <button type="button" aria-label={`情节点 ${i + 1} 下移`} disabled={busy || i === draft.beats.length - 1} onClick={() => move(i, i + 1)} className="rounded p-1 hover:bg-stone-200 disabled:opacity-30">
                  <ArrowDown className="h-3.5 w-3.5" />
                </button>
                <button type="button" aria-label={`删除情节点 ${i + 1}`} disabled={busy || draft.beats.length <= MIN_BEATS} onClick={() => setBeats(draft.beats.filter((_, k) => k !== i))} className="rounded p-1 hover:bg-stone-200 disabled:opacity-30">
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </span>
            </div>
            <div className="mt-2 grid grid-cols-1 gap-2 text-xs text-stone-600 sm:grid-cols-3">
              <label className="block">
                <span className="mb-1 block">谁为了什么做了什么</span>
                <textarea rows={3} className={FIELD} value={b.action} onChange={(e) => patchBeat(i, { action: e.target.value })} />
              </label>
              <label className="block">
                <span className="mb-1 block">什么拦着（可空）</span>
                <textarea rows={3} className={FIELD} value={b.obstacle ?? ""} onChange={(e) => patchBeat(i, { obstacle: e.target.value })} />
              </label>
              <label className="block">
                <span className="mb-1 block">局面变成什么样</span>
                <textarea rows={3} className={FIELD} value={b.delta} onChange={(e) => patchBeat(i, { delta: e.target.value })} />
              </label>
            </div>
          </li>
        ))}
      </ol>
      <button type="button" disabled={busy || draft.beats.length >= MAX_BEATS} onClick={addBeat} className={`mt-2 ${SMALL_BUTTON}`}>
        <Plus className="h-3.5 w-3.5" />
        加一个情节点
      </button>

      {showRedoBox && (
        <RedoGuidanceBox
          kind="beats"
          busy={busy}
          onCancel={() => setShowRedoBox(false)}
          onSubmit={(guidance) => {
            setShowRedoBox(false);
            onAnswer({ kind: "redo", what: "beats", ...(guidance ? { guidance } : {}) });
          }}
        />
      )}

      <div className="mt-3 flex flex-wrap items-center gap-2">
        {pick.canBackToDirections && (
          <button type="button" disabled={busy} onClick={() => onAnswer({ kind: "back", to: "directions" })} className={SMALL_BUTTON}>
            <ArrowLeft className="h-3.5 w-3.5" />
            退回挑走向
          </button>
        )}
        <button type="button" disabled={busy} onClick={() => setShowRedoBox((v) => !v)} className={SMALL_BUTTON}>
          <RotateCcw className="h-3.5 w-3.5" />
          重写细纲
        </button>
        <button
          type="button"
          disabled={busy || incomplete}
          onClick={() => onAnswer({ kind: "beats", beats: draft })}
          className="ml-auto inline-flex items-center gap-1 rounded-lg bg-amber-700 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-amber-800 disabled:opacity-50"
        >
          <Play className="h-3.5 w-3.5" />
          照这个写
        </button>
      </div>
      {incomplete && <p className="mt-1.5 text-right text-xs text-stone-600">章名和每个情节点的地点、做了什么、结果都要填</p>}
    </section>
  );
}
