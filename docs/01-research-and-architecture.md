# 01. 调研结论与系统总体架构（演进至 v0.15.1）

> 定位：面向**中文中长篇与百万字级超长篇小说**（支持 **3–2000 章** 四层滚动篇章规划）的**本地优先、核壳分离跨端创作系统**，基于 **TypeScript + 多模型路由（DeepSeek / OpenAI / 通义千问 / 硅基流动 / 本地 Ollama 等）** 构建，完整覆盖 `CLI → 本地 Server + Web/PWA（局域网扫码/PIN 配对鉴权）→ Electron 桌面客户端`，追求低成本、可断点续跑、防吃书、低重复、有人味。

---

## 1. 目标与非目标

### 核心目标
1. **本地文件优先 + 核壳分离跨端**：
   - 每部小说是一个独立目录，设定、大纲、动态记忆、正文、审校日志均为可读的 Markdown / JSON / YAML（SQLite FTS5 仅作可重建的派生索引），天然适配 Git / iCloud / OneDrive 同步。
   - 全部核心逻辑沉淀在纯 TypeScript 包 `packages/core` 中，对外通过**结构化事件流（`EngineEvent`）**和**存储接口（`NovelRepository`）**解耦，不直接依赖 `console.log` 或特定 UI，支持平滑叠加 **CLI → 本地 Server + 响应式 Web/PWA（PC/手机/平板全端追更与遥控） → Electron 桌面客户端（Win/Mac/Linux）**。
2. **中长篇高自治跑通**：给定创意种子与配置后，能够无人值守连续完成「建库 → 分卷规划 → 逐章细纲 → 撰写 → 双向质检 → 审校重写 → 定点精修 → 记忆沉淀 → 周期防漂移校准」闭环，遇到网络/限流中断支持 `resume` 精准续跑。
3. **双向解决“重复啰嗦”与“机械干瘪”**：将反重复、去注水、保人味提升为一级双向文风子系统（详见 [02-anti-repetition-and-style.md](./02-anti-repetition-and-style.md)），既砍掉车轱辘话与 AI 套话，又防止过度省字数变成电报体和“AI 汇报式对话”。
4. **低成本且可扩展**：深度适配 DeepSeek 自动前缀缓存与模型分层，同时在 Provider 层解耦，随时可切换或混用其他 OpenAI 兼容模型。

### 架构红线与轻量化取舍
- **本地默认安全隔离 + 按需局域网配对**：服务端与桌面端默认仅监听 `127.0.0.1`，杜绝公共/共享 Wi-Fi 下未授权暴露；开启「局域网手机追更」后通过一次性二维码令牌（`?pair=<token>`）或 6 位动态配对码签发 `HttpOnly; SameSite=Strict` 会话 Cookie，并严格拦截跨站请求与非本机系统配置修改。
- **不引入外部重型数据库服务**：百万字级长程记忆依靠**结构化状态档案（含永驻硬事实 `pinned`、活世界与势力格局 `WorldLedger` 与核心数值资源状态）+ 四层压缩摘要（`SagaSummary → VolumeSummary → ChapterSummary`）+ 内置 `node:sqlite` FTS5（`trigram` + 二字中文词组混合召回 + 纯 TS 降级检索）** 解决，零外部部署负担。
- **不做无序自由群聊式 Multi-Agent**：坚持确定性有向状态机编排，保证每一步均可落盘审计、幂等恢复与成本可控。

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
- **配置与序列化**：`yaml`（可读性高的配置与设定）+ JSON / JSONL（强结构化档案与运行日志）
- **CLI 框架**：`commander` + 轻量终端日志器

---

## 3. DeepSeek 工程适配要点

1. **前缀缓存（Context Caching）友好型上下文布局**
   DeepSeek 默认开启自动磁盘前缀缓存，命中缓存的输入 Token 价格极低。系统拼装 `messages` 时必须遵循严格顺序：
   - **静态前缀（极高缓存命中）**：系统规范 + 文风禁区 + 世界观 Bible + 核心总纲
   - **半静态中段（卷内稳定）**：本卷大纲 + 卷级摘要
   - **动态尾段（每章变化）**：出场角色当前状态 + 相关伏笔 + 近 5 章摘要 + 上一章末尾原文 + 本章细纲 + 近期高频禁用词
   > 严禁在 System Prompt 开头插入时间戳、随机 ID 或“当前正在写第 X 章”等易变字段，以免击穿前缀缓存。

