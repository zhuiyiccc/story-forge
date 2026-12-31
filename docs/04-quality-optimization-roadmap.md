# 04. Story Forge 墨工坊 — 生成质量、超长篇架构与 AI 原生小说 IDE 演进记录（v0.4 → v0.19.0）

本文档记录墨工坊从 `v0.4` 写作质量与导演共创体系，到 `v0.5–v0.7` 跨端视听工作台与百万字超长篇架构，`v0.7.1` 全链路安全与稳定性加固，`v0.8.0` 实时流式共创与真离线追更，`v0.9.0` 三档全链路模式解耦与纯读者防谜语引擎，`v0.10.0` 代码级硬数值真值与状态机硬门禁，`v0.11.0–v0.11.2` 作家中心共创台、三档模型默认路由与全链路去题材/去交易偏置，`v0.12.0–v0.12.1` AI 原生三栏小说 IDE 与全栈术语统一去偏置，`v0.13.0–v0.13.1` 架构模块化、IDE Phase 4、出版级导出、可视化剧情板/伏笔轴/Eval 2.0 与结构化分流修复，`v0.14.0–v0.14.2` 纸墨工作台重构、四阶段普适写作质量提升引擎与 O(1) 金字塔上下文封顶，`v0.15.0–v0.15.1` 确定性创作底座、分级自动驾驶（L2/L3/L4）、按需代码分包与全栈并发/安全加固，再到 `v0.16.0–v0.16.1` 纸墨设计系统规范落地、全局三主题穿透、统一无障碍弹窗、图表/图谱无障碍升级与 Windows SQLite WAL 句柄清理加固的完整演进脉络。

---

## 第一期（P0 + 模块 A）：流水线硬伤修复 & 文风自然度与反套路升级

### P0 底座修复
1. **打通 Critic → LineEditor 闭环**
   - `line-editor.ts` 手术清单完整纳入 `criticReview.oocIssues` 与兜底放行时残留的 `critical` 连续性错误（含 `revisionInstructions` 中的关键修复点）。
   - `orchestrator.ts` 的 `hasPolishTargets` 纳入 `oocIssues` 与 `critical` 连续性错误。
   - **安全守门升级**：当 `LineEditor` 正在修复 Critic 的高优先级问题（`oocIssues` / `continuityErrors` / `naturalnessIssues`）时，允许一次快速的 Linter 清理并避免因轻微误报 `rolling_ban_hit` 丢弃全部剧情/人味修复；守门阈值更关注真实截断、过度删改和严重风格退化。
2. **修复 3 个确定性状态 Bug**
   - `archivist.ts` 动态传入当前 `volumeNumber`，修复第 2 卷及以后新建伏笔全部被示例误标为 `targetResolveVolume: 1` 的 Bug。
   - `state-merger.ts` 修复 `classifyTimeSlot` 对复合时段（如“上午至傍晚”）取起点而非终点的 Bug，避免误翻天；`inventoryRemove` 增加归一化/模糊子串匹配，防止旧道具删不掉。
   - `auditor.ts` 注入精简角色性别与身份名录，消除复盘时错用“他/她”的问题。

### 模块 A：文风自然度与反套路
1. **核心道具与剧情专词自动白名单**
   - `extractEntityWhitelist` 扩展为同时提取 `BookOutline` / `Foreshadowing` / `CanonicalFacts` / `inventory` 中的核心短专词（自动剔除括号注释并抽取短实体名），彻底消除对「红章放行单」「赔付结论」「调取证据通知书」等核心剧情词的误杀。
2. **新增「高频动作癖预算（`micro_tic_over_budget`）」与「跨全书收尾意象查重（`ending_motif_repeat`）」**
   - 在 `default-cliches.ts` 与 `style-linter.ts` 中新增中文冷面 AI 高频微动作词表（如「停了一下」「顿了一下」「看了一眼」「停了两秒」「扫了一眼」「没接话」「把手机」「折好」「塞进」等），按单章预算 + 跨章频率检测，精准打击模板化微动作。
   - 跨章检测除近 5 章外，额外维护最近 10 章的章末最后 180 字指纹查重，拦截类似 ch.16 与 ch.18 的“标签角翘起按平又弹回”微动作复刻。
3. **Writer / Critic / LineEditor 声线分化与去汇报体强化**
   - 在 `role-prompts.ts` 与 `writer.ts` 中明确强化：**潜台词/打断/生活毛边/情绪破绽**，禁止结案通稿式汇报对白；要求每章出场角色至少体现可辨识的声线颗粒差异。

---

## 第二期（模块 B）：节奏张力与情节反转引擎

