# 01. 调研结论与系统总体架构

> 定位：面向**中文中长篇小说**（约 10万–50万字 / 30–150 章）的**本地优先、核壳分离跨端创作系统**，基于 **TypeScript + DeepSeek API** 构建，按 `CLI → 本地 Server + Web/PWA → Electron 桌面端` 渐进演进，追求低成本、可断点续跑、防吃书、低重复、有人味。

---

## 1. 目标与非目标

### 核心目标
1. **本地文件优先 + 核壳分离跨端**：
   - 每部小说是一个独立目录，设定、大纲、动态记忆、正文、审校日志均为可读的 Markdown / JSON / YAML（SQLite FTS5 仅作可重建的派生索引），天然适配 Git / iCloud / OneDrive 同步。
   - 全部核心逻辑沉淀在纯 TypeScript 包 `packages/core` 中，对外通过**结构化事件流（`EngineEvent`）**和**存储接口（`NovelRepository`）**解耦，不直接依赖 `console.log` 或特定 UI，支持平滑叠加 **CLI → 本地 Server + 响应式 Web/PWA（PC/手机/平板全端追更与遥控） → Electron 桌面客户端（Win/Mac/Linux）**。
2. **中长篇高自治跑通**：给定创意种子与配置后，能够无人值守连续完成「建库 → 分卷规划 → 逐章细纲 → 撰写 → 双向质检 → 审校重写 → 定点精修 → 记忆沉淀 → 周期防漂移校准」闭环，遇到网络/限流中断支持 `resume` 精准续跑。
3. **双向解决“重复啰嗦”与“机械干瘪”**：将反重复、去注水、保人味提升为一级双向文风子系统（详见 [02-anti-repetition-and-style.md](./02-anti-repetition-and-style.md)），既砍掉车轱辘话与 AI 套话，又防止过度省字数变成电报体和“AI 汇报式对话”。
4. **低成本且可扩展**：深度适配 DeepSeek 自动前缀缓存与模型分层，同时在 Provider 层解耦，随时可切换或混用其他 OpenAI 兼容模型。

### 初期非目标（Phase 1 不做）
- Phase 1 先不写 Web/Electron UI 与多用户鉴权（但已在 Monorepo 与事件/存储抽象上为 Phase 2/3 预留标准边界）。
- 不引入重型图数据库（Neo4j）或重型向量库服务；中长篇记忆先靠**结构化状态账本 + 分层摘要 + 内置 SQLite FTS5（含纯 TS 降级检索）** 解决。
- 不做 10+ 个自由群聊式 Multi-Agent；保留确定性编排，把关键场景角色沙盒推演留作后期可选插件。

---

## 2. 技术栈选型结论

### 为什么选择「原生 TS 状态机 + `openai` SDK 薄封装 + `zod`」？

对比 TypeScript 生态常见方案：
- **LangGraph.js**：状态图概念成熟，但 JS 版生态与样板代码偏重；为了精准控制 DeepSeek Prefix Cache 布局、本地原子落盘和自定义查重门禁，反而需要绕开其默认抽象。
- **Mastra**：All-in-One 体验好，但偏服务端应用框架，自带内存与存储层抽象，会遮挡“本地透明文件仓库”的设计初衷。
- **原生 TS 确定性状态机（选定方案）**：小说流水线是清晰的确定性有向图（带局部审校/瘦身循环），核心调度器只需数百行严格类型的 TS 代码，**对上下文拼装顺序、重试策略、JSON 自修复、原子事务、Token 成本统计拥有 100% 掌控力**。

### 具体依赖选型
- **运行时**：Node.js 22+（支持原生 `node:sqlite` 做 FTS5 索引，零 C++ 原生模块编译痛点）
- **语言与构建**：TypeScript（`strict: true`），开发期用 `tsx`，构建用 `tsup` / `tsc`
- **LLM 客户端**：`openai` 官方 TS SDK（通过薄封装 `LLMGateway` 接入 DeepSeek `https://api.deepseek.com` 及任意 OpenAI-compatible 服务）
- **Schema 校验**：`zod`（校验所有大纲、细纲、审校报告、状态 Diff 与配置）
- **配置与序列化**：`yaml`（可读性高的配置与设定）+ JSON / JSONL（强结构化账本与运行日志）
- **CLI 框架**：`commander` + 轻量终端日志器

