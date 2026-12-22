import { BookOpen, FileCode2, FileText, ListTree, X } from "lucide-react";
import type { IdeWorkspaceTab } from "../../types";
import type { ReaderPalette } from "./readerTheme";

interface IdeWorkspaceTabsProps {
  tabs: IdeWorkspaceTab[];
  activeTabId: string;
  dirtyTabIds?: Set<string>;
  palette: ReaderPalette;
  onSelectTab: (tab: IdeWorkspaceTab) => void;
  onCloseTab: (tabId: string) => void;
}

export function IdeWorkspaceTabs({
  tabs,
  activeTabId,
  dirtyTabIds,
  palette,
  onSelectTab,
  onCloseTab,
}: IdeWorkspaceTabsProps) {
  if (tabs.length === 0) return null;

  return (
    <div
      data-testid="ide-workspace-tabs"
      className={`flex items-center gap-0.5 overflow-x-auto border-b px-2 pt-1.5 ${palette.border} ${palette.card}`}
    >
      {tabs.map((tab) => {
        const active = tab.id === activeTabId;
        const dirty = dirtyTabIds?.has(tab.id) ?? false;
        const Icon =
          tab.kind === "chapter"
            ? FileText
            : tab.kind === "world_bible"
              ? BookOpen
              : tab.kind === "style_guide"
                ? FileCode2
                : ListTree;

        return (
          <div
            key={tab.id}
            className={`group flex shrink-0 items-center gap-1.5 rounded-t-lg border border-b-0 px-2.5 py-1.5 text-xs transition ${
              active
                ? `${palette.bg} ${palette.border} font-semibold ${palette.text} -mb-px border-t-amber-500`
                : `border-transparent ${palette.muted} hover:bg-stone-500/10`
            }`}
          >
            <button
              type="button"
              onClick={() => onSelectTab(tab)}
              className="flex max-w-[170px] items-center gap-1.5 truncate"
              title={tab.title}
            >
              <Icon
                className={`h-3.5 w-3.5 shrink-0 ${
                  active ? "text-amber-600" : "opacity-70"
                }`}
              />
              <span className="truncate">{tab.title}</span>
              {dirty && (
                <span
                  className="inline-block h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500"
                  title="有未保存更改"
                />
              )}
            </button>
            {tabs.length > 1 && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onCloseTab(tab.id);
                }}
                aria-label={`关闭标签 ${tab.title}`}
                className="rounded p-0.5 opacity-55 transition hover:bg-stone-500/15 hover:opacity-100"
              >
                <X className="h-3 w-3" />
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
}