1. **升级 L3 细纲模型（向后兼容旧数据）**
   - `ChapterBeatSchema` 新增可选字段：`obstacle`（阻力/反制）、`turn`（本拍意外转折/信息差揭露）、`subtext`（潜台词/人物隐含算计）。
   - `ChapterBeatsSchema` 新增可选字段：`chapterHook`（本章悬念或反转支点）、`forbiddenClosingMotifs`（避开的近期收尾空间与道具）。
2. **卷级情绪张弛波浪与桥段硬去重**
   - `outliner.ts` 显式分析近 5 章 `emotionalBeat` 序列，动态生成节奏配比指令（杜绝连续 3 章以上纯 `buildup` 闷压，强制穿插 `payoff` 反杀或 `breather` 人物温度戏）。
   - `ArcAuditReportSchema` 新增 `bannedConflictPatterns`（可选，向后兼容），审计发现同质桥段后持久化并自动硬注入后续 3–5 章 Outliner，打破“设门槛→被拒→找内线”死循环。
   - `closingScenePattern` 禁复读窗口从 3 章扩大到 6 章，结合章末意象关键词避免“折纸+看手机+塔吊红灯”反复出现。
3. **Outliner 强策划自检与局部 Critical 智能路由**
   - `Outliner` Prompt 强制核对时间线算术、道具当前归属与认知边界；`orchestrator.ts` 对 Critic 标出 `pass=false` 但结构完整、仅局部硬伤（`missingBeats` 为空且 `overallScore >= 55`，按问题清单推算的新分制）的草稿，允许走定向精修/快速局部修订策略，减少无谓的整章推倒重来。

---

## 第三期（模块 C）：长程记忆分层与硬事实一致性架构

1. **层级化角色记忆（向后兼容旧 `characters.json`）**
   - `CharacterStateSchema` 新增可选字段：`coreFacts`（永久锁定的硬背景/软肋/关系锚点，永不被 FIFO 挤出）、`archivedItems`（已移交/销毁/归档道具，不再污染活跃 Prompt）。
   - `state-merger.ts` 限制活跃 `inventory` 精炼化（规范去冗、超上限自动将“已交出/已丢弃/笔记类”归档或沉淀为线索，活跃随身物控制在精干规模）；`context-assembler.ts` 注入 `coreFacts`（全量）+ `knownFacts`（最近 12 条）。
   - 角色并档防重：在 `state-merger.ts` 中基于规范化姓名/别名/身份匹配防止同角色拆档，并支持 `Archivist` 补充修正 `gender` 与 `coreFactsAdd`。
2. **新增全书不可变硬事实账本（`state/canonical-facts.json`）**
   - 新增 `CanonicalFactSchema`（`id`, `category`: `timeline | number | rule | identity | item_custody | location`, `fact`, `sourceChapter`, `status`: `active | superseded`）。
   - `Archivist` 每章自动抽取/修订关键数字、日期时间戳、年龄学段、重要物证当前持有者写入账本；全量精炼注入 `Outliner`、`Writer`、`Critic`，从源头根治“时间算术矛盾、学段跳变、道具瞬移”。
3. **扩展 FTS5 历史检索到 Outliner & Critic**
   - `orchestrator.ts` 将历史检索结果同步注入 `Outliner`（基于卷纲简纲+相关伏笔关键词）与 `Critic`（基于细纲+出场角色），让策划和审校同样看得见 6 章前的原文细节。

---

## 第四期（模块 D-Core）：导演指令与人机共创核心能力

1. **分层导演指令账本（`state/director-notes.json`）**
   - 新增 `DirectorNoteSchema`：`id`, `scope`（`global | volume | chapter`）, `targetVolume?`, `targetChapter?`, `content`, `status`（`active | consumed | archived`）, `createdAt`。
   - 全链路注入 `Outliner → Writer → Critic → LineEditor`，并在章节提交后自动将对应的 `chapter` 级指令标记为 `consumed`。
2. **二段式共创（Outline-Gate）**
   - `StoryOrchestrator` 新增：
     - `planNextChapter()`（或 `runChapters({ outlineOnly: true })`）：只跑到 `OUTLINE` 阶段，落盘细纲并停在 `DRAFT` 前等待人类导演审阅/编辑；
     - 支持人类直接修改 `outlines/chapters/ch-XXX.json`（同时刷新 `.tmp` 缓存）后再继续 `DRAFT → CRITIC → POLISH → COMMIT`。
