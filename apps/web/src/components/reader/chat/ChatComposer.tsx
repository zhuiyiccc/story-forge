import type { RefObject } from "react";
import { AtSign, Send, Square, Terminal, X } from "lucide-react";
import type { ChatContextRef } from "../../../types";
import { isImeComposing } from "../../../utils/keyboard";
import type { SlashCommandDef } from "../../../utils/slashCommands";
import type { ReaderPalette } from "../readerTheme";
import {
  contextRefKey,
  formatContextRefLabel,
  type MentionCandidate,
} from "./chatHelpers";

export interface ChatComposerProps {
  palette: ReaderPalette;
  textareaRef: RefObject<HTMLTextAreaElement | null>;
  inputText: string;
  contextRefs: ChatContextRef[];
  slashOpen: boolean;
  slashCandidates: SlashCommandDef[];
  slashIdx: number;
  mentionOpen: boolean;
  mentionCandidates: MentionCandidate[];
  mentionIdx: number;
  streaming: boolean;
  canSend: boolean;
  onInputChange: (val: string) => void;
  onCloseSlash: () => void;
  onCloseMention: () => void;
  onSetSlashIdx: (updater: (prev: number) => number) => void;
  onSetMentionIdx: (updater: (prev: number) => number) => void;
  onPickSlashCommand: (cmd: SlashCommandDef) => void;
  onAddContextRef: (ref: ChatContextRef) => void;
  onRemoveContextRef: (key: string) => void;
  onToggleMentionPopover: () => void;
  onToggleSlashPopover: () => void;
  onSend: () => void;
  onStop: () => void;
}