2. **三档模型分层路由（Role-Based Model Routing）**
   所有角色通过 `novel.config.yaml` 独立绑定模型，全局默认按职责拆分为**三档**（向后兼容旧 2 档配置）：
   - **深度规划 / 审校档（Pro）**（`architect` / `auditor` / `critic`）：优先使用高推理能力档位（或开启思考模式），负责全局逻辑、伏笔布局与挑刺。
   - **正文执笔 / 共创续写档（Writer）**（`writer` 及 IDE 共创续写）：独立配置文笔最强、叙事最流畅的主力模型，兼顾正文质感与流式体验。
   - **高频结构化 / 精修档（Fast）**（`outliner` / `lineEditor` / `archivist`）：优先使用高性价比快速模型，承接高频细纲、手术精修与增量档案抽取。
   - **多模型推理兼容**：自动剥离 DeepSeek R1 / QwQ / 硅基流动等模型输出中的内联 `<think>...</think>` 思考块（转存至 `logs/reasoning/`），对官方 OpenAI `o1/o3/o4` 自动切换 `max_completion_tokens`，思考模式下自动剥离 `temperature`，并在部分第三方网关不支持 `response_format: { type: "json_object" }` 时自动无感降级重试。
   - **两段式 `AbortSignal` 停止**：首次请求停止在当前章节原子提交边界安全暂停；再次点击（或桌面端退出确认）通过 `AbortSignal` 立即中断运行中的长耗时推理请求并保留已完成阶段检查点。

3. **JSON Output + `null` 清洗 + 语法/语义分流自修复管道（Hybrid Repair）**
   所有结构化节点（Architect / Outliner / Critic / Archivist / Auditor / StyleReference）统一开启 `response_format: { type: "json_object" }` 并在 Prompt 中附简明字段示例。返回后依次执行 `extractJsonText()`（剥离 `<think>` 与代码围栏）→ `JSON.parse()` → `stripNullObjectProperties()`（自动剔除兼容模型习惯输出的 `null` 可选字段）→ `zod.safeParse()`：
   - **纯 JSON 语法 / 普通类型错（`syntax` 分流）**：送入轻量无上下文的 2 消息 JSON 修复器（快且省 Token，不稀释注意力）；
   - **业务状态机语义门禁错（`semantic` 分流，`superRefine` 自定义错误）**：复用原始 `messages` 前缀（命中 Prompt 前缀缓存）仅追加最新失败输出与精准报错明细，让模型结合完整人物表/卷纲/前情直接修正（最多重试 2–3 次且不堆叠历史草稿）。

4. **成本统计与熔断**
   每次调用记录 `prompt_tokens`、`prompt_cache_hit_tokens`、`prompt_cache_miss_tokens`、`completion_tokens` 与估算费用，支持 `--max-chapters`、`--max-budget` 熔断及闲时（Off-Peak 半价时段）批跑友好日志。

---

## 4. 系统核心架构与全自动状态机

### 4.1 角色分工（7 个聚焦 LLM 节点 + 1 个纯代码检测器，无闲聊开销）

| 角色 | 触发时机 | 核心输入 | 唯一职责与产出 |
| :--- | :--- | :--- | :--- |
| **Architect** | 项目初始化 & 每卷开篇 | 创意种子 / 前卷总结 | 生成全书总纲（L1）、世界观 Bible、初始人物卡、分卷大纲（L2） |
| **Outliner** | 滚动规划（每次 3~5 章，写前微调） | L2 卷纲 + 动态状态 + 伏笔追踪 + 近 4 章破局模式 | 生成高信息密度的单章细纲（L3 Beats），明确冲突增量、冷却锁与禁复述清单 |
| **Writer** | 每章初稿 | 静态前缀 + 最小必要上下文 + L3 细纲 + 动态禁用词 | 专注把场景、冲突与对话写活，支持实时 SSE 流式产出完整初稿 |
| **Style Linter**（纯代码） | 初稿/修改稿后 | 正文 + 静态套话库 + 近 5 章正文 + 专有名词白名单 + 数值真值 | 0 Token 双向检测（旁白/对白分治）：套话、N-gram/跨章查重、解释墙、景物墙、数值守恒，以及电报体/宣读式对白预警 |
| **Critic** | Linter 后 | 初稿 + Linter 报告 + L3 细纲 + 角色当前状态/声线/认知 + 上章尾段 | 结构化评审连续性、人物 OOC、叙事清晰度、爽感推进度、注水段落，以及**对白与描写的人味自然度** |
| **LineEditor**（定点精修） | 存在冗余/套话/人味/局部硬伤病灶时触发 | 稿件 + Linter/Critic 病灶清单 + 出场角色声线 | **手术式定点精修**：不设强制压字 KPI，只砍真废话、顺机械句、保原稿活人对话与感官细节 |
| **Archivist** | 本章定稿后 | 终稿 + 当前状态档案 | 抽取结构化状态 Diff（角色位置/状态/认知/关系、势力地域变动、伏笔新增与回收、硬事实、时间线、摘要） |
| **Arc Auditor** | 每 5~10 章周期触发 | L2 卷纲 + 近期摘要 + 伏笔追踪 + 近期桥段统计 | 防漂移纠偏：对齐卷纲进度、催收临期伏笔、强制打断桥段同质化 |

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