3. **单章导演批注返工 & 手改正文状态重同步**
   - `orchestrator.reviseCommittedChapter({ chapterNumber, instruction, mode: "polish" | "rewrite" })`：对已提交章节按导演意见做定点精修或局部重写，自动重跑 Linter/Critic、更新正文并重抽状态账本（若为最新章直接更新状态与快照；历史章更新正文、摘要与 FTS 索引）。
   - `orchestrator.resyncChapterState(chapterNumber)`：人工在编辑器修改完最新章正文后，可一键重跑 `Archivist` 同步角色/伏笔/硬事实/时间线/摘要，避免手改剧情导致账本漂移。

---

## 第五期（模块 D-Apps）：端到端打通 CLI + Server API + Web Studio

1. **CLI（`packages/cli`）**
   - 新增 `director` 子命令（`add` / `list` / `remove` 管理全局/分卷/单章导演指令）；
   - `run` 支持 `--outline-only`（先审细纲再写正文）与 `--note <text>`（临场注入单章导演指令）；
   - 新增 `revise <projectDir> --chapter <n> --note <text> [--mode polish|rewrite]` 与 `resync <projectDir> [--chapter <n>]`；
   - 新增 `facts <projectDir>` 查看全书硬事实账本。
2. **Server API（`apps/server`）**
   - `GET/POST/DELETE /api/novels/:slug/director-notes`（管理分层导演指令）；
   - `GET/PUT /api/novels/:slug/chapters/:num/beats`（查看/编辑待写或已写章节细纲）；
   - `POST /api/novels/:slug/plan`（二段式：仅生成下一章细纲）；
   - `POST /api/novels/:slug/chapters/:num/revise`（按导演批注定点精修/重写单章，走 SSE 任务流）；
   - `POST /api/novels/:slug/chapters/:num/resync`（手改正文后重同步状态账本）；
   - `GET/PUT /api/novels/:slug/facts`（查看/维护全书硬事实账本）；
   - `POST /api/novels/:slug/run` 支持 `outlineOnly` 与一次性 `directorNote`。
3. **Web Studio（`apps/web`）**
   - **创作台（Run Tab）**：集成「导演指令面板（全局/分卷/单章）」与「二段式共创（先生成细纲 → 可视化微调细纲/节拍/反转 → 确认起草正文）」；
   - **阅读器（Reader Tab）**：增加「导演批注返工（输入一句话意见，定点精修或重写本章）」与手动保存后的「同步记忆账本」按钮；
   - **记忆台（Memory Tab）**：新增「全书硬事实账本」视图，支持展示与管理 `coreFacts`、精简 `inventory` 与 `canonicalFacts`。

---

## 验证计划与演进里程碑

1. **v0.4（已完成）**：上述五期文风去 AI 腔、情绪波浪、分层角色档案、不可变硬事实账本与导演共创闭环全部落地并通过《雾港暗账》30 章实测。
2. **v0.5–v0.6（已完成）**：
   - 多厂商模型与 API 密钥可视化中心、AI 封面与章节插画工作室（自动嵌入 EPUB 3）、精修前后逐段/逐字 LCS Diff 视图；
   - 双引擎语音听书（AI 神经语音 CosyVoice2 / Qwen3-TTS / OpenAI / 本地 Kokoro + 系统语音优化）、跨端阅读进度记忆、智能文件夹导入与可切换本地书库、macOS/Windows/PWA 自动更新；
   - 三步新建向导（多类别大纲头脑风暴与内联微调）、3 档叙事节奏模式（`engaging_plot` / `high_payoff` / `literary_suspense`）与 Critic 6 维评分（含叙事清晰度与章间硬衔接）。
3. **v0.7（已完成）**：
   - 500–2000 章百万字级四层滚动篇章规划（`Saga → Volume → Chapter → Beat`）、大篇章自动压缩大事纪（`SagaSummary`）、随卷演进的活世界与势力版图账本（`WorldLedger`）、永驻铁律（`pinned`）硬事实、角色活跃/休眠/退场生命周期与分层快照保留策略。
4. **v0.7.1（已完成）**：
   - **安全与宿主边界加固**：默认仅绑定 `127.0.0.1` + 局域网动态开关与二维码/6 位 PIN 配对鉴权（`HttpOnly; SameSite=Strict`）、`Host`/`Origin`/`Sec-Fetch-Site` 防护、宿主机敏感目录拦截与桌面端原生弹窗授权、防未信任域名密钥外带、生图/语音二次下载防 SSRF 与魔数校验、桌面更新包 SHA-512 与 Bundle 签名校验；
   - **引擎、检索与前端稳态修复**：跨卷全量快照与孤儿卷纲清理、`COMMIT` 阶段崩溃幂等续跑、扩容自动解锁终局收官态、SQLite FTS5 二字中文词组混合召回、内联 `<think>` 剥离与多模型网关兼容、两段式 `AbortSignal` 任务中断、AI 听书/阅读器/关系图谱/PWA Service Worker 竞态修复，以及 CI 发版版本号与 Git Tag 一致性门禁（`scripts/verify-versions.mjs`）。