---

## 3. DeepSeek 工程适配要点

1. **前缀缓存（Context Caching）友好型上下文布局**
   DeepSeek 默认开启自动磁盘前缀缓存，命中缓存的输入 Token 价格极低。系统拼装 `messages` 时必须遵循严格顺序：
   - **静态前缀（极高缓存命中）**：系统规范 + 文风禁区 + 世界观 Bible + 核心总纲
   - **半静态中段（卷内稳定）**：本卷大纲 + 卷级摘要
   - **动态尾段（每章变化）**：出场角色当前状态 + 相关伏笔 + 近 5 章摘要 + 上一章末尾原文 + 本章细纲 + 近期高频禁用词
   > 严禁在 System Prompt 开头插入时间戳、随机 ID 或“当前正在写第 X 章”等易变字段，以免击穿前缀缓存。

2. **模型分层路由（Role-Based Model Routing）**
   所有角色通过 `novel.config.yaml` 独立绑定模型，默认按职责分两档：
   - **规划 / 复盘 / 深度审校**（`architect` / `auditor` / `critic`）：优先使用高推理能力档位（或开启思考模式），负责全局逻辑、伏笔布局与挑刺。
   - **细纲 / 正文 / 定点精修 / 状态抽取**（`outliner` / `writer` / `lineEditor` / `archivist`）：优先使用高性价比快速/常规档位，兼顾中文叙事流畅度与大吞吐成本。
   - **重要兼容注意**：DeepSeek 思考模式下 `temperature` / `frequency_penalty` / `presence_penalty` 参数不生效；且本架构采用**每节点独立无状态调用**，不把上一轮的 `reasoning_content` 盲目回传历史对话，彻底规避跨轮 `400` 报错风险。思考过程可单独落盘到 `logs/` 供排错。

3. **JSON Output + Zod 自修复管道**
   所有结构化节点（细纲、审校、状态抽取）统一开启 `response_format: { type: "json_object" }` 并在 Prompt 中附简明字段示例。返回后立即走 `zod.safeParse()`：
   - 若校验失败，自动将「原始输出 + Zod 错误明细」送回模型执行最多 1~2 次轻量 `repair` 调用，保证自动化流水线不因偶发格式抖动而中断。

4. **成本统计与熔断**
   每次调用记录 `prompt_tokens`、`prompt_cache_hit_tokens`、`prompt_cache_miss_tokens`、`completion_tokens` 与估算费用，支持 `--max-chapters`、`--max-budget` 熔断及闲时（Off-Peak 半价时段）批跑友好日志。

---

## 4. 系统核心架构与全自动状态机

### 4.1 角色分工（7 个聚焦 LLM 节点 + 1 个纯代码检测器，无闲聊开销）

