import { useEffect } from "react";
import { Keyboard, X } from "lucide-react";
import type { ReaderPalette } from "./readerTheme";

interface ShortcutsHelpModalProps {
  open: boolean;
  palette: ReaderPalette;
  onClose: () => void;
}

const SHORTCUT_GROUPS: Array<{
  title: string;
  items: Array<{ keys: string[]; label: string }>;
}> = [
  {
    title: "阅读与导航",
    items: [
      { keys: ["⌘ / Ctrl", "K"], label: "全书跨章检索" },
      { keys: ["⌘ / Ctrl", "\\"], label: "展开 / 收起左侧目录栏" },
      { keys: ["Alt", "← / →"], label: "切换上一章 / 下一章" },
      { keys: ["?"], label: "打开 / 关闭快捷键速查" },
    ],
  },
  {
    title: "IDE 布局与 AI 副驾驶",
    items: [
      { keys: ["⌘ / Ctrl", "J"], label: "展开 / 收起右侧 AI 对话面板" },
      { keys: ["⌘ / Ctrl", "⇧", "F"], label: "切换专注写作模式（隐藏左右边栏）" },
    ],
  },
  {
    title: "手改编辑器（CodeMirror 6）",
    items: [
      { keys: ["⌘ / Ctrl", "S"], label: "保存正文并实时运行双向 Linter" },
      { keys: ["⌘ / Ctrl", "F / H"], label: "章内查找与批量替换" },
      { keys: ["⌘ / Ctrl", "K"], label: "编辑器内唤起 AI 行内改写" },
      { keys: ["Tab"], label: "一键接受灰色光标续写联想" },
    ],
  },
];

export function ShortcutsHelpModal({ open, palette, onClose }: ShortcutsHelpModalProps) {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="快捷键速查"
      data-testid="shortcuts-help-modal"
      className="fixed inset-0 z-50 flex items-center justify-center bg-stone-950/55 p-4 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        className={`sf-pop-in w-full max-w-lg overflow-hidden rounded-2xl border shadow-2xl ${palette.border} ${palette.card} ${palette.text}`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className={`flex items-center justify-between border-b px-5 py-3.5 ${palette.border}`}>
          <div className="flex items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-amber-500/15 text-amber-600">
              <Keyboard className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-bold">键盘快捷键速查</h2>
              <p className={`text-[11px] ${palette.muted}`}>
                高频读写操作无需鼠标，专注灵感不中断
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭快捷键速查"
            className={`rounded-lg p-1.5 transition ${palette.muted} ${palette.hover}`}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="max-h-[70vh] space-y-5 overflow-y-auto p-5">
          {SHORTCUT_GROUPS.map((group) => (
            <div key={group.title}>
              <h3 className={`mb-2 text-[11px] font-semibold uppercase tracking-wider ${palette.muted}`}>
                {group.title}
              </h3>
              <div className={`divide-y rounded-xl border ${palette.border} ${palette.bg}`}>
                {group.items.map((item) => (
                  <div
                    key={item.label}
                    className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-xs"
                  >
                    <span>{item.label}</span>
                    <div className="flex shrink-0 items-center gap-1">
                      {item.keys.map((k) => (
                        <kbd
                          key={k}
                          className={`rounded-md border px-1.5 py-0.5 font-mono text-[11px] font-semibold shadow-2xs ${palette.border} ${palette.card}`}
                        >
                          {k}
                        </kbd>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
