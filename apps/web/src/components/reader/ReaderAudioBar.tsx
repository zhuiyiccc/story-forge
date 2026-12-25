import {
  Loader2,
  Mic,
  Pause,
  Play,
  Settings2,
  SkipBack,
  SkipForward,
  Sparkles,
  Square,
  Users,
  X,
} from "lucide-react";
import { formatBrowserVoiceLabel, type useSpeechReader } from "../../hooks/useSpeechReader";
import type { ChapterDetail } from "../../types";
import { SPEECH_RATES, type ReaderPalette } from "./readerTheme";

export interface ReaderAudioBarProps {
  detail: ChapterDetail;
  paragraphsCount: number;
  speech: ReturnType<typeof useSpeechReader>;
  palette: ReaderPalette;
  multiVoiceEnabled?: boolean;
  isOffline?: boolean;
  dismissedVoiceTip: boolean;
  onDismissVoiceTip: () => void;
  onOpenVoiceCast?: () => void;
  onOpenTtsSettings: () => void;
  onClose: () => void;
}

export function ReaderAudioBar({
  detail,
  paragraphsCount,
  speech,
  palette,
  multiVoiceEnabled = false,
  isOffline = false,
  dismissedVoiceTip,
  onDismissVoiceTip,
  onOpenVoiceCast,
  onOpenTtsSettings,
  onClose,
}: ReaderAudioBarProps) {
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-[calc(3.75rem+env(safe-area-inset-bottom)+0.35rem)] z-40 px-3 pb-1 sm:bottom-0 sm:px-6 sm:pb-4">
      <div
        data-testid="reader-audio-bar"
        className={`pointer-events-auto mx-auto flex max-w-4xl flex-col gap-2 rounded-2xl border p-3 shadow-2xl backdrop-blur-md ${palette.border} ${palette.cardGlass}`}
      >
        {/* Progress bar */}
        <div className="h-1 w-full overflow-hidden rounded-full bg-stone-500/15">
          <div
            className="h-full rounded-full bg-emerald-600 transition-all duration-300"
            style={{
              width: `${
                paragraphsCount > 0 && speech.activeIndex >= 0
                  ? Math.min(100, Math.round(((speech.activeIndex + 1) / paragraphsCount) * 100))
                  : 0
              }%`,
            }}
          />
        </div>

        {speech.error && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-300/70 bg-rose-500/10 px-3 py-1.5 text-[11px] text-rose-700 dark:text-rose-300">
            <span className="min-w-0 flex-1">{speech.error}</span>
            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  speech.clearError();
                  onOpenTtsSettings();
                }}
                className="rounded-md bg-rose-600 px-2 py-0.5 font-medium text-white hover:bg-rose-700"
              >
                语音设置
              </button>
              {speech.engine === "ai" && speech.browserSpeechSupported && (
                <button
                  type="button"
                  onClick={() => {
                    speech.clearError();
                    speech.setEngine("browser");
                  }}
                  className="rounded-md border border-rose-300 px-2 py-0.5 font-medium hover:bg-rose-500/10"
                >
                  切回系统朗读
                </button>
              )}
            </div>
          </div>
        )}

        {!speech.error && speech.isRoboticBrowserVoice && !dismissedVoiceTip && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-400/40 bg-amber-500/10 px-3 py-1.5 text-[11px]">
            <span className="min-w-0 flex-1 leading-relaxed">
              当前为系统基础离线音色（机械感较重）。推荐启用 <strong>AI 真人语音</strong>
              （硅基流动 CosyVoice2 / 百炼 Qwen-TTS / OpenAI / 本地 Kokoro），或在系统设置下载增强版中文语音。
            </span>
            <div className="flex shrink-0 items-center gap-1.5">
              {speech.aiReady ? (
                <button
                  type="button"
                  onClick={() => speech.setEngine("ai")}
                  className="inline-flex items-center gap-1 rounded-md bg-emerald-600 px-2 py-0.5 font-medium text-white hover:bg-emerald-700"
                >
                  <Sparkles className="h-3 w-3" />
                  立即切到 AI 语音
                </button>
              ) : (
                <button
                  type="button"
                  onClick={onOpenTtsSettings}
                  className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-medium transition ${palette.accentBtn}`}
                >
                  <Sparkles className="h-3 w-3" aria-hidden="true" />
                  配置 AI 语音
                </button>
              )}
              <button
                type="button"
                onClick={onDismissVoiceTip}
                className={`rounded p-0.5 hover:bg-stone-500/10 ${palette.muted}`}
                title="暂时隐藏提示"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2">
          {/* Playback controls */}
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={speech.prevParagraph}
              aria-label="上一段"
              className={`inline-flex min-h-9 min-w-9 items-center justify-center rounded-lg border p-1.5 transition hover:bg-stone-500/10 sm:min-h-0 sm:min-w-0 ${palette.border}`}
              title="上一段"
            >
              <SkipBack className="h-4 w-4" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={speech.togglePlayPause}
              aria-label={speech.loadingAudio ? "语音合成中" : speech.status === "playing" ? "暂停朗读" : "开始朗读"}
              className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-700 text-white shadow-sm transition hover:bg-emerald-800 dark:bg-emerald-500 dark:text-stone-950 dark:hover:bg-emerald-400 sm:h-9 sm:w-9"
              title={speech.loadingAudio ? "语音合成中..." : speech.status === "playing" ? "暂停" : "播放"}
            >
              {speech.loadingAudio ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : speech.status === "playing" ? (
                <Pause className="h-4 w-4" aria-hidden="true" />
              ) : (
                <Play className="h-4 w-4 translate-x-0.5" aria-hidden="true" />
              )}
            </button>
            <button
              type="button"
              onClick={speech.nextParagraph}
              aria-label="下一段"
              className={`inline-flex min-h-9 min-w-9 items-center justify-center rounded-lg border p-1.5 transition hover:bg-stone-500/10 sm:min-h-0 sm:min-w-0 ${palette.border}`}
              title="下一段"
            >
              <SkipForward className="h-4 w-4" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={speech.stop}
              aria-label="停止朗读"
              className={`inline-flex min-h-9 min-w-9 items-center justify-center rounded-lg border p-1.5 transition hover:bg-stone-500/10 sm:min-h-0 sm:min-w-0 ${palette.border}`}
              title="停止"
            >
              <Square className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
            <div className="ml-1 min-w-0">
              <div className="max-w-[150px] truncate text-xs font-semibold sm:max-w-[200px]">
                第{detail.chapterNumber}章 {detail.title}
              </div>
              <div className={`flex items-center gap-1.5 tabular-nums text-[11px] ${palette.muted}`}>
                <span>
                  {speech.loadingAudio
                    ? "正在合成 AI 语音..."
                    : speech.activeIndex >= 0
                      ? `第 ${speech.activeIndex + 1} / ${paragraphsCount} 段`
                      : `准备朗读（共 ${paragraphsCount} 段）`}
                </span>
                {speech.engine === "ai" && multiVoiceEnabled && speech.activeSpeaker && (
                  <span className="inline-flex items-center gap-0.5 rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
                    <Mic className="h-2.5 w-2.5 shrink-0" aria-hidden="true" />
                    {speech.activeSpeaker}
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* Engine, Rate, Voice, Auto-next, Settings, Close */}
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            {/* Engine toggle */}
            <div className={`inline-flex rounded-lg border p-0.5 text-[11px] ${palette.border}`}>
              <button
                type="button"
                onClick={() => {
                  if (!speech.aiReady) {
                    onOpenTtsSettings();
                    return;
                  }
                  speech.setEngine("ai");
                }}
                className={`inline-flex items-center gap-1 rounded px-2 py-0.5 font-medium transition ${
                  speech.engine === "ai"
                    ? "bg-emerald-600 text-white"
                    : `${palette.muted} hover:bg-stone-500/10`
                }`}
                title={
                  speech.aiReady
                    ? "使用超拟人 AI 神经语音引擎（自动预加载）"
                    : "点击配置 AI 神经语音（CosyVoice2 / Qwen-TTS / OpenAI / 本地 Kokoro）"
                }
              >
                <Sparkles className="h-3 w-3" />
                AI 语音
              </button>
              {speech.browserSpeechSupported && (
                <button
                  type="button"
                  onClick={() => speech.setEngine("browser")}
                  className={`rounded px-2 py-0.5 font-medium transition ${
                    speech.engine === "browser"
                      ? "bg-stone-700 text-white"
                      : `${palette.muted} hover:bg-stone-500/10`
                  }`}
                  title="使用浏览器 / 操作系统内置语音"
                >
                  系统
                </button>
              )}
            </div>

            <select
              value={speech.rate}
              onChange={(e) => speech.setRate(Number(e.target.value))}
              className={`rounded-lg border px-2 py-1 text-xs ${palette.border} ${palette.bg}`}
              title="朗读倍速"
            >
              {SPEECH_RATES.map((r) => (
                <option key={r} value={r}>
                  {Number.isInteger(r) ? r.toFixed(1) : String(r)}x
                </option>
              ))}
            </select>

            {speech.engine === "ai" ? (
              speech.aiVoiceOptions.length > 0 && (
                <select
                  value={speech.aiVoice}
                  onChange={(e) => speech.setAiVoice(e.target.value)}
                  className={`max-w-[155px] truncate rounded-lg border px-2 py-1 text-xs sm:max-w-[200px] ${palette.border} ${palette.bg}`}
                  title="选择 AI 播讲音色"
                >
                  {speech.aiVoiceOptions.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.label}
                    </option>
                  ))}
                </select>
              )
            ) : (
              speech.voices.length > 0 && (
                <select
                  value={speech.voiceURI}
                  onChange={(e) => speech.setVoiceURI(e.target.value)}
                  className={`max-w-[155px] truncate rounded-lg border px-2 py-1 text-xs sm:max-w-[200px] ${palette.border} ${palette.bg}`}
                  title="选择系统朗读声线"
                >
                  {speech.voices.slice(0, 24).map((v) => (
                    <option key={v.voiceURI} value={v.voiceURI}>
                      {formatBrowserVoiceLabel(v)}
                    </option>
                  ))}
                </select>
              )
            )}

            <label className={`inline-flex cursor-pointer items-center gap-1 rounded-lg border px-2 py-1 ${palette.border}`}>
              <input
                type="checkbox"
                checked={speech.autoNextChapter}
                onChange={(e) => speech.setAutoNextChapter(e.target.checked)}
                className="h-3.5 w-3.5 accent-emerald-600"
              />
              <span className="whitespace-nowrap text-[11px]">连播下章</span>
            </label>

            {!isOffline && onOpenVoiceCast && (
              <button
                type="button"
                onClick={onOpenVoiceCast}
                className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium transition hover:bg-stone-500/10 ${
                  multiVoiceEnabled
                    ? "border-emerald-500/70 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300"
                    : `${palette.border} ${palette.muted}`
                }`}
                title="配置多人有声剧（旁白与各角色专属 AI 音色）"
              >
                <Users className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">
                  {multiVoiceEnabled ? "多人配音·开" : "多角色配音"}
                </span>
              </button>
            )}

            <button
              type="button"
              onClick={onOpenTtsSettings}
              className={`rounded-lg border p-1.5 transition hover:bg-stone-500/10 ${palette.border} ${palette.muted}`}
              title="配置 AI 语音接口与试听音色"
            >
              <Settings2 className="h-3.5 w-3.5" />
            </button>

            <button
              type="button"
              onClick={onClose}
              className={`rounded-lg p-1.5 hover:bg-stone-500/10 ${palette.muted}`}
              title="关闭听书条"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