| 角色 | 触发时机 | 核心输入 | 唯一职责与产出 |
| :--- | :--- | :--- | :--- |
| **Architect** | 项目初始化 & 每卷开篇 | 创意种子 / 前卷总结 | 生成全书总纲（L1）、世界观 Bible、初始人物卡、分卷大纲（L2） |
| **Outliner** | 滚动规划（每次 3~5 章，写前微调） | L2 卷纲 + 动态状态 + 伏笔账本 + 近 3 章模式 | 生成高信息密度的单章细纲（L3 Beats），明确冲突增量与禁复述清单 |
| **Writer** | 每章初稿 | 静态前缀 + 最小必要上下文 + L3 细纲 + 动态禁用词 | 专注把场景、冲突与对话写活，产出完整初稿 |
| **Style Linter**（纯代码） | 初稿/修改稿后 | 正文 + 静态套话库 + 近 5 章正文 + 专有名词白名单 | 0 Token 双向检测（旁白/对白分治）：套话、N-gram/跨章查重、解释墙，以及电报体/宣读式对白预警 |
| **Critic** | Linter 后 | 初稿 + Linter 报告 + L3 细纲 + 角色当前状态/声线/认知 | 结构化评审连续性、人物 OOC、推进度、注水段落，以及**对白与描写的人味自然度** |
| **LineEditor**（定点精修） | 存在冗余/套话/人味病灶时触发 | 稿件 + Linter/Critic 病灶清单 + 出场角色声线 | **手术式定点精修**：不设强制压字 KPI，只砍真废话、顺机械句、保原稿活人对话与感官细节 |
| **Archivist** | 本章定稿后 | 终稿 + 当前状态账本 | 抽取结构化状态 Diff（角色位置/状态/认知/关系、伏笔新增与回收、时间线、摘要） |
| **Arc Auditor** | 每 5~10 章周期触发 | L2 卷纲 + 近期摘要 + 伏笔账本 + 近期桥段统计 | 防漂移纠偏：对齐卷纲进度、催收临期伏笔、强制打断桥段同质化 |

### 4.2 单章全自动执行流水线

```mermaid
flowchart TD
    Start["章节启动 (Chapter N)"] --> CheckAudit{"N % auditInterval == 0?"}
    CheckAudit -- 是 --> Auditor["Arc Auditor: 防漂移校准 & 催收伏笔"]
    Auditor --> Plan
    CheckAudit -- 否 --> Plan["Outliner: 生成/微调 L3 细纲 + 信息增量门禁"]

    Plan --> Assemble["Context Assembler: 前缀稳定拼装 + 动态禁用词抽取"]
    Assemble --> Draft["Writer: 生成章节初稿"]
    Draft --> Linter["Style Linter (0 Token): 双向扫描 (套话/查重/注水 + 电报体/说教对白)"]

    Linter --> HardFail{"严重硬伤? (截断/超短/极高复读)"}
    HardFail -- 是 & 重试<2 --> Rewrite["Writer: 带硬伤清单定点重写"]
    Rewrite --> Linter

    HardFail -- 否 --> Critic["Critic: 连续性 / OOC / 推进度 / 人味自然度评审"]
    Critic --> LogicFail{"存在严重逻辑/OOC错误?"}
    LogicFail -- 是 & 重试<2 --> RewriteLogic["Writer: 按 Critic 修改指令返工"]
    RewriteLogic --> Linter

    LogicFail -- 否 --> NeedPolish{"存在冗余/套话/人味病灶?"}
    NeedPolish -- 是 --> LineEditor["LineEditor: 定点手术式精修 (砍真废话 + 顺机械句，不动无病灶段落)"]
    LineEditor --> PostLint["Style Linter 复检 (防过度缩水成提纲 / 防新增套话)"]
    NeedPolish -- 否 --> Finalize
    PostLint --> Finalize["选优定稿 (超重试上限则择优入库并记 warning)"]

    Finalize --> Archivist["Archivist: Zod 抽取状态 Diff + 章节摘要"]
    Archivist --> Commit["事务性原子提交: 写正文 -> 写状态快照 -> 建 FTS 索引 -> 更新断点"]
    Commit --> Done["章节完成 (进入 N+1)"]
```

### 4.3 记忆架构：三层记忆 + 显式伏笔账本

1. **L1 静态真相源（`bible/`）**：世界规则、力量/社会体系、核心风格规范与禁用表达库。变动极少，稳吃前缀缓存。
2. **L2 结构化动态账本（`state/`）**：
   - `characters.json`：角色当前地点、状态、持有关键物品、**说话声线与台词样本（`speechStyle / voiceSamples`：防千人一面与 AI 汇报腔）**、**认知边界（`knownFacts`：防角色提前知道未经历的事）**、关系网。
   - `foreshadowing.json`：伏笔 ID、埋设章节、描述、状态（`open / hinted / resolved / abandoned`）、目标回收卷/章窗口。
   - `timeline.json`：故事内时间流逝（第几天、时段、季节）与大事件锚点。
   - `summaries/chapters.jsonl` 中同步沉淀每章的开篇方式、结尾方式、核心桥段标签，配合近 5 章正文的高频表达扫描，共同**阻止跨章套路与口癖复读**。