5. **v0.8.0（已完成）**：
   - **架构模块化重构**：拆分服务端路由、核心编排辅助/分卷规划/返工服务、以及书架向导与阅读器子组件，提升长周期可维护性；
   - **PWA 真离线追更与重连同步**：IndexedDB 离线书库与分批增量拉取（`/offline-bundle`）、离线书架/多章正文/本地搜索、离线进度入队并在重连局域网后自动回传电脑宿主；
   - **样章文风克隆、多角色分声线 AI 听书与 0-Token Eval**：支持上传样章提炼抽象文风指纹并全流水线注入、按旁白/角色自动切分与分声线播讲（含角色配音面板）、以及 `npm run eval` / CLI `eval` / API `/eval` 自动化质量回归评估；
   - **正文实时流式生成与阅读器划词局部精修**：打通 `Writer`/`LineEditor` 真流式 SSE 输出与创作台「实时写作直播」稿纸预览（自动隐藏 `<think>` 且不污染里程碑日志），阅读器支持划词浮窗与段落快捷 AI 局部精修并一键原位替换留存 Diff。
6. **v0.9.0（已完成）**：
   - **三档全链路叙事模式解耦**：`high_payoff`（网文爽文）、`engaging_plot`（精品剧情）、`literary_suspense`（悬疑质感）全栈驱动提案、架构师、细纲、执笔、`StyleLinter`（新增 `sensory_wall` 景物墙检测与直白利害算账豁免）、`Critic`（爽文模式硬性剥离 `missing_sensory_anchor`、重锤伪爽点）与 `LineEditor`（新增欠字数稿精修豁免守卫与 `outliner.maxTokens=8192`）；
   - **来龙去脉落地与反谜语人盲测**：L3 细纲新增 `contextGrounding`，上下文组装严格区分「后台设定」与「读者已知」，禁用“光点/细线/岔线”抽象符号黑话，`Critic` 引入 `unexplained_jump` 与 `clarityScore < 75` 纯读者盲测返工守卫；
   - **老书一键重塑文风手册 & 全端品牌图标**：新增 `POST /api/novels/:slug/style/reshape-guide` 与控制台/设定页一键重塑交互；更新 macOS `.icns`、Windows `.ico` 及 Web/PWA 全套墨工坊品牌图标。
7. **v0.10.0（已完成）**：
   - **代码级硬数值账本与 0-Token 算术校验（`NumericLedger`）**：`WorldLedger` 引入结构化资源与守恒池（`max = occupied + current`），L3 细纲前置校验 `plannedLedgerDeltas`，TypeScript 确定性推算章前/章后唯一合法数值真值，`StyleLinter` 新增 `ledger_math_mismatch`（`HARD_FAIL`）与 `LineEditor` 防算术退化守门；
   - **破局机制冷却锁与反派超限清算门禁**：细纲 Zod 门禁落地 8 类 `ResolutionType` 近 4 章滑动冷却锁（含历史摘要推断与防贴牌复读检测，支持单章 `DirectorNote` 显式覆写）及反派生命周期状态机（`active → must_retire → retired`），并与 `ArcAuditor` 联动预警；
   - **记忆卫生治理、卷章硬对齐与卷末即时归档**：自动剥离 `coreFacts` 临时余额快照、分流非实体账目/情报至 `knownFacts`、归一化随身道具去重、同指标 `number` 硬事实自动新替旧、短期 `timeline` 硬事实自动到期 `expired`；`Architect` 强制对齐各卷 `chapterRange`，卷末章 `COMMIT` 当场归档 `VolumeSummary` 并写入快照。
