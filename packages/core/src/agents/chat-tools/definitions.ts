import type { LLMToolDefinition } from "../../llm/gateway.js";
import type { ChatMode } from "../../schemas/index.js";

const READ_ONLY_TOOLS: LLMToolDefinition[] = [
  {
    type: "function",
    function: {
      name: "search_novel_history",
      description:
        "在全书已写章节正文中进行全文关键词检索（SQLite FTS5 + 二字中文词组混合召回），用于核实前文剧情、物品去向、角色对话或伏笔出处。",
      parameters: {
        type: "object",
        properties: {
          keywords: {
            type: "array",
            items: { type: "string" },
            description: "1-5 个中文或英文检索关键词（如人名、道具名、地名或事件词）",
          },
          limit: {
            type: "integer",
            description: "最多返回条数，默认 6，最大 15",
          },
        },
        required: ["keywords"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "read_chapter",
      description:
        "读取指定章节的正文（按段落编号展示，方便精准定位与局部修改）及其客观摘要。",
      parameters: {
        type: "object",
        properties: {
          chapterNumber: {
            type: "integer",
            description: "章节号（从 1 开始）",
          },
          paragraphStart: {
            type: "integer",
            description: "可选，起始段落索引（0-based，包含）",
          },
          paragraphEnd: {
            type: "integer",
            description: "可选，结束段落索引（0-based，包含）；不传则返回全章（最多 80 段）",
          },
        },
        required: ["chapterNumber"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "read_writer_briefing",
      description:
        "读取当前全书态势总览（时间线、势力格局、关键资源状态、全书物品归属、活跃人物、未回收伏笔与近期前情脉络）。",
      parameters: {
        type: "object",
        properties: {},
      },
    },
  },
  {
    type: "function",
    function: {
      name: "read_character_detail",
      description: "按角色名或 ID 查询角色的完整档案（核心事实、随身/归档物品、人际关系、认知边界、状态与位置）。",
      parameters: {
        type: "object",
        properties: {
          query: {
            type: "string",
            description: "角色姓名、别名或 ID（留空则列出全部角色摘要）",
          },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "read_outline_and_beats",
      description: "查询本书总纲、指定卷的卷纲，或指定章的 L3 细纲（Beats）。",
      parameters: {
        type: "object",
        properties: {
          scope: {
            type: "string",
            enum: ["book", "volume", "chapter"],
            description: "查询粒度：book(总纲) / volume(卷纲) / chapter(单章细纲)",
          },
          volumeNumber: {
            type: "integer",
            description: "scope=volume 时必填，卷号（从 1 开始）",
          },
          chapterNumber: {
            type: "integer",
            description: "scope=chapter 时必填，章号（从 1 开始）",
          },
        },
        required: ["scope"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "run_chapter_diagnostics",
      description:
        "对指定章节运行 0-Token 双向文风 Linter 与全书设定一致性体检（检测 AI 腔、复读、已故角色出场、物品错位、数值守恒冲突等），返回带段落号的问题清单。",
      parameters: {
        type: "object",
        properties: {
          chapterNumber: {
            type: "integer",
            description: "要体检的章节号",
          },
        },
        required: ["chapterNumber"],
      },
    },
  },
];

const PROPOSE_CHAPTER_EDIT_TOOL: LLMToolDefinition = {
  type: "function",
  function: {
    name: "propose_chapter_edit",
    description:
      "为指定章节提出结构化正文修改提案（绝不直接覆盖手稿，会在界面生成红绿 Diff 供作家审阅并一键 Apply）。修改前请先用 read_chapter 确认准确段落索引。",
    parameters: {
      type: "object",
      properties: {
        chapterNumber: { type: "integer", description: "目标章节号" },
        summary: { type: "string", description: "一句话说明本次修改意图" },
        newTitle: { type: "string", description: "可选，如需修改章节标题时填写" },
        hunks: {
          type: "array",
          description: "一个或多个按段落定位的修改块（0-based 段落索引）",
          items: {
            type: "object",
            properties: {
              mode: {
                type: "string",
                enum: ["replace", "insert_after", "delete"],
                description:
                  "replace=替换 [paragraphStart..paragraphEnd] 段落；insert_after=在 paragraphEnd 后插入新段落；delete=删除该区间段落",
              },
              paragraphStart: { type: "integer", description: "0-based 起始段落索引" },
              paragraphEnd: { type: "integer", description: "0-based 结束段落索引（包含）" },
              afterText: {
                type: "string",
                description: "替换或插入的新正文（多段用换行分隔；mode=delete 时传空字符串）",
              },
              reason: { type: "string", description: "可选，说明该块修改理由" },
            },
            required: ["mode", "paragraphStart", "paragraphEnd", "afterText"],
          },
        },
      },
      required: ["chapterNumber", "summary", "hunks"],
    },
  },
};

const PROPOSE_BIBLE_EDIT_TOOL: LLMToolDefinition = {
  type: "function",
  function: {
    name: "propose_bible_edit",
    description:
      "提议修改世界观文档（world_bible）或文风规范手册（style_guide），生成 Diff 供作家审批。",
    parameters: {
      type: "object",
      properties: {
        fileKey: {
          type: "string",
          enum: ["world_bible", "style_guide"],
          description: "目标设定文档",
        },
        summary: { type: "string", description: "修改说明" },
        afterText: { type: "string", description: "修改后的完整 Markdown 内容" },
      },
      required: ["fileKey", "summary", "afterText"],
    },
  },
};

const PROPOSE_BEATS_UPDATE_TOOL: LLMToolDefinition = {
  type: "function",
  function: {
    name: "propose_beats_update",
    description: "提议更新指定章节的 L3 细纲（需提供完整合法的细纲字段或局部覆盖字段），生成审批提案。",
    parameters: {
      type: "object",
      properties: {
        chapterNumber: { type: "integer", description: "目标章节号" },
        summary: { type: "string", description: "细纲改动说明" },
        patch: {
          type: "object",
          description:
            "要更新的细纲字段（如 title, chapterGoal, openingBridge, coreConflict, protagonistGoal, midChapterTurn, payoffPoint, chapterHook, beats 等）",
        },
      },
      required: ["chapterNumber", "summary", "patch"],
    },
  },
};

const PROPOSE_MEMORY_UPDATE_TOOL: LLMToolDefinition = {
  type: "function",
  function: {
    name: "propose_memory_update",
    description:
      "提议新增或更新设定档案（角色档案、伏笔、硬事实或导演指令），生成审批提案供作家确认落盘。",
    parameters: {
      type: "object",
      properties: {
        entityType: {
          type: "string",
          enum: ["character", "foreshadowing", "canonical_fact", "director_note"],
        },
        operation: {
          type: "string",
          enum: ["upsert", "delete"],
        },
        summary: { type: "string", description: "变更说明" },
        data: {
          type: "object",
          description: "待新增/更新的完整或局部对象（delete 时至少包含 id 或 name）",
        },
      },
      required: ["entityType", "operation", "summary", "data"],
    },
  },
};

const PROPOSE_MULTI_CHAPTER_EDIT_TOOL: LLMToolDefinition = {
  type: "function",
  function: {
    name: "propose_multi_chapter_edit",
    description:
      "针对跨多章的联动修改（如统一修改人名/称呼/地名、同步调整前后章伏笔与设定细节），一次性生成多章结构化 Diff 提案队列，供作家逐章勾选审阅、批量应用并支持整批一键撤销。调用前请先用 search_novel_history 与 read_chapter 核实各章准确段落索引。",
    parameters: {
      type: "object",
      properties: {
        summary: { type: "string", description: "一句话说明本次跨章联动修改意图" },
        edits: {
          type: "array",
          description: "涉及修改的章节列表（1-12 章）",
          items: {
            type: "object",
            properties: {
              chapterNumber: { type: "integer", description: "目标章节号" },
              newTitle: { type: "string", description: "可选，如需修改该章标题时填写" },
              hunks: {
                type: "array",
                description: "该章按段落定位的修改块（0-based 段落索引）",
                items: {
                  type: "object",
                  properties: {
                    mode: {
                      type: "string",
                      enum: ["replace", "insert_after", "delete"],
                    },
                    paragraphStart: { type: "integer" },
                    paragraphEnd: { type: "integer" },
                    afterText: { type: "string" },
                    reason: { type: "string" },
                  },
                  required: ["mode", "paragraphStart", "paragraphEnd", "afterText"],
                },
              },
            },
            required: ["chapterNumber", "hunks"],
          },
        },
      },
      required: ["summary", "edits"],
    },
  },
};

export function getChatToolDefinitions(mode: ChatMode): LLMToolDefinition[] {
  if (mode === "ask") {
    return [...READ_ONLY_TOOLS];
  }
  if (mode === "edit") {
    return [...READ_ONLY_TOOLS, PROPOSE_CHAPTER_EDIT_TOOL, PROPOSE_BIBLE_EDIT_TOOL];
  }
  return [
    ...READ_ONLY_TOOLS,
    PROPOSE_CHAPTER_EDIT_TOOL,
    PROPOSE_MULTI_CHAPTER_EDIT_TOOL,
    PROPOSE_BIBLE_EDIT_TOOL,
    PROPOSE_BEATS_UPDATE_TOOL,
    PROPOSE_MEMORY_UPDATE_TOOL,
  ];
}