3. **L3 分层摘要 + 按需检索（`summaries/` + SQLite FTS5）**：
   - 常驻注入：当前卷总结 + 最近 5 章结构化摘要 + 上一章末尾 ~800 字原文（保文气衔接）。
   - 按需召回：写某章前，用本章细纲涉及的角色名、地点、关联伏笔关键词，通过本地 SQLite FTS5 检索更早章节摘要或关键段落，仅召回 Top-K 片段，不撑爆上下文。

### 4.4 崩溃恢复与原子性保障

- 每章内部细分为原子阶段：`AUDIT → OUTLINE → DRAFT → LINT → CRITIC → POLISH → EXTRACT → COMMIT`。
- 每阶段产物先写入 `.tmp/ch-XXX/` 暂存目录，并更新 `state/run-state.json` 的断点游标。
- **原子提交原则**：只有 `EXTRACT` 通过 Zod 校验且未出现致命冲突，才一次性把 `chapters/ch-XXX.md`、更新后的 `state/*.json`（同时在 `state/snapshots/ch-XXX/` 留历史快照，支持一键回滚到任意章节重写！）和 `summaries/chapters.jsonl` 正式提交。
- API 遇到 `429 / 5xx / timeout` 自动指数退避重试；中断后执行 `novel run --resume` 精确从失败阶段继续，绝不重复烧 Token。

---

## 5. 目录结构规划

### 5.1 工具源码目录（Monorepo 核壳分离架构）

```text
my_gen_story/
├── docs/                              # 架构与规范文档
├── packages/
│   ├── core/                          # 纯 TS 写作引擎（零 UI/终端耦合）
│   │   ├── src/
│   │   │   ├── core/
│   │   │   │   ├── orchestrator.ts        # 主状态机与断点恢复引擎（发射 EngineEvent）
│   │   │   │   ├── context-assembler.ts   # 前缀缓存友好型上下文拼装器
│   │   │   │   └── state-merger.ts        # 增量 StateExtractionDiff 确定性合并器
│   │   │   ├── storage/
│   │   │   │   └── novel-repository.ts    # NovelRepository 接口 + 本地文件/快照/检索实现
│   │   │   ├── llm/
│   │   │   │   ├── gateway.ts             # OpenAI-compatible 统一封装、退避重试、缓存与费用统计
│   │   │   │   └── structured.ts          # json_object + Zod 校验与自动修复封装
│   │   │   ├── agents/
│   │   │   │   ├── architect.ts           # L1/L2 宏观规划
│   │   │   │   ├── outliner.ts            # L3 滚动细纲与信息增量门禁
│   │   │   │   ├── writer.ts              # 正文撰写与返工
│   │   │   │   ├── critic.ts              # 一致性/OOC/注水/自然度审校
│   │   │   │   ├── line-editor.ts         # 定点手术式精修（去重去脂 + 保人味）
│   │   │   │   ├── archivist.ts           # 状态 Diff 抽取与摘要沉淀
│   │   │   │   └── auditor.ts             # 周期性防漂移复盘
│   │   │   ├── quality/
│   │   │   │   ├── style-linter.ts        # 0 Token 双向检测（旁白/对白分治）
│   │   │   │   ├── banlist-tracker.ts     # 近 N 章旁白动态高频 N-gram 滚动拉黑器
│   │   │   │   └── default-cliches.ts     # 中文小说 AI 高频套话分级词库
│   │   │   ├── schemas/                   # 所有 Zod Schema 与 EngineEvent 定义
│   │   │   └── prompts/                   # 模板化的各角色 Prompt 构建器
│   │   └── tests/                         # 单元与全链路 Mock 集成测试
│   └── cli/                           # Phase 1 命令行壳子（订阅 EngineEvent 渲染进度）
│       └── src/
│           └── index.ts                   # init / run / status / rollback / export / lint
├── apps/                              # Phase 2 / Phase 3 跨端壳子（直接复用 packages/core）
│   ├── server/                        # Phase 2: 本地 HTTP + SSE 引擎宿主（电脑/NAS/服务器）
│   ├── web/                           # Phase 2: React 响应式创作与阅读 PWA（PC/手机/平板）
│   └── desktop/                       # Phase 3: Electron 桌面打包（Win/Mac/Linux 双击运行）
├── package.json                       # npm/pnpm workspaces 配置
└── tsconfig.base.json
```