8. **v0.11.0（已完成）**：
   - **作家态势总览、物品归属总表与逐章势力提取**：`Archivist` 与 `state-merger` 新增每章增量 `worldUpdates`，前端落地一屏式「作家态势总览」（支持复制/导出 Markdown 简报与跨角色物品登记/转移/归档），补齐人物、势力/地域/数值资源槽、伏笔与时间线的全面可编辑能力；
   - **透明 AI 上下文工作台（`ContextComposer`）**：拆分展示「已有内容」与「接下来剧情」及估算 Token 占比，支持模块开关与实体/历史章回三态置顶/排除并持久化至 `state/context-pin.json`，真实驱动 `Outliner / Writer / Critic / Co-Writer`；
   - **已有正文一键汇总建档与作家双栏写作台**：新增 `ingestExistingChapters` 批量增量提取任务（`POST /ingest-state`），支持直接新建手写章节（`POST /chapters`）、编辑区右侧实时态势速查栏与 AI 带上下文续写（`POST /chapters/:num/continue`）；
   - **可编辑前情脉络时间轴与 0-Token 一致性冲突体检**：支持作家直接修订每章客观前情摘要与章末现场锚点（`PUT /summaries/:num`），并新增 0-Token 一致性冲突体检（`POST /chapters/:num/consistency-check`）实时检测已故角色出场、已归档道具误用、持有人错位、覆灭势力误动与数值守恒冲突。
9. **v0.11.1（已完成）**：
   - **全链路 Prompt 去账本诱导与题材中性化**：清理核心提示词与上下文模板中的“账本/记账/旧测试书样本”等隐性诱导词，移除单一题材偏好示例并隐藏未使用的 `plannedLedgerDeltas` 提示，防止异界/玄幻/都市等不同题材在生成时滑向同类模板腔。
10. **v0.11.2（已完成）**：
   - **全栈 Prompt 去交易腔 & 防回退回归断言**：将全部 8 个角色 System Prompt 中的“具体利益 / 输赢赌注 / 利害权衡 / 实质筹码”等交易化诱导词替换为中性叙事表达，并建立防回退正则测试守卫；
   - **三档全局默认模型路由与开写前 30 秒核对卡**：将正文执笔 / AI 续写（`Writer`）从 `Fast` 档位独立拆分（向后兼容旧 2 档配置），放宽 `engaging_plot` 纯旁白连续段数/字数阈值（`6→10` 段、`800→1200` 字）并清理都市残留微动作词，同时在新书 0 章状态新增「开写前 30 秒核对卡」方便快速校对《文风手册》与初始核心人设。