export function ChatComposer({
  palette,
  textareaRef,
  inputText,
  contextRefs,
  slashOpen,
  slashCandidates,
  slashIdx,
  mentionOpen,
  mentionCandidates,
  mentionIdx,
  streaming,
  canSend,
  onInputChange,
  onCloseSlash,
  onCloseMention,
  onSetSlashIdx,
  onSetMentionIdx,
  onPickSlashCommand,
  onAddContextRef,
  onRemoveContextRef,
  onToggleMentionPopover,
  onToggleSlashPopover,
  onSend,
  onStop,
}: ChatComposerProps) {
  return (
    <div className={`relative border-t p-2.5 ${palette.border} ${palette.card}`}>
      {/* / Slash Command Picker Popover */}
      {slashOpen && (
        <div
          data-testid="ide-slash-popover"
          className={`absolute inset-x-2.5 bottom-full z-30 mb-1.5 max-h-64 overflow-y-auto rounded-xl border p-1.5 shadow-xl ${palette.border} ${palette.card}`}
        >
          <div className={`flex items-center justify-between px-2 py-1 text-[10px] ${palette.muted}`}>
            <span>斜杠快捷命令（↑↓ 选择，Enter 填入）</span>
            <button
              type="button"
              onClick={onCloseSlash}
              title="关闭斜杠命令菜单"
              aria-label="关闭斜杠命令菜单"
              className="hover:opacity-100"
            >
              <X className="h-3 w-3" />
            </button>
          </div>
          {slashCandidates.length === 0 ? (
            <p className={`px-2 py-2 text-xs ${palette.muted}`}>没有匹配的斜杠命令</p>
          ) : (
            slashCandidates.map((cmd, idx) => (
              <button
                key={cmd.name}
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault();
                  onPickSlashCommand(cmd);
                }}
                className={`flex w-full items-start justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-xs transition ${
                  idx === slashIdx
                    ? "bg-amber-500/15 font-semibold text-amber-900 dark:text-amber-200"
                    : "hover:bg-stone-500/10"
                }`}
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="font-mono text-[11px] font-bold text-amber-700 dark:text-amber-300">
                      {cmd.usage}
                    </span>
                    <span className="truncate font-medium">{cmd.label}</span>
                  </div>
                  <p className={`truncate text-[10px] font-normal ${palette.muted}`}>
                    {cmd.description}
                  </p>
                </div>
                <span className="shrink-0 rounded bg-stone-500/10 px-1.5 py-0.5 text-[10px]">
                  {cmd.badge}
                </span>
              </button>
            ))
          )}
        </div>
      )}

      {/* @ Mention Picker Popover */}
      {mentionOpen && (
        <div
          data-testid="ide-mention-popover"
          className={`absolute inset-x-2.5 bottom-full z-30 mb-1.5 max-h-60 overflow-y-auto rounded-xl border p-1.5 shadow-xl ${palette.border} ${palette.card}`}
        >
          <div className={`flex items-center justify-between px-2 py-1 text-[10px] ${palette.muted}`}>
            <span>选择要挂载的 @上下文（↑↓ 选择，Enter 确认）</span>
            <button
              type="button"
              onClick={onCloseMention}
              title="关闭上下文引用菜单"
              aria-label="关闭上下文引用菜单"
              className="hover:opacity-100"
            >
              <X className="h-3 w-3" />
            </button>
          </div>
          {mentionCandidates.length === 0 ? (
            <p className={`px-2 py-2 text-xs ${palette.muted}`}>没有匹配的章节或实体</p>
          ) : (
            mentionCandidates.map((cand, idx) => (
              <button
                key={cand.key}
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault();
                  onAddContextRef(cand.ref);
                }}
                className={`flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-xs transition ${
                  idx === mentionIdx
                    ? "bg-amber-500/15 font-semibold text-amber-800 dark:text-amber-200"
                    : "hover:bg-stone-500/10"
                }`}
              >
                <span className="truncate">{cand.label}</span>
                <span className={`shrink-0 text-[10px] ${palette.muted}`}>
                  {cand.group}
                  {cand.sublabel ? ` · ${cand.sublabel}` : ""}
                </span>
              </button>
            ))
          )}
        </div>
      )}

      {/* Attached @ Context Chips */}
      {contextRefs.length > 0 && (
        <div className="mb-2 flex flex-wrap gap-1">
          {contextRefs.map((ref) => {
            const key = contextRefKey(ref);
            return (
              <span
                key={key}
                className="inline-flex items-center gap-1 rounded-md bg-amber-500/15 px-2 py-0.5 text-[11px] font-medium text-amber-800 dark:text-amber-200"
              >
                <span className="max-w-[160px] truncate">{formatContextRefLabel(ref)}</span>
                <button
                  type="button"
                  onClick={() => onRemoveContextRef(key)}
                  aria-label="移除上下文引用"
                  className="rounded hover:bg-amber-500/20"
                >
                  <X className="h-3 w-3" />
                </button>
              </span>
            );
          })}
        </div>
      )}

      <textarea
        ref={textareaRef}
        rows={3}
        value={inputText}
        onChange={(e) => onInputChange(e.target.value)}
        onKeyDown={(e) => {
          if (isImeComposing(e)) return;
          if (slashOpen && slashCandidates.length > 0) {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              onSetSlashIdx((i) => (i + 1) % slashCandidates.length);
              return;
            }
            if (e.key === "ArrowUp") {
              e.preventDefault();
              onSetSlashIdx((i) => (i - 1 + slashCandidates.length) % slashCandidates.length);
              return;
            }
            if (e.key === "Enter" || e.key === "Tab") {
              e.preventDefault();
              const picked = slashCandidates[slashIdx];
              if (picked) onPickSlashCommand(picked);
              return;
            }
            if (e.key === "Escape") {
              e.preventDefault();
              onCloseSlash();
              return;
            }
          }
          if (mentionOpen && mentionCandidates.length > 0) {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              onSetMentionIdx((i) => (i + 1) % mentionCandidates.length);
              return;
            }
            if (e.key === "ArrowUp") {
              e.preventDefault();
              onSetMentionIdx((i) => (i - 1 + mentionCandidates.length) % mentionCandidates.length);
              return;
            }
            if (e.key === "Enter" || e.key === "Tab") {
              e.preventDefault();
              const picked = mentionCandidates[mentionIdx];
              if (picked) onAddContextRef(picked.ref);
              return;
            }
            if (e.key === "Escape") {
              e.preventDefault();
              onCloseMention();
              return;
            }
          }
          if (e.key === "Enter" && !e.shiftKey) {
            e.preventDefault();
            onSend();
          }
        }}
        placeholder="直接与 AI 讨论或改稿… 输入 @ 引用上下文，或输入 / 召唤快捷命令（Enter 发送）"
        className={`w-full resize-none rounded-xl border px-3 py-2 text-xs leading-5 focus:border-amber-500 focus:outline-none ${palette.border} ${palette.bg} ${palette.text}`}
      />

      <div className="mt-1.5 flex items-center justify-between gap-2">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={onToggleMentionPopover}
            className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium hover:bg-stone-500/10 ${palette.border}`}
          >
            <AtSign className="h-3 w-3 text-amber-600" />
            上下文
          </button>
          <button
            type="button"
            onClick={onToggleSlashPopover}
            className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium hover:bg-stone-500/10 ${palette.border}`}
            title="打开斜杠快捷命令（/check, /eval, /continue, /outline, /resync, /revise）"
          >
            <Terminal className="h-3 w-3 text-amber-600" />
            / 命令
          </button>
        </div>

        {streaming ? (
          <button
            type="button"
            onClick={onStop}
            className="inline-flex items-center gap-1 rounded-lg bg-rose-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-800 dark:bg-rose-600 dark:hover:bg-rose-500"
          >
            <Square className="h-3 w-3 fill-current" aria-hidden="true" />
            停止
          </button>
        ) : (
          <button
            type="button"
            disabled={!canSend}
            onClick={onSend}
            className={`inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-semibold transition disabled:opacity-45 ${palette.primaryBtn}`}
          >
            <Send className="h-3 w-3" aria-hidden="true" />
            发送
          </button>
        )}
      </div>
    </div>
  );
}