### 5.2 单本小说项目目录（CLI 生成的数据仓库）

```text
novels/<book-slug>/
├── novel.config.yaml              # 模型路由、预算上限、目标字数、反重复阈值
├── bible/
│   ├── world.md                   # 世界观与硬规则
│   ├── style-guide.md             # 叙事人称、文风样本、禁用表达
│   └── book-outline.json          # L1 全书总纲与结局锚点
├── outlines/
│   ├── vol-01.json                # L2 分卷大纲
│   └── chapters/ch-001.json       # L3 单章结构化细纲
├── state/
│   ├── characters.json            # 角色动态档案
│   ├── foreshadowing.json         # 伏笔账本
│   ├── timeline.json              # 时间线
│   ├── run-state.json             # 断点状态与 Token/费用统计
│   ├── index.sqlite               # 自动重建的 FTS5 检索索引（可加入 .gitignore）
│   └── snapshots/ch-001/          # 每章提交前的状态备份（支持 rollback）
├── summaries/
│   ├── chapters.jsonl             # 每章摘要与开篇/收尾/桥段标签
│   └── volumes.json               # 卷级滚动汇总
├── chapters/
│   ├── ch-001.md
│   └── ch-002.md
└── logs/
    ├── reviews/ch-001.json        # Linter + Critic + LineEditor 详细报告与精修对比
    ├── reasoning/                 # 可选保存的思考模型 reasoning_content
    └── warnings.log               # 降级放行的章节告警
```

---

## 6. 分阶段落地路线（C 路线：全端渐进演进）

- **Phase 1 — Monorepo 核心引擎 + CLI 闭环（目标：稳跑前 5~10 章）**
  - 完成 `packages/core` + `packages/cli` 骨架、`LLMGateway`（DeepSeek + 缓存统计 + 预算熔断）、Zod 结构化自修复、`EngineEvent` 事件流与 `NovelRepository`。
  - 实现 `init`（创意 → Bible + 卷纲 + 初始声线人物卡）与 `run`（L3 细纲 → Writer → Style Linter → Critic → LineEditor → Archivist → 原子提交）、`status`、`rollback`、`export`、`lint`。
  - 重点通过前 5 章实测打磨：**Style Linter 双向阈值、旁白动态禁用词表、角色声线分化与 LineEditor 定点精修尺度**。
- **Phase 2 — 跨端创作与追更工作台（目标：稳跑 30~100 章 + PC/手机/平板通用）**
  - 完善长程稳态能力（大规模伏笔追收、长程 FTS5 召回与卷间切换实测）。
  - 新增 `apps/server`（轻量 HTTP + SSE 服务，跑在电脑/NAS/云主机）与 `apps/web`（响应式 React PWA 工作台：阅读章节、查看每章质检与精修对比、编辑大纲/设定、远程启动/暂停生成）。
- **Phase 3 — 桌面端安装包 & 品质进阶**
  - 新增 `apps/desktop`（Electron 一键打包 macOS / Windows / Linux 双击运行的桌面应用，复用 `web + core`）。
  - 进阶写作能力：多 Provider 混跑、关键高潮章局部角色推演、一键导出 EPUB/TXT。