### 4.3 记忆架构：四层滚动记忆 + 硬事实 / 活世界 / 伏笔档案

1. **L1 静态真相源（`bible/`）**：世界规则、力量/社会体系、核心风格规范、参考样章文风指纹（`style-reference.json`）与全书总纲（`book-outline.json`，超 5 卷时随篇章自动滚动扩展）。变动极少，稳吃前缀缓存。
2. **L2 结构化动态档案（`state/`）**：
   - `characters.json`：角色性别、阵营、生命周期状态（`active / dormant / retired`）、反派退场状态机（`antagonistTier / defeatCount / antagonistLifecycle`）、当前地点、不可压缩核心事实（`coreFacts`）、活跃持有物（上限 18 件，溢出自动归档至 `archivedItems`）、**说话声线与台词样本（`speechStyle / voiceSamples`）**、**认知边界（`knownFacts`）** 与关系网。
   - `canonical-facts.json`：全书不可变硬事实档案（数字、时间戳、身份、道具归属、世界硬规则），支持 `pinned` 永驻铁律（永不挤出上下文）、同指标自动新替旧（`superseded`）、短期时间线自动到期（`expired`）与关键词相关性召回。
   - `world-ledger.json`：随卷演进的活世界与势力格局（当前舞台阶段、主角阶位、力量阶梯、各方势力/地域控制及 `NumericLedger` 核心数值资源槽），支撑 500–2000 章换地图与升级。
   - `foreshadowing.json`：伏笔 ID、埋设章节、描述、状态（`open / hinted / resolved / abandoned`）、目标回收卷窗口。
   - `director-notes.json`：分层导演指令（`global / volume / chapter`）。
   - `context-pin.json`：作家透明上下文工作台的模块开关与实体/章节三态置顶排除配置。
   - `timeline.json`：故事内时间流逝（含跨午夜自动进位保护）与大事件锚点。
3. **L3 四层摘要 + O(1) 增量混合检索（`summaries/` + SQLite FTS5）**：
   - 常驻注入：历史大篇章压缩大事纪（`sagas.json`，每 4 卷自动归档）+ 近期卷级总结（`volumes.json`）+ 最近 5–6 章结构化摘要（含 `endingState` 章末现场锚点）+ 上一章末尾原文（同时注入 `Writer` 与 `Critic` 校验章间硬衔接）。
   - 混合召回：采用 **O(1) 单章增量 SQLite FTS5 `trigram`（`>=3` 字）+ 参数化 `LIKE` 精确匹配（2 字中文人名/道具）+ 摘要多实体共现加权**，同时向 `Outliner`、`Writer` 与 `Critic` 开放 Top-K 早期关键片段召回。

### 4.4 崩溃恢复、跨卷快照与原子性保障

- 每章内部细分为原子阶段：`AUDIT → OUTLINE → DRAFT → LINT → CRITIC → POLISH → EXTRACT → COMMIT`（支持 `outlineOnly` 二段式细纲闸门暂停）。
- 每阶段产物先写入 `.tmp/ch-XXX/` 暂存目录（进入 `COMMIT` 前持久化 `pre-commit.json` 基线状态，确保即使在 `COMMIT` 中途断电重启也能 100% 幂等恢复，绝不重复累加天数或翻倍伏笔）。
- **分层全量快照与跨卷回滚**：`state/snapshots/ch-XXX/` 保留最近 25 章逐章快照 + 每卷卷末里程碑快照 + 第 0 章初始快照，完整备份 `book-outline`、卷纲、角色、伏笔、硬事实、活世界格局、时间线及全部摘要，支持跨卷安全回滚并自动清理未来孤儿卷纲。
- API 遇到瞬态 `429 / 5xx / timeout` 自动指数退避重试（识别 `insufficient_quota` 余额耗尽错误立即快速失败）；中断后执行 `--resume` 精确从断点阶段继续。