11. **v0.12.0（已完成）**：
   - **AI 原生三栏小说 IDE（Phase 1–3）**：
     - **三栏写作工作区与多标签文档**：左栏升级为项目文档树（`world.md`、`style-guide.md`、单章细纲 + 卷章目录），中栏支持多标签切换正文与设定文档及可折叠底部 **0-Token 合并诊断栏**（`StyleLinter` + 一致性冲突），右栏整合为 `AI 对话 | 实时态势` 常驻副驾驶面板（`⌘J / Ctrl+J` 切换，窄屏提供右下角悬浮入口）；
     - **流式 Tool Calling AI 副驾驶与全提案审批回滚**：扩展 LLM 网关支持 OpenAI 兼容 `tools` / `delta.tool_calls` 分片聚合与不支持工具调用节点平滑降级，提供 `Ask / Edit / Agent` 三模式、`@` 实体/章节上下文提及、6 只读查书工具 + 4 审批写工具；全部修改经红绿 Diff 提案审批并自动保存 `ChatCheckpoint`（支持多 Hunk 部分勾选与一键撤销）；
     - **CodeMirror 6 内核与行内 Copilot 体验**：升级正文编辑为 CodeMirror 6，提供 `P1..Pn` 段落号槽、中文 IME 保护、650ms 防抖 0-Token 实时波浪线与悬停「AI 修复」、正文内 Inline Diff 逐块审批、`⌘K` 光标行内改写、`Alt+\` / `Tab` 灰色续写（Ghost Text）及对话框 `/` 斜杠命令联动 7-Agent 流水线。
12. **v0.12.1（已完成）**：
   - **彻底清理 Architect / 工具描述与全栈 UI 残留诱导术语**：将 Architect 开书 Schema 字段 `initialWorldLedger` 升级为中性的 `initialWorldState`（后端向后兼容旧键），清理提案/分卷指令及全部 IDE Agent 工具描述中的账本/账目/代价/清算措辞并纳入防回退单测；全栈前端/服务端/CLI 文案统一升级为贴合作家直觉的术语（`设定与档案`、`活世界与势力格局`、`核心数值资源状态`、`硬事实档案`、`伏笔追踪`、`设定冲突`）。
13. **v0.13.0（已完成）**：
   - **架构模块化重构**：拆分 `orchestrator.ts`、`chat-tools.ts`、`ReaderView.tsx`、`IdeChatPanel.tsx`、`ModelSettingsModal.tsx`、`RunConsoleView.tsx` 与 `NovelCodeMirrorEditor.tsx` 职责边界，降低超大文件维护复杂度；
   - **Novel IDE Phase 4 专业写作体验**：新增 CodeMirror 6 章内查找与批量替换（`⌘F / ⌘H`）、双栏分屏对照、专注写作模式（`⌘⇧F`）、左右栏拖拽调宽与持久化、未保存草稿 `beforeunload` 保护，以及支持多章批量审批与原子检查点回滚的 `propose_multi_chapter_edit` 跨章联动改稿工具；
   - **出版与网文投稿导出（`.docx` + `webnovel`）**：纯 Node 零依赖 OOXML `.docx` 生成器（中文宋体、首行缩进、分卷分页、XML 安全转义与 Markdown 清理）及网文投稿 TXT 排版，打通 Core / CLI / Server / Web 阅读器目录一键导出；
   - **可视化分卷剧情板、伏笔生命周期时间轴与 Eval 2.0**：扩展 0-Token `evaluateNovelRepository` 增加角色对白声线区分度评分（0–100）、单角声线画像与全书戏份出场分布分析，并在「设定与档案」落地「剧情板与伏笔轴」一站式可视化视图。
14. **v0.13.1（已完成）**：
   - **结构化输出稳定性与门禁修复热修**：修复 `Outliner` 超限反派退场门禁的正则漏词与背景提及误杀并输出精准定位报错；在 `generateStructured` 新增 `null` 可选字段自动清洗与**语法/语义分流修复（Hybrid Repair）**（纯语法错走轻量修复，语义门禁错复用原始上下文前缀缓存且不堆叠历史草稿）；同步加固 `Archivist / Outliner / Critic / StyleReference` Schema 容错与自动裁剪，显著降低长连载中因格式边界导致的任务中断。
15. **v0.14.0（已完成）**：
   - **工作台纸墨 UI/UX 全面改版**：新增纸墨主题全栈联动、书架搜索与筛选、单行阅读器工具栏、快捷键速查与分组档案导航；
   - **普适写作质量提升四阶段引擎（Core Phase 1–4）**：
     - **阶段一**：L3 细纲新增可选镜头权重（`brief / normal / spotlight`）、情绪流向（`emotionalArc`）、主线呼应（`premiseEcho`）与 6 类钩子风味（`hookType`）弹性引导；Outliner 减微操、Writer 邻近卷纲与硬事实上下文减负，StyleLinter 同步适配节拍权重；
     - **阶段二**：Critic 新增跨题材普适追读拉力评分（`hookPullScore`）与 4 类追读升华信号（`weak_opening_hook / flat_spotlight / missing_emotional_pulse / weak_chapter_hook`），LineEditor 明确区分删病灶与 `[追读升华]` 并自适应放宽安全扩写上限至 `22%`；
     - **阶段三**：新增确定性关键章分级器（`chapter-tier.ts`）、Outliner 前缀缓存复用双案低成本构思竞优（失败静默降级）及 `models.writerKeyChapter` 关键章专属高阶模型路由（配合 `style.craft` 策略控制）；
     - **阶段四**：新增动态「读者核心期待清单（`readerPromises`）」生命周期引擎与确定性逾期停滞体检，由 Archivist 零新增调用维护并联动 Outliner 与 ArcAuditor 防长篇原地打转；
   - **全栈 Server API & Web Studio UI 可视化接入**：控制台「写作质量增强」策略条、多模型路由「★ Writer（关键章专属）」槽位、二段式细纲镜头权重与情绪流向编辑、阅读器质检抽屉与数据分析追读拉力展示，以及活世界/态势总览读者核心期待清单完整增删改与逾期预警，并补齐服务端集成测试与 Playwright E2E 覆盖。
16. **v0.15.0（已完成）**：
   - **确定性创作底座、分级自动驾驶（L2/L3/L4）与核心提示词瘦身**：按卷物理剥离未解锁远期剧透并保持卷内跨角色静态前缀字节一致；新增 `chapterContract` 章间状态契约、显式改道交接与正文 0-Token 量化交付硬验收；打通 L2（每章拍板）/ L3（关键章拍板）/ L4（全自动巡航）分级自动驾驶，精简 8,700+ 字符冗余防守提示词。
17. **v0.15.1（已完成）**：
   - **编辑器防丢稿、中文 IME 保护与服务端并发安全**：全栈接入中文输入法组合态防误触、视图切换未保存拦截与 `localStorage` 草稿崩溃自动恢复；服务端引入小说级/会话级互斥锁、实体级增量记忆提案合并、`beforeText` 段落位移重定位与无中断局域网监听热切换回滚控制器；
   - **双态一致性门禁、多模型流式兼容与千章级分包性能**：修复章前物品/历史快照与章后数值账本双态校验、泛化中文大数与口语简写、支持 `reasoning_content` 工具循环回传与 400 参数自适应降级；前端通过路由/CodeMirror/重弹窗懒加载与 `useSyncExternalStore` 流式状态隔离将首屏入口包从 `1,269 kB` 压缩至 `284 kB`（零体积告警）；后端实现摘要 `mtime` 缓存、LRU 持久化 SQLite FTS5 连接、有界短词召回、`IDBCursor` 流式离线搜索与异步非阻塞 ZIP/EPUB/DOCX 压缩；
   - **桌面更新校验、局域网纵深防御与 CLI 对齐**：收紧 `.app` 内部符号链接与 `codesign` 深度签名校验、`.part` 原子下载、跨平台 `latest*.yml` SHA-512 校验与 GitHub Release 草稿原子发布；服务端补齐 `Content-Security-Policy`、开放重定向净化、IPv4-mapped IPv6 / DNS 重绑定 SSRF 拦截、悬空符号链接 `realpath` 校验、按 IP 配对限流与局域网写权限隔离；同步对齐 CLI `--autonomy / --proposal / --api-key-env`、两段式 `Ctrl+C` 安全暂停及全仓 14 处统一版本号门禁。
18. **v0.16.0（已完成）**：
   - **纸墨设计系统规范与 Phase 1 视觉/布局止血（#73 / #74）**：沉淀 `design-system/story-forge/` 主规范与三大页面规范文档；修复暗黑/护眼动态透明玻璃背景失效、黑底黑字与 31 处 `bg-amber-600 text-white` 对比度不足问题；右侧合并为「`AI 对话 | 实时态势 | 审校`」三合一面板并消除嵌套边栏、编辑态顶栏吸顶保存、修复分屏对照与听书条碰撞、对齐 Electron 窗口纸墨底色；
   - **Phase 2 全局三主题联动与工作流去冗（#75）**：三主题 CSS Token 穿透书架及全部 4 个工作台视图（清晰命名为 `阅读写作 / 自动创作 / 蓝本大纲 / 记忆档案`），书架新增主题一键切换、卡片语义化与「继续创作」快捷入口，精简 0 章引导卡并补齐 `⌘S` 保存与骨架屏；
   - **Phase 3 无障碍弹窗统一、应用内反馈与图表/图谱无障碍（#76）**：全站 12 个独立弹窗与内联确认框统一接入 `<ModalShell>`（焦点陷阱、IME 安全 `Esc`、焦点归还与三主题适配）；新增 `FeedbackHost` 与 `appFeedback` 替换全部 10 处 `window.confirm` 与 3 处 `alert`；质量折线图与人物关系图全面接入 `--sf-*` 主题变量、多通道线型编码与键盘聚焦交互，并补齐 10 项 Design System 静态守卫与 Playwright E2E 回归。
19. **v0.16.1（已完成）**：
   - **Windows NTFS SQLite WAL 句柄安全释放与双平台 CI 门禁（#78）**：新增 `closeAllNovelRepositories(dirPrefix?)` 与 `30s` `unref()` 空闲自动释放定时器，修复 Windows 下删除小说、覆盖导入文件夹及测试目录清理触发的 `EBUSY` 文件锁冲突；在 CI 中新增并行 `test-windows`（`windows-latest`）作业确保全量单测跨平台稳定通过。
20. **v0.17.0（已完成）**：
   - **Critic 评分校准（#81）**：正式分由代码按问题清单推算，严重错误扣分高于轻微问题；综合分改为 Critic 总分 80% + 文风检查 20%。新旧日志中的分数不可直接比较。
   - **起草前细纲矛盾检查（#81）**：Outliner 声明可计数道具的流转表并由代码核对总数，再检查位置、时间与认知边界；修正后仍存疑的发出警告并提示 Writer。
   - **精修后矛盾检查（#81）**：自动流程中对比 LineEditor 改稿前后两版，只退回引入新矛盾的段落；单次调用有输出硬上限，查不完时保留精修稿并提醒人工核对。两项检查会增加每章费用。
   - **Critic 输出兼容（#81）**：接受混用的建议字段名，减少一次付费格式修复。
21. **v0.18.0（已完成，#83）**：
   - **边写边选**：新增一种写法，每章先挑走向、再挑稿，归档前核对事实；大纲只定远处，人物随剧情变化。可在新建向导和自动创作页切换，命令行用 `pick`。默认仍是原写法。
   - **界面跟随写法**：选了边写边选的书，自动创作页只显示挑走向、写稿、挑稿、对账、归档，待挑内容排在最上面；大纲页只列结局和各卷的目标、高潮、转折；人物档案显示此刻心里和经历的变化；态势总览显示道具台账；审校页显示选了第几稿和本章约定。原写法的界面不变。
   - **道具台账**：可数道具存成数据，由代码逐章对账。
   - **移除精修后矛盾检查**：实测 3 次均在输出上限内查不完。
   - **误拦修复**：日常词不再被当成剧透词；“烙印未变”不再被判为矛盾；细纲超过 6 拍时让模型合并，不再直接失败。
22. **v0.18.1（已完成，#85）**：
   - **边写边选新增定稿**：对账后显示结果和全文，作者可以手改或让 AI 精修选中的段落，确认后才归档；没查出矛盾也会明确说明。
   - **同步记忆档案修复**：边写边选的书同步最新一章时，不再丢掉人物的此刻心里和经历的变化。
23. **v0.18.2（已完成，#87）**：
   - **删除最后几章**：阅读写作的目录里可以从最后一章往前删，中间的章节不能单独删；人物、物品、伏笔和大纲一起退回。删除和快照回滚前都会自动备份（保留最近 5 次），写出新章节之前可以恢复。命令行用 `rollback --undo`。
24. **v0.18.3（已完成，#89）**：
   - **统一为边写边选边检查工作流**：移除旧版一键全自动生成入口，顶部标签统一为「章节创作」，保留「每次写几稿（2–5 稿）」与关键章执笔路由配置，并向后兼容旧书配置文件。
   - **全流程退回上一步**：定稿、对账与挑稿阶段均支持一键退回到「挑稿」或「挑走向」（保留已生成的候选稿、走向与上次选择，零重复消耗 Token）；定稿存在未保存改动时自动二次确认防误丢。
   - **定稿主动重新对账与归档对账加固**：定稿页新增「保存并重新对账」，支持精修中途主动跑一次对账并继续打磨；修改正文后直接定稿归档也会自动重跑完整对账，遇对账异常警告时暂停在定稿页而非静默归档。
   - **定稿右侧 AI 多轮对话精修**：定稿页升级为左正文 + 右「AI 对话精修」双栏，支持整章多轮讨论或划词聚焦修改、段落级红绿 Diff 预览、逐处勾选应用与撤销栈（基于结构化 JSON 输出，跨模型稳定工作）。
   - **带关键信息的定向重写**：重写新稿与换一批走向均支持填写具体要求（如人物反应、气氛、必须出现的细节），高优先级注入生成提示词并自动轮换切入角度；命令行 `pick` 同步支持 `--back-drafts` / `--back-directions` / `--recheck` / `--guide`。
25. **v0.18.4（已完成，#91）**：
   - **清除边写边选全链路提示词中的“账本味”与物品盘点清单偏置**：清理建书阶段（Proposal / Architect）的「行业博弈 / 核心运行规则 / 日常杂物清单」隐性诱导，限定角色初始 `inventory` 仅记 1–3 件剧情要紧物；`direction-planner` 接入世界氛围与叙事模式并扩展动作/冒险类冲突标签；`frame-planner` 禁止把人物随身物品清单照抄进 `facts` 并去除系统日志句式；
   - **候选稿执笔工艺升级与防照抄约束**：`candidate-writer` 接入 `styleGuide`、`styleReference`、`narrativeMode` 与 `pov` 视角指引，明确要求示范台词仅作语感参考严禁原句照抄、随身物件仅作防矛盾参考不必硬写；
   - **清除 LLM 侧“账本”词回流并补齐回归守卫**：将 `fact-checker` 送入复核/修稿模型的 `"账本里没有..."` 替换为中性档案表述，并将 `v0.18.x` 边写边选全部核心节点纳入自动化防偏置回归测试。
26. **v0.19.0（已完成，#93）**：
   - **写手照细纲和大纲写**：每章在走向之后新增「定细纲」，作者确认或修改后才写稿；走向、细纲、写稿读同一段大纲，每章都要推进本卷目标、朝结局走。
   - **影响情节的只有大纲和细纲**：叙事模式只保留文字质地，不再决定冲突、爽点和节奏；开新卷不再改写结局和主角线。
   - **删除旧的自动流程**：移除旧的细纲、写稿、评审、精修、周期校准各环节，以及细纲双案、自动驾驶分级和 `--autonomy`、`--outline-only` 参数；修改已归档章节改用新流程的写法。旧书兼容代码（周期校准报告、旧评审分数及其页面展示）一并删除，每章只保留文字检查得分。
