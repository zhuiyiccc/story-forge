export type SlashCommandName = "check" | "eval" | "continue" | "outline" | "resync" | "revise";

export interface SlashCommandDef {
  name: SlashCommandName;
  usage: string;
  label: string;
  description: string;
  badge: string;
  needsArg?: boolean;
}

export const IDE_SLASH_COMMANDS: SlashCommandDef[] = [
  {
    name: "check",
    usage: "/check",
    label: "0-Token 诊断当前章",
    description: "立即运行双向文风 Linter 与设定一致性冲突体检（0 费用秒出）",
    badge: "0-Token",
  },
  {
    name: "eval",
    usage: "/eval",
    label: "全书质量回归评估",
    description: "生成全书 Linter / Critic / 人味均分与一致性健康度简报（0 费用）",
    badge: "0-Token",
  },
  {
    name: "continue",
    usage: "/continue [剧情意图]",
    label: "带上下文续写一段",
    description: "结合当前态势与上下文置顶续写下一段，支持一键追加到本章末尾",
    badge: "Co-Write",
  },
  {
    name: "outline",
    usage: "/outline [单章指令]",
    label: "规划下一章 L3 细纲",
    description: "启动二段式细纲生成（Outline-Gate），生成后可审阅修改再起草",
    badge: "Pipeline",
  },
  {
    name: "resync",
    usage: "/resync",
    label: "幂等重建本章记忆档案",
    description: "手改或 AI 改稿后，基于上一章快照幂等重建人物/物品/伏笔档案",
    badge: "Pipeline",
  },
  {
    name: "revise",
    usage: "/revise <修改意见>",
    label: "导演批注定点精修",
    description: "触发 LineEditor 对当前章执行带批注的手术式精修任务",
    badge: "Pipeline",
    needsArg: true,
  },
];

export interface ParsedSlashCommand {
  command: SlashCommandDef;
  arg: string;
}

/**
 * Parses a leading slash command such as `/check` or `/continue 推进冷库对质`.
 * Returns null if the text is normal chat input or an unknown command.
 */
export function parseSlashCommand(raw: string): ParsedSlashCommand | null {
  const trimmed = raw.trim();
  if (!trimmed.startsWith("/")) return null;
  const match = trimmed.match(/^\/([a-zA-Z0-9_-]+)(?:\s+([\s\S]*))?$/);
  if (!match?.[1]) return null;
  const cmdName = match[1].toLowerCase();
  const def = IDE_SLASH_COMMANDS.find((c) => c.name === cmdName);
  if (!def) return null;
  return {
    command: def,
    arg: (match[2] ?? "").trim(),
  };
}

/**
 * Filters slash command suggestions while the user is typing `/...` at the start of the composer.
 */
export function filterSlashCommands(query: string): SlashCommandDef[] {
  const q = query.trim().toLowerCase();
  if (!q) return IDE_SLASH_COMMANDS;
  return IDE_SLASH_COMMANDS.filter(
    (c) =>
      c.name.includes(q) ||
      c.label.toLowerCase().includes(q) ||
      c.description.toLowerCase().includes(q),
  );
}