---

## 5. 目录结构规划

### 5.1 工具源码目录（Monorepo 核壳分离架构）

```text
my_gen_story/
├── docs/                              # 架构、文风、Schema 与演进路线图文档
├── packages/
│   ├── core/                          # 纯 TS 写作引擎（零 UI/终端耦合）
│   │   ├── src/
│   │   │   ├── core/
│   │   │   │   ├── orchestrator.ts        # 主状态机入口（委托 orchestrator/ 子模块发射 EngineEvent）
│   │   │   │   ├── orchestrator/          # 模块化编排子服务（draft-critic / polish / volume / revision / ingest）
│   │   │   │   ├── context-assembler.ts   # 前缀缓存友好型上下文拼装器
│   │   │   │   ├── context-composer.ts    # 作家透明上下文工作台预览与三态置顶/排除计算
│   │   │   │   ├── numeric-ledger.ts      # 确定性数值资源守恒计算与 0-Token 正文算术校验
│   │   │   │   ├── style-reference.ts     # 样章文风克隆（0-Token 指标 + LLM 抽象指纹提炼）
│   │   │   │   └── state-merger.ts        # 增量 StateExtractionDiff 确定性合并器
│   │   │   ├── storage/
│   │   │   │   └── novel-repository.ts    # NovelRepository 接口 + 本地文件/快照/FTS5/导出实现
│   │   │   ├── llm/
│   │   │   │   ├── gateway.ts             # OpenAI-compatible 统一网关、流式 Tool Calling、退避重试与费用统计
│   │   │   │   └── structured.ts          # json_object + null 清洗 + Zod 语法/语义分流自修复封装
│   │   │   ├── agents/
│   │   │   │   ├── architect.ts           # L1/L2 宏观规划、多类别提案与文风手册重塑
│   │   │   │   ├── outliner.ts            # L3 滚动细纲、冷却锁、超限反派退场与数值门禁
│   │   │   │   ├── writer.ts              # 正文流式撰写与返工
│   │   │   │   ├── critic.ts              # 6 维评审（一致性/OOC/清晰度/爽感/注水/人味）
│   │   │   │   ├── line-editor.ts         # 定点手术式精修（去重去脂 + 保人味）
│   │   │   │   ├── archivist.ts           # 增量状态 Diff 抽取与卷/篇章摘要沉淀
│   │   │   │   ├── auditor.ts             # 周期性防漂移复盘
│   │   │   │   ├── co-writer.ts           # 作家双栏写作台 AI 带上下文续写
│   │   │   │   ├── inline-editor.ts       # 阅读器划词 / ⌘K 行内局部精修
│   │   │   │   ├── novel-chat-agent.ts    # Novel IDE 流式 Tool Calling 对话副驾驶
│   │   │   │   └── chat-tools/            # IDE 只读查书、单/跨章改稿提案 Diff 与检查点撤销工具
│   │   │   ├── quality/
│   │   │   │   ├── style-linter.ts        # 0-Token 双向检测（旁白/对白分治 + 景物墙 + 算术守恒）
│   │   │   │   ├── consistency-checker.ts # 0-Token 设定一致性冲突体检
│   │   │   │   ├── dialogue-splitter.ts   # 多角色对白切分与说话人归因（服务听书与 Eval 2.0）
│   │   │   │   ├── novel-evaluator.ts     # 0-Token 全书质量评测 Eval 2.0（含声线区分度与戏份分布）
│   │   │   │   ├── banlist-tracker.ts     # 近 N 章旁白动态高频 N-gram 滚动拉黑器
│   │   │   │   └── default-cliches.ts     # 中文小说 AI 高频套话与微动作分级词库
│   │   │   ├── export/
│   │   │   │   ├── epub.ts                # 纯 Node 零依赖 EPUB 3 与 ZIP 打包器
│   │   │   │   └── docx.ts                # 纯 Node 零依赖 OOXML Word (.docx) 与网文投稿排版导出
│   │   │   ├── schemas/                   # 所有 Zod Schema 与 EngineEvent 定义
│   │   │   └── prompts/                   # 中性去偏置的各角色 Prompt 模板
│   │   └── tests/                         # 单元与全链路 Mock 集成测试
│   └── cli/                           # 命令行工具（订阅 EngineEvent 渲染进度）
│       └── src/
│           └── index.ts                   # proposals / init / run / extend / director / revise / resync / facts / status / lint / eval / rollback / export
├── apps/                              # 跨端壳层（直接复用 packages/core）
│   ├── server/                        # 模块化 Hono HTTP + SSE 引擎宿主（含 IDE 对话流、鉴权、TTS/生图）
│   ├── web/                           # React + Vite + CodeMirror 6 跨端响应式 Web / PWA 小说 IDE
│   └── desktop/                       # Electron 桌面客户端（Win/Mac/Linux，含自动更新与 SHA-512 校验）
├── scripts/                           # 发版版本号一致性门禁、0-Token Eval 与 E2E 构建新鲜度守卫
├── e2e/                               # Playwright 端到端 UI 自动化测试
├── package.json                       # npm workspaces 配置
└── tsconfig.base.json
```

### 5.2 单本小说项目目录（数据仓库结构）

```text
novels/<book-slug>/
├── novel.config.yaml              # 多模型路由、连载模式、预算上限、叙事节奏与反重复阈值
├── bible/
│   ├── world.md                   # 世界观与硬规则
│   ├── style-guide.md             # 叙事人称、文风样本、禁用表达
│   └── book-outline.json          # L1 全书总纲与结局锚点（支持滚动篇章扩展）
├── outlines/
│   ├── vol-01.json                # L2 分卷大纲
│   └── chapters/ch-001.json       # L3 单章结构化细纲（含承上衔接/核心对抗/中段转折/爽点）
├── state/
│   ├── characters.json            # 角色动态档案（含声线、生命周期、coreFacts 与归档物品）
│   ├── canonical-facts.json       # 不可变硬事实档案（支持 pinned 永驻铁律）
│   ├── world-ledger.json          # 活世界与势力格局（含数值资源状态槽）
│   ├── foreshadowing.json         # 伏笔追踪档案
│   ├── director-notes.json        # 分层导演指令（global / volume / chapter）
│   ├── context-pin.json           # 作家上下文工作台模块开关与实体/章节置顶排除配置
│   ├── timeline.json              # 故事时间线
│   ├── reading-progress.json      # 跨端阅读与听书段落进度记忆
│   ├── run-state.json             # 断点状态与 Token/费用统计
│   ├── index.sqlite               # 增量维护的 FTS5 混合检索索引
│   ├── chats/                     # Novel IDE 多会话记录与提案落盘前自动检查点（checkpoints/）
│   └── snapshots/ch-001/          # 分层全量快照（支持跨卷安全回滚）
├── summaries/
│   ├── chapters.jsonl             # 每章摘要、情绪拍位与章末现场锚点
│   ├── volumes.json               # 卷级汇总
│   └── sagas.json                 # 大篇章压缩大事纪（每 4 卷归档）
├── assets/
│   ├── media-manifest.json        # 封面与章节插画元数据清单
│   └── cover.png / ch-001.png     # AI 生成或本地上传的封面与插画（自动嵌入 EPUB 3）
├── chapters/
│   ├── ch-001.md
│   └── ch-002.md
└── logs/
    ├── reviews/ch-001.json        # Linter + Critic + LineEditor 质检报告
    ├── diffs/ch-001.json          # 精修 / 返工 / 手改前后正文对比快照
    ├── audits/audit-ch-005.json   # Arc Auditor 周期防漂移校准报告
    ├── reasoning/                 # 思考模型 reasoning_content 与剥离的 <think> 日志
    └── warnings.log               # 降级放行与自动纠偏告警
```

---

## 6. 演进历程与当前状态（全部阶段已落地 · v0.13.1）

- **Phase 1（已完成）— Monorepo 核心引擎 + CLI 闭环**：7-Agent 确定性状态机、双向 `StyleLinter`、角色声线分化、`LineEditor` 手术式精修与原子快照回滚。
- **Phase 2（已完成）— 跨端 Web / PWA 工作台与导演共创**：Hono HTTP + SSE 服务、React + Tailwind v4 响应式工作台、二段式细纲闸门、分层导演指令、硬事实档案、关系图谱与质量仪表盘。
- **Phase 3（已完成）— Electron 桌面客户端、多模型中心与视听增强**：10+ 模型厂商热配置、AI 封面/插画与 EPUB 3 内嵌、AI 神经语音听书、智能文件夹导入与跨平台自动更新（macOS 原地自替换 / Windows NSIS）。
- **Phase 4（已完成 · v0.7–v0.7.1）— 500–2000 章超长篇架构与全链路安全加固**：四层滚动篇章规划与活世界势力格局、三步多类别大纲头脑风暴、二字中文 FTS5 混合召回、本机默认隔离 + 局域网扫码/PIN 配对鉴权、宿主机目录保护、SSRF 防护、安装包 SHA-512 校验与 CI 发版版本一致性门禁。
- **Phase 5（已完成 · v0.8.0）— 实时流式共创、PWA 真离线与有声/文风升级**：核心/服务端/前端大文件模块化拆分、IndexedDB 离线整书缓存与断网追更/重连同步进度、样章文风克隆（学神不抄形）、多角色分声线 AI 听书、0-Token 自动化质量评估套件（Eval Harness）、`Writer`/`LineEditor` 正文实时 Token Streaming 直播，以及阅读器划词/段落 AI 局部精修闭环。
- **Phase 6（已完成 · v0.9.0）— 三档全链路模式解耦、纯读者防谜语引擎与品牌视觉升级**：贯通 7 角色与 `StyleLinter` 的三大创作模式隔离（网文爽文 / 精品剧情 / 悬疑质感）、细纲 `contextGrounding` 来龙去脉铺垫与「后台设定 vs 读者已知」隔离、`Critic` 零背景纯读者盲测（`unexplained_jump` / `riddle_speak` 硬性返工闸门）、老书一键按模式重塑 `bible/style-guide.md`，以及 macOS / Windows / PWA 全平台品牌图标换新。
- **Phase 7（已完成 · v0.10.0）— 代码级硬数值真值、状态机硬门禁与长程记忆卫生治理**：TypeScript 确定性 `NumericLedger` 守恒推算与 0-Token `StyleLinter` 正文算术硬校验（`ledger_math_mismatch`）、8 类 `ResolutionType` 破局机制滑动冷却锁与防贴牌复读门禁、反派阶位与超限强制退场状态机（`AntagonistLifecycle`）、`coreFacts`/实体道具/时效硬事实自动去污过期，以及分卷 `chapterRange` 硬对齐与卷末章 `COMMIT` 即时归档 `VolumeSummary`。
- **Phase 8（已完成 · v0.11.0–v0.11.2）— 作家中心共创台、三档模型路由与全链路去偏置**：一屏式「作家态势总览」与跨角色物品归属总表、`ContextComposer` 透明上下文与三态置顶/排除、存量手稿一键建档（`POST /ingest-state`）、双栏写作台与带上下文续写、可编辑前情时间轴与 0-Token 一致性冲突体检；随后独立拆分正文执笔（`Writer`）三档默认模型路由、新增开写前 30 秒核对卡，并全面清理 Prompt 中的题材偏置与交易/记账诱导词。
- **Phase 9（已完成 · v0.12.0–v0.12.1）— AI 原生三栏小说 IDE 与全栈术语统一**：将阅读/写作工作区升级为三栏多标签 Novel IDE（项目文档树 + CodeMirror 6 编辑器内核 + `AI 对话 | 实时态势` 常驻副驾驶），打通流式 Tool Calling 查书/提案审批/检查点回滚、650ms 防抖 0-Token 实时波浪线、正文内 Inline Diff 逐块审批、`⌘K` 行内改写、`Alt+\` / `Tab` 灰色续写与 `/` 斜杠命令联动；同步完成 Architect Schema（`initialWorldState`）、工具描述与全栈 UI 术语的全面中性化与防回退单测加固。
- **Phase 10（已完成 · v0.13.0–v0.13.1）— Novel IDE 专业写作体验深化、出版级导出、剧情板/伏笔轴、Eval 2.0 与结构化分流修复**：完成核心编排与前端工作区模块拆分重构；IDE 新增 `⌘F/⌘H` 章内查找替换、双栏分屏对照、`⌘⇧F` 专注模式、左右栏拖拽调宽持久化、未保存离页保护及 `propose_multi_chapter_edit` 跨章联动改稿原子撤销；新增纯 Node 零依赖 `.docx` 出版导出与网文平台投稿排版导出（`webnovel`）；落地 0-Token Eval 2.0 角色声线区分度与戏份分布评估，并在「设定与档案」新增可视化分卷剧情板、伏笔生命周期时间轴与 Eval 2.0 体检面板；`v0.13.1` 进一步修复超限反派退场门禁假阳性、新增 `null` 可选字段清洗、全角色 Schema 容错裁剪与语法/语义分流修复（Hybrid Repair）。
