# Story Forge · 墨工坊 (`my_gen_story`)

本地优先、核壳分离（`CLI → 本地 Server + Web/PWA → Electron 桌面端`）的**中文中长篇小说创作与人机共创 Agent**，基于 TypeScript + DeepSeek（兼容多模型路由）构建。

设计文档与演进记录：
- [01-research-and-architecture.md](./docs/01-research-and-architecture.md)（总体架构与跨端演进）
- [02-anti-repetition-and-style.md](./docs/02-anti-repetition-and-style.md)（反重复、去啰嗦与保人味双向设计）
- [03-schemas-and-prompts.md](./docs/03-schemas-and-prompts.md)（Zod Schema 与 DeepSeek 前缀缓存规范）
- [04-quality-optimization-roadmap.md](./docs/04-quality-optimization-roadmap.md)（v0.4–v0.16.0 确定性创作底座、分级自动驾驶、写作质量四阶段引擎、超长篇架构、AI 原生小说 IDE、性能安全加固与纸墨设计系统升级演进记录）
- [design-system/story-forge/MASTER.md](./design-system/story-forge/MASTER.md)（墨工坊 UI/UX 设计系统主规范与书架 / 阅读器 IDE / 工作台页面规范）

---

## 核心能力（v0.16.0）

- **墨工坊纸墨设计系统、全局三主题联动、统一无障碍弹窗与数据图谱无障碍升级（v0.16.0 UI/UX 全面打磨）**：
  - **官方 UI/UX 设计规范沉淀（#73）**：沉淀覆盖纸白 / 护眼米黄 / 夜间暗黑三主题 Token 矩阵、WCAG 2.2 AA 对比度标准、排版密度、组件交互规范与书架 / 阅读器 IDE / 工作台子页规范的完整设计文档（`design-system/story-forge/`）。
  - **三主题对比度止血与 IDE 空间收拢（#74）**：修复暗黑/护眼模式动态透明玻璃背景失效与黑底黑字问题，统一全站主行动按钮至 WCAG AA 对比度；右侧合并为「`AI 对话 | 实时态势 | 审校`」三合一面板并消除嵌套边栏、编辑态顶栏吸顶保存按钮、修复分屏对照吸顶与听书条重叠，对齐 Electron 桌面端窗口纸墨底色。
  - **全站三主题穿透与核心流程精简（#75）**：三主题 Token 全局穿透书架与全部 4 个工作台标签页（重构清晰命名为 `阅读写作 / 自动创作 / 蓝本大纲 / 记忆档案`），书架新增一键换肤按钮、去重无封面卡片标题并增设「继续创作」直达入口；合并 0 章引导卡、补齐 `⌘S` 保存与骨架屏加载体验。
  - **统一无障碍 `ModalShell`、应用内主题反馈与图表键盘化（#76）**：全站 12 个独立弹窗及内联确认框统一接入 `ModalShell`（`role="dialog"` / `aria-modal="true"` / `Tab` 焦点陷阱 / IME 安全 `Esc` 关闭与焦点归还）；以三主题应用内确认框与 `aria-live` Toast 彻底替换全部浏览器原生 `window.confirm` 与 `alert`；质量折线图新增多通道线型编码与键盘跳章，人物关系图支持节点键盘聚焦切换与三主题变量适配。

- **全栈防丢稿并发锁、多模型流式兼容、首屏分包压缩 78% 与纵深安全加固（v0.15.1 稳定性、性能与安全升级）**：
  - **编辑器草稿零丢失与中文 IME 保护（#66）**：全栈补齐中文拼音组合态 `Enter` 防误触与 macOS `Option + ←/→` 快捷键保护；接入 `500ms` 防抖 `localStorage` 本地草稿自动暂存与崩溃恢复横幅，统一拦截未保存切页与 PWA 更新强刷，并修复移动端项目文档抽屉与夜间主题对比度。
  - **小说级并发互斥锁、增量提案合并与局域网零断连重绑（#67）**：引入小说级与会话级异步互斥锁（`createKeyedAsyncMutex`），防止后台流水线与 AI 对话改稿互踩；记忆提案升级为实体级增量 Patch，正文 Hunk 支持 `beforeText` 段落位移重定位与单章 `wordCount` 同步；`PUT /api/network/lan` 失败自动回滚回 `127.0.0.1` 监听，杜绝服务失联。
  - **双态一致性校验、中文大数泛化与多模型推理流兼容（#68）**：`ConsistencyChecker` 精确分离章前物品/历史快照与章后数值账本（`ledgerAfterResources`），泛化 `亿` 与口语简写（`一百五`、`两万五`）及 `1–99` 契约对账，对齐润色阶段硬门禁；网关完整支持 `reasoning_content` 工具链回传、流式 `<think>` 过滤、`Retry-After` 退避与 400 参数自适应降级。
  - **首屏入口包缩减 78% 与千章级存储/导出加速（#69）**：按需懒加载重视图与 CodeMirror 将首屏入口包从 `1,269 kB` 降至 `284 kB`（gzip `76 kB`），`useSyncExternalStore` 隔离 30–60Hz 流式 Token 渲染；升级 LRU 持久化 SQLite FTS5 连接与事务索引、IndexedDB 游标检索及异步线程池 ZIP/EPUB/DOCX 打包。
  - **桌面更新完整性、局域网纵深防御与 CLI 全栈对齐（#70 / #71）**：收紧 macOS 自更新 `.app` 符号链接边界与 `codesign --deep --strict` 验签，补齐回退安装包 SHA-512 校验与 GitHub Release 原子发布；服务端统一 SSRF + DNS Rebinding 拦截、悬空软链越界防护、CSP 安全头、局域网 PIN 15 分钟轮换 + 防爆破限流及本机破坏性接口限权；CLI 对齐 `--autonomy / --proposal / --api-key-env`、两段式 `Ctrl+C` 优雅暂停并统一全仓 14 处版本号门禁。

- **确定性创作底座、分级自动驾驶（L2/L3/L4）与核心提示词大瘦身（v0.15.0 架构跃迁）**：
  - **物理信息隔离与远期剧透硬门禁（#62）**：`buildStaticSystemPrefix` 为 Outliner / Writer / Critic / CoWriter 按卷物理剥离 `endingAnchor`、后续卷高潮/转折及 `world.md` 中后期终局真相段（同时保持卷内跨角色静态前缀字节一致，零损 DeepSeek 前缀缓存）；自动抽取未解锁远期揭示词，在 Outliner Zod 硬门禁与 Critic 0-Token 预检中硬拦截提前泄题。
  - **章间状态契约、显式改道交接与正文 0-Token 交付硬验收（#62 / #64）**：`ChapterBeats` 新增可选 `chapterContract`（收尾位置、交接状态与必达交付物），默认 `aligned` 模式拦截与下章驻地前提冲突的隐式离场及因果规则自相矛盾；确需反转提前跳地点时可显式声明 `replan_next_sketch` 通知下一章顺势改道；正文草稿接入 0-Token 标题/交付物量化对账与 Critic 硬验收兜底，即便 Critic 误放行仍代码级强制触发定向重写。
  - **分级自动驾驶模式 L2 / L3 / L4 全链路贯通（#62）**：支持 **L2 精雕导演（每章审细纲）**、**L3 关键章导演（默认推荐：开篇/里程碑/卷高潮停在细纲拍板，普通章自动连跑）** 与 **L4 全自动巡航**，完整打通 Core、CLI `--autonomy L2|L3|L4`、Server API 与 Web 控制台策略条。
  - **核心提示词去冗瘦身（#63）**：净精简 8,700+ 字符重复防守型说教，将 `WRITER_SYSTEM_PROMPT` 转为写作优先并彻底去重 System/Role 叙事模式指令，实测输入 Token 再降 ~10%、初稿 Linter 均分跃升至 95+。

- **创作护栏加固、写作优先 AI 上下文提纯与超长篇 O(1) 封顶（v0.14.2 核心引擎升级）**：
  - **Outliner 卷纲战果底线、后续里程碑禁越界与标题数量自检**：双案比稿（Bake-off）与 L3 细纲策划均守住本章核心战果/道具获取并封锁远期里程碑大敌抢跑，同时自动拦截章节标题量化表述与细纲实际计数矛盾。
  - **LineEditor 防单一替换复读与二轮轻清理**：防机械全量替换成另一单一高频词，当精修后残余多处复读或新引入复读未提分时自动执行一轮轻量去复读微调；同步强化带数量随身物（如「三道轮回烙印 → 四道轮回烙印」）原地覆写与账本自动回写，及 Architect 初始角色卡防剧透清洗。
  - **写作优先上下文提纯与 500–2000 章 O(1) 金字塔封顶**：核心 Agent 统一移出半静态 `volumeMsg` 中的动态 `worldLedger` 稳住前缀缓存并消除资源双份注入；Outliner/Critic/Writer 按职责启用卷纲局部滑窗与配角轻卡，对超长总纲/篇章大事纪/资源账本实施金字塔封顶，硬事实与伏笔召回支持实体精确加权，并把 0-Token 一致性预检线索喂给 Critic 精准抓错。

- **历史章节时序一致性防穿帮 & 全局即时图标悬停提示（v0.14.1 体验与精度修复）**：
  - **历史章节 0-Token 冲突体检按章前快照校验**：对早于最新进度的历史章节运行一致性体检时，自动加载章前快照并结合人物 `statusChangedAtChapter` / `lastAppearedChapter` 时序守卫，彻底杜绝后续章节才死亡/失踪/归档的设定倒灌到早期章节误报冲突。
  - **全局即时图标悬停中文气泡**：新增 `GlobalTooltipLayer`（160ms 即时响应、自动避让视口边缘并兼容 `aria-label` 兜底），补全书架、阅读器工具栏与各弹窗中全部纯图标按钮的中文名称提示，并加入静态守卫单测与 E2E 校验防回退。

- **普适写作质量提升四阶段引擎 & 纸墨工作台重构（v0.14.0 新增）**：
  - **阶段一 · 节奏变速与 Writer 减负**：L3 细纲新增可选节拍镜头权重（`brief` 快切过渡 / `normal` 常规展开 / `spotlight` 重点特写）、情绪流向（`emotionalArc`）、主线母题自然呼应（`premiseEcho`）与 6 类钩子风味（`hookType`）弹性引导；Outliner 收窄微操把呼吸感还给正文，Writer 上下文按 `±1` 章邻近卷纲窗口与 18 条精炼硬事实去拥挤，StyleLinter 同步适配权重防误判 `dry_summary_pacing`。
  - **阶段二 · 普适追读拉力（`hookPullScore`）与局部追读升华**：Critic 新增跨题材追读拉力评分与 4 类升华信号（开篇抓力 / 焦点写透 / 情绪脉冲 / 章末翻页欲），以克制门槛避免无谓整章打回；LineEditor 明确区分删病灶与 `[追读升华]` 并自适应放宽安全扩写上限至 `22%`。
  - **阶段三 · 低成本双案竞优 & 关键章模型分级路由**：内置确定性章节分级器（自动识别黄金开篇 1–3 章、分卷里程碑与卷高潮收官章），支持 Outliner 复用前缀缓存做单次双案构思竞优（异常静默降级）及 `models.writerKeyChapter` 关键章专属高阶模型路由（默认 `explicit_route` 零意外开销）。
  - **阶段四 · 动态「读者核心期待清单（`readerPromises`）」与防原地打转**：在 `WorldLedger` 内置随原子快照回滚的动态读者期待追踪，由 Archivist 零新增调用维护并联动 Outliner 与 ArcAuditor 逾期停滞体检，防止长篇在中后期原地拉扯。
  - **全栈 UI 可视化 & 纸墨联动体验升级**：工作台升级纸墨主题全栈联动、书架筛选、单行阅读器工具栏与分组档案侧栏；上述 4 阶段全部新能力完整接入创作台策略条、多模型路由关键章专属槽位、细纲编辑器镜头权重、阅读器质检与数据分析追读拉力曲线、以及活世界/态势总览读者核心期待清单面板。

- **出版级导出、可视化剧情板与 Eval 2.0（v0.13.0 新增）**：
  - **纯 Node 零依赖 Word（`.docx`）与网文平台投稿导出（`webnovel`）**：支持一键导出符合中文出版排版的 OOXML `.docx` 手稿（宋体、首行缩进、封面简介、分卷/分章分页与 Markdown 清理）及符合起点/番茄/晋江规范的投稿 TXT（中文弯引号配对、全角首行缩进 `　　`），全链路覆盖 CLI、服务端与阅读器目录（`EPUB / DOCX / 投稿 / MD`）。
  - **可视化分卷剧情板与伏笔生命周期时间轴**：「设定与档案」新增「剧情板与伏笔轴」视图，按卷卡片化展示各章情绪节奏（支持按 `buildup / payoff / reversal / breather / climax_closure` 筛选）、关键事件、未决线索并一键跳入阅读器；横向时间轴直观呈现每条伏笔从埋设到回收的跨章生命周期与悬置告警。
  - **0-Token 质量评测 Eval 2.0（角色声线区分度与戏份分布）**：在全书评测与「剧情板与伏笔轴」体检面板中新增角色对白归属、0–100 声线区分度评分、单角句均字数/疑问感叹比/词汇多样度画像与全书角色出场率/提及次数/跨章区间统计，自动诊断声线趋同与核心角色零出场风险。

- **AI 原生三栏小说 IDE（Novel IDE · v0.12.0–v0.13.0）**：
  - **三栏写作工作区、多标签文档、双栏分屏与专注模式**：左栏升级为项目文档树（`world.md`、`style-guide.md`、单章细纲 + 卷章折叠目录），中栏支持多标签页、**双栏分屏对照**（主稿旁同时对照任意前章/世界观/文风/细纲）与 **`⌘⇧F` 专注写作模式**，左右栏支持**拖拽调节宽度并持久化**，离开含未保存草稿页面前自动弹出保护提醒；底部内置可折叠 **0-Token 实时诊断栏（StyleLinter + 设定一致性冲突合并体检）**，右栏合并为常驻可折叠的 **`AI 对话 | 实时态势`** 双切页副驾驶面板（`⌘J / Ctrl+J` 快捷键；移动端/窄屏提供右下角悬浮「AI 副驾驶」抽屉入口）。
  - **流式 Tool Calling AI 对话、跨章联动改稿 & 整批检查点回滚**：支持 `Ask（只读查书）/ Edit（精修提案）/ Agent（全书协作）` 三模式、对话栏顶部快捷模型切换（兼容旧项目零迁移配置，不支持 Function Calling 的节点自动平滑降级）、`@` 智能提及挂载章节/选区/人物/势力/伏笔/硬事实/大纲，AI 可主动调用 SQLite FTS5 与设定档案工具查证前文防吃书；新增 **`propose_multi_chapter_edit` 跨章联动改稿**工具，所有单章/跨章正文与设定修改全部走**红绿 Diff 提案审批**（支持正文多块部分勾选），落盘前自动建原子检查点（`ChatCheckpoint`）支持单章或跨章整批一键无损撤销。
  - **CodeMirror 6 编辑器内核 · `⌘F/⌘H` 查找替换 · 实时波浪线 · 正文内 Inline Diff · `⌘K` 行内改写 · `Tab` 灰色续写**：正文编辑全面升级为 CodeMirror 6，提供 `P1..Pn` 段落号槽、**`⌘F / ⌘H` 章内查找与批量替换**（支持大小写/正则）、中文 IME 保护、650ms 防抖 **0-Token 红/黄波浪线与悬停一键「AI 修复」**、正文内 Cursor 风格红删绿增 **Inline Diff 逐块 `接受此块 / 拒绝`**、`⌘K` 光标行内改写浮层（支持未保存草稿）、以及 `Alt+\` 触发 / `Tab` 采纳的光标处灰色续写（Ghost Text）。
  - **对话斜杠命令无缝联动 7-Agent 流水线**：在对话框输入 `/` 弹出快捷菜单，支持 `/check`（0-Token 体检）、`/eval`（全书质量评估）、`/continue [意图]`（续写并一键追加至章末）、`/outline`（启动二段式细纲任务）、`/resync`（幂等重建本章记忆档案）与 `/revise <意见>`（启动导演定点精修）。
  - **全链路中性叙事去偏置 & 三档默认模型路由（v0.11.2–v0.12.1）**：全面清理 8 角色 Prompt、Architect 开书 Schema（`initialWorldState`）与工具描述中的题材偏向与交易/记账诱导词并建立防回退单测；独立拆分**正文执笔（`Writer`）**三档默认模型路由，并在新书 0 章状态提供**开写前 30 秒核对卡**快速审校文风手册与初始人设。

- **作家中心 · 人机共创写作台（v0.11.0）**：
  - **作家态势总览（Writer's Briefing）与全书物品归属总表**：一屏汇总截至当前章的时间线（可内联修改）、主舞台与主角阶位、势力格局与控制地域、核心数值资源状态、**跨角色全书物品归属总表（支持登记新物品、一键跨角色转移与归档）**、核心人物态势、未回收伏笔与近期前情脉络，支持一键复制或导出紧凑 Markdown 简报；人物档案（含随身物/核心事实/认知边界/人际关系）、势力/地域/数值资源槽与伏笔追踪全面支持作家直接增删改，且 `Archivist` 升级为**逐章实时更新势力格局与地域控制**。
  - **透明 AI 上下文工作台（Context Composer）**：将 AI 实际看到的上下文清晰拆分为**「已有内容（世界快照 / 势力与地域 / 出场人物与物品 / 数值资源 / 硬事实 / 伏笔 / 前情摘要 / 钉选历史章 / 上章尾段）」**与**「接下来剧情（总纲 / 卷纲 / 细纲 / 导演指令）」**并实时估算 Token 分布；支持模块开关与势力/人物/硬事实/伏笔/历史章回的置顶与排除，持久化保存（`state/context-pin.json`）并真实控制 `Outliner / Writer / Critic / Co-Writer` 上下文，防 AI 忘前文编造虚构剧情，同时避免重读全文浪费 Token。
  - **已有正文一键汇总建档（Existing Manuscript Ingestion）**：针对导入的存量草稿或手写多章正文，新增 `POST /api/novels/:slug/ingest-state` 异步任务与态势总览一键入口，按指定章节区间逐章提取沉淀势力格局、人物档案、随身物品、硬事实、伏笔与客观章摘要（支持断点快照与两段式安全暂停）。
  - **作家双栏写作台 & AI 带上下文续写（Co-Writing Desk）**：支持直接**新建手写/共创章节**（`POST /api/novels/:slug/chapters`），编辑与新建章节时右侧常驻可折叠的**实时态势速查栏**（势力/人物物品/硬事实伏笔/前情随查随用，点击一键填入续写意图）；内嵌**AI 带上下文续写面板**（`续写下一段 / 续写下一小节 / 续写至本章收尾`），严格复用作家上下文置顶配置与既有世界状态。
  - **可编辑分章前情脉络时间轴 & 0-Token 设定一致性冲突体检**：新增「前情脉络」视图支持直接修正每章客观摘要、关键事件、未解悬念与章末现场锚点并刷新 FTS5 索引；内置 0-Token 设定一致性体检引擎（支持已保存章节或编辑中实时草稿），毫秒级检测已故角色直接出场（豁免回忆语境）、失踪/被俘角色自由活动、已归档道具再使用、物品持有人错位、覆灭势力发号施令与数值守恒冲突。

- **代码级硬数值真值、破局冷却锁、反派生命周期门禁与记忆卫生治理（v0.10.0）**：
  - **代码级硬数值真值与 0-Token 算术守恒门禁（`NumericLedger`）**：`WorldLedger` 新增结构化数值资源槽（支持普通余量与 `上限 = 占用 + 可用` 守恒池，兼容中文/阿拉伯数字），L3 细纲 `plannedLedgerDeltas` 在规划阶段前置拦截透支与守恒违规；由 TypeScript 确定性推算章前/章后唯一合法数值真值注入 `Writer / Critic / LineEditor`，并在 0-Token `StyleLinter` 新增 `ledger_math_mismatch`（`HARD_FAIL`）与 `LineEditor` 防算术退化守门，彻底杜绝模型心算错数或私编扣减项。
  - **破局机制滑动冷却锁与反派超限退场门禁**：细纲引入 8 类 `ResolutionType` 破局机制枚举，基于近 4 章显式标签与历史文本特征自动锁定过热套路并拦截“换标签不换内容”的贴牌复读（单章 `DirectorNote` 可显式豁免）；反派角色新增阶位与退场状态机（`active → must_retire → retired`），挫败达上限即强制安排彻底下线（击杀/废黜/收押/换地图），终结小反派反复跳脸拉扯。
  - **记忆档案卫生治理、分卷章号硬对齐与卷末即时归档**：自动剥离 `coreFacts` 中混入的临时余额快照、将非实体信息/情报分流至 `knownFacts`、随身道具归属词与量词归一化去重、同指标 `number` 硬事实自动新替旧（`superseded`），短期 `timeline` 硬事实自动到期失效（`expired`，禁 `pinned`）；`Architect` 严格对齐各卷 `chapterRange`，且每卷末章提交当场归档 `VolumeSummary` 与更新 `WorldLedger`。

- **三档全链路解耦创作模式、来龙去脉防谜语人引擎 & 老书一键重塑（v0.9.0 新增）**：
  - **三档全链路模式隔离（互不污染）**：将 `high_payoff`（**网文爽文 · 强爽点快节奏**，起点/番茄爽文风）、`engaging_plot`（**精品剧情 · 强剧情高追读**，均衡网文风）、`literary_suspense`（**悬疑质感 · 克制悬疑质感**，冷峻留白风）升级为贯通 **提案 → 架构师 → 细纲 → 执笔 → StyleLinter → Critic 审稿人格 → LineEditor 精修** 的全栈配置。爽文模式下自动启用 `sensory_wall` 静态景物墙拦截、豁免主角直白利害算账词、硬性剥离 `missing_sensory_anchor` 防强塞环境道具，并严打“狼狈逃命充当爽点”；悬疑质感模式则完整保留潜台词机锋与器物感官锚点。
  - **「来龙去脉白话铺垫 + 零背景纯读者盲测」防谜语人机制**：L3 细纲新增 `contextGrounding`（必讲前因白话清单），在上下文组装层严格隔离「后台角色设定卡」与「正文读者已知信息」，严禁拿未公开后台设定当半截黑话直甩或用“光点、细线、岔线”等抽象符号代叙；`Critic` 新增纯读者盲测 `unexplained_jump`（前因缺失/时空跳帧）与 `riddle_speak` 硬性返工闸门（`clarityScore < 75` 或双处跳步自动打回补齐前因）。
  - **老书实时覆盖 & 一键按模式重塑《文风手册》**：中途切换模式下一章即刻高优先级覆盖生效，并在控制台与「设定大纲 → 文风规范」提供 `POST /api/novels/:slug/style/reshape-guide` 一键重塑能力，保留原书世界观与人物声线的同时洗净旧手册冲突惯性；同步升级 macOS / Windows / PWA 全端「墨工坊」专属立体雕塑应用图标。

- **正文实时流式生成 & 阅读器划词 AI 局部精修（v0.8.0 新增）**：
  - **实时写作直播（Live Token Streaming）**：`Writer`（初稿/返工）与 `LineEditor`（手术精修）全链路打通 OpenAI 兼容真流式输出，自动跨 chunk 过滤 `<think>...</think>` 思考过程、保留完整 usage/缓存统计并兼容非标准节点降级；控制台内置衬线稿纸**「实时写作直播」**预览区，流式片段不污染里程碑事件重放队列，断线重连仍即时恢复当前已写正文。
  - **阅读器划词 / 段落局部精修（Inline AI Co-Writing）**：阅读正文时鼠标/触屏划词或点击段落右上角**「局部精修」**，即可一键执行 `扩写细节 / 压精去水 / 打磨对白 / 增强画面` 或自定义指令；自动注入前后 ~450 字衔接上下文、角色声线、世界观与样章文风指纹，支持在弹窗内对比原句/改写建议、二次微调后原位替换并自动留存 Diff、运行 0-token 文风质检与刷新全文索引。
- **样章文风克隆、多角色分声线 AI 听书 & 0-Token 质量评估（v0.8.0 新增）**：
  - **样章文风克隆（Style Reference · 学神不抄形）**：在「设定大纲 → 样章克隆」上传 1–3 段 100–1500 字参考样段，支持 0-Token 本地句式/对话比统计提炼或 LLM 深度提取抽象文风指纹（节奏、词质感、对白腔调、叙事距离、Do/Avoid 清单），按 `subtle / balanced / strong` 三档注入 `Outliner / Writer / Critic / LineEditor` 且严格禁止照抄原句。
  - **多角色分声线 AI 听书（Multi-Voice Audiobook）**：听书条内置「多角色配音」面板，支持按角色性别与定位一键自动分配旁白/男声/女声及单角专属音色、语速与演绎指令；播放时自动切分旁白与引号内角色台词（精准过滤非对白修饰引号）、归因说话人并在听书条实时显示当前播讲角色。
  - **自动化 0-Token 质量回归评估（Quality Eval Harness）**：提供 `npm run eval`、CLI `eval` 命令与 `GET /api/novels/:slug/eval` 接口，一键输出全书 Linter/Critic/人味均分、高/低分章、词汇多样性、样章文风状态与角色/伏笔/硬事实一致性体检报告（支持 Markdown / JSON）。
- **PWA 真离线追更与重连进度同步（v0.8.0 新增）**：
  - 书架卡片与阅读器顶部支持一键**「缓存离线」**（基于 IndexedDB + 分批增量拉取接口 `/offline-bundle`），离开电脑局域网或彻底断网后仍可浏览已缓存书架、跨章流畅阅读正文、使用本地离线全文搜索；离线阅读进度暂存本机队列，连回局域网后自动同步回电脑宿主。

- **百万字级超长篇连载架构（支持 500–2000 章）**：
  - **四层滚动篇章规划（篇章 Saga → 卷 Volume → 章 Chapter → 拍 Beat）**：体量超过 5 卷时自动按大篇章滚动规划，每 4 卷自动压缩归档为高密度**篇章大事纪（`SagaSummary`）**；支持「固定终卷 / 开放长连载」两种模式与控制台/CLI 随时**追加新卷动态扩容**（扩容后自动解除历史终局收官锁）。
  - **O(1) 长程记忆不失忆体系**：硬事实支持**永驻铁律（`pinned`）** + 关键词相关性召回（早期设定永不被挤出上下文）；角色支持**活跃 / 暂离休眠 / 已退场**生命周期与回归自动唤醒；新增随卷演进的**活世界与势力格局（`WorldLedger`）**支撑换地图与战力升级。
  - **千章级存储、跨卷快照与二字中文混合检索**：提交与手改章节均采用 **O(1) 增量 SQLite FTS5 `trigram` + 二字中文词组混合召回 + 多实体共现检索**（双字人名/地名/道具精准命中）；分层快照完整覆盖 `book-outline`、分卷大纲、篇章大事纪与世界格局（支持跨卷无损回滚与 `COMMIT` 阶段崩溃幂等续跑）；阅读器支持**按卷折叠目录 + 章号/章名快筛**，质量仪表盘支持按卷/最近 50 章窗口切换与超长篇自动分桶。

- **三步式新建向导 & 多类别大纲头脑风暴**：只需先输入大概创意方向与篇幅规模，系统即先构思 **3 个不同类别/切入点的大纲方案**（含推荐叙事模式、核心钩子、世界冲突、代价揭示节奏与前三章预览），支持换一批或直接内联微调任意字段后再由 `Architect` 按定稿方案生成本书专属世界观、文风指南与卷纲；通用系统 Prompt 全面瘦身去题材污染，让不同类型作品真正长出各自的骨架。
- **叙事清晰度、强追读节奏与硬衔接质检**：
  - 支持 3 档可随时切换的叙事节奏模式：**强剧情高追读（`engaging_plot`，默认）**、**强爽点快节奏（`high_payoff`）**、**克制悬疑质感（`literary_suspense`）**。
  - L3 细纲新增 `openingBridge`（上章硬承接）、`coreConflict`（核心对抗）、`protagonistGoal`（主角明确目标）、`midChapterTurn`（中段翻盘/变局）与 `payoffPoint`（阶段性情绪兑现），并将爽点兑现（`payoff`）与意外反转（`reversal`）分账计数，确保高频正向推进。
  - `Critic` 新增 6 维评分（引入 `clarityScore` 叙事清晰度与 `engagementScore` 矛盾追读感）并接收上一章末尾 1200 字校验章间硬衔接；`clarityScore` / `engagementScore` 低于阈值或出现章间断层时自动打回重写，轻度节奏问题则路由至 `LineEditor` 手术式精修。
  - 深层规则与超凡代价默认采用「侧面逐步揭晓」原则，避免开局大段说明书灌脑；西幻中点复合人名（如 `塞德里克·灰盾`）自动拆词入白名单，杜绝误报高频重复。

- **7-Agent 原子流水线、结构化分流修复、两段式停止与前缀缓存**：`Architect → Outliner → Writer → StyleLinter（0 Token）→ Critic → LineEditor → Archivist + ArcAuditor`，所有阶段具备断点快照与预算熔断；结构化输出内置 `null` 可选字段自动清洗、全角色 Schema 容错裁剪与**语法/语义分流修复（Hybrid Repair）**（纯 JSON 语法错走轻量修复，语义状态机门禁错复用前缀缓存上下文精准修正）；支持**两段式安全停止**（首次点击在章节原子提交边界安全暂停，再次点击通过 `AbortSignal` 立即中断运行中的模型请求）；自动剥离推理模型内联 `<think>...</think>` 思考块并兼容 OpenAI `o1/o3/o4` 参数与非标准网关降级，配合稳定前缀缓存大幅压缩长篇续写成本。
- **双向文风质检与去 AI 腔**：
  - 本地 0 Token `StyleLinter` 实时检测 Tier-1/2 AI 套话、近 5 章滚动高频词、单章复读、解释墙、电报体、说教对白、**冷面微动作预算**（`microTicBudgetPerChapter`）与 **10 章章末意象防复读**（`endingEchoWindowChapters`）；核心世界观专有名词与道具自动入白名单防误杀。
  - `Critic` 检出的角色声线跑偏（`oocIssues`）与局部逻辑硬伤直接路由至 `LineEditor` 做手术式定点修补，并内置防截断、防缩水、防退化安全守门。
- **强戏剧节奏与卷中纠偏**：
  - 单章 L3 Beat 内置阻碍（`obstacle`）、转折（`turn`）、潜台词（`subtext`）、章末钩子（`chapterHook`）与禁用收尾意象；跨章强制情绪波浪（`buildup / payoff / breather / reversal / climax_closure`）。
  - 定期卷中审计（`ArcAuditor`）自动收敛重复伏笔、校验全员性别与节奏偏移，并将「禁用重复套路（`bannedConflictPatterns`）」持久化到后续细纲与审校上下文中。
- **长程记忆一致性体系**：
  - **角色分层档案**：不可压缩核心事实（`coreFacts`）常驻上下文，活跃持有物上限 18 件并自动归档旧物至 `archivedItems`，防止状态随章数膨胀。
  - **不可变硬事实档案**：`state/canonical-facts.json` 持久沉淀数字、时间点、身份、道具归属与核心规则，随每章快照完整备份与回滚。
  - **SQLite FTS5 历史召回**：跨章检索不仅服务 `Writer`，同时向 `Outliner` 与 `Critic` 开放，降低长篇远期吃书。
- **导演模式人机共创闭环**：
  - **分层导演指令**：支持 `global`（全书偏好）/ `volume`（分卷方向）/ `chapter`（单章指令，写完自动标记 `consumed`）。
  - **二段式细纲闸门（Outline-Gate）**：先仅生成下一章 L3 细纲并暂停，人工审阅/改写 Beat 后再一键起草正文。
  - **定向返工与幂等记忆档案重同步**：支持对已提交章节下达批注执行 `polish`（定点精修）或 `rewrite`（带意见重写）；人工手改正文后可用 `resync` 基于 `ch-(N-1)` 快照幂等重建记忆档案，不重复累加天数、道具或伏笔。
- **可视化模型与 API 中心 & 全端自动更新**：内置 10 家常用厂商预设（DeepSeek / OpenAI / Gemini / 通义千问 / Kimi / 智谱 GLM / 火山方舟豆包 / 硅基流动 / OpenRouter / 本地 Ollama）+ **任意自定义 OpenAI 兼容中转站**；界面内直接填写 Key（热写入本地 `.env`、无需重启、内置防未信任域名密钥外带保护）、一键测试连通性、按角色独立混跑；内置桌面端（Electron，含 SHA-512 摘要校验）与手机端（PWA）自动检测更新。
- **本机默认安全隔离、局域网扫码/PIN 配对 & 书架全生命周期管理**：
  - **本机默认隔离 + 一键局域网配对追更**：服务端与桌面端默认仅监听 `127.0.0.1`（防止公共/共享 Wi-Fi 下未授权暴露），内置 `Host` / `Origin` / `Sec-Fetch-Site` 防 DNS Rebinding 与跨站请求保护；需要手机或平板追更时，点击书架顶栏**「手机扫码」**即可免重启热切换开启局域网共享，通过扫描一次性配对二维码（`?pair=<token>`）或输入 **6 位动态配对码**签发 `HttpOnly; SameSite=Strict` 鉴权会话，且 API 密钥、书库目录与网络开关严格锁定仅电脑本机可改。
  - **受保护书库与智能导入备份**：支持**智能导入文件夹**（无损导入单本墨工坊项目、整套 `novels/` 多书目录、或按章序合并散装 `.txt/.md` 文件夹）与单文件拆章导入，支持**免重启切换本地书库目录**（桌面端经原生系统文件夹弹窗授权，自动拦截系统敏感路径与非墨工坊目录误覆盖），以及小说改名、删除与全目录一键 `.zip` 打包备份。
- **AI 封面与章节插画工作室（EPUB 3 自动嵌入）**：内置「封面与插画生图」配置（兼容硅基流动 FLUX/Kolors、OpenAI `gpt-image-1`/`dall-e-3`、智谱 CogView-4 或任意 OpenAI 兼容 `/images/generations` 接口），也支持直接上传本地 PNG/JPG/WebP；封面展示于书架、插画展示于阅读器，并自动打包嵌入导出的 **EPUB 3** 电子书。
- **可视化人物关系图谱 & 全书质量仪表盘**：「设定与档案」内置**全书质量仪表盘**（综合/Linter/Critic/人味得分折线图、各章字数与情绪波浪柱图、人物活跃度排行）与**可拖拽 SVG 人物关系图谱**（按角色定位分区配色、点击高亮关联关系并联动人物档案卡）。
- **沉浸阅读器增强（AI 神经语音听书 · 可收起目录 · 跨端进度记忆 · `⌘K` 全书搜索 · 精修 Diff）**：
  - **双引擎语音听书模式**：新增真人级 **AI 神经语音引擎**（内置硅基流动 CosyVoice2 / IndexTTS、阿里云百炼 Qwen3-TTS-Flash、OpenAI `gpt-4o-mini-tts`、智谱 GLM-TTS、本地免费 Kokoro/CosyVoice 及任意 OpenAI 兼容 `/audio/speech` 接口，支持应用内一键试听、段落后台预加载、LRU 缓存与无损实时变速），同时全面升级系统自带朗读（过滤机械电子音、标点规整、按句分段防截断与段间停顿）。
  - **可收起目录栏 & 跨端阅读进度记忆**：桌面端左侧目录栏支持一键收起/展开与 `⌘\` / `Ctrl+\` 快捷键切换；自动持久化每本书上次读到的章节、精确段落位置、百分比与听书停留段落（桌面端与手机 PWA 局域网共享），书架顶部一键「继续阅读」。
  - **跨章全书检索（`⌘K` / `Ctrl+K`）**：SQLite FTS5 + 精准片段定位，支持键盘导航并跳转章节高亮命中词句。
  - **精修 Diff 对比视图**：自动归档每次 `LineEditor` 自动精修、导演返工或人工手改的前后版本，支持 LCS 逐段 + 逐字红绿差异高亮对比。

---

## 快速开始

### 1. 安装依赖与配置模型 API Key

**方式 A（推荐，应用内可视化配置，支持任意模型）**：启动桌面客户端或工作台后，直接点击书架右上角 **「模型与 API」**，选择 DeepSeek / OpenAI / Gemini / 通义千问 / Kimi / 智谱 / 火山方舟 / 硅基流动 / OpenRouter / 本地 Ollama，或点击 **「+ 自定义接口」** 接入任意 OpenAI 兼容中转站（OneAPI / NewAPI / LM Studio 等），填入密钥后点击 **「测试连接」→「保存」** 即可热生效（自动安全写入本地 `.env`，无需重启）。

**方式 B（CLI / 手动配置 `.env`）**：

```bash
npm install
cp .env.example .env
# 编辑 .env，按需填入 DEEPSEEK_API_KEY / OPENAI_API_KEY / DASHSCOPE_API_KEY 等
```

### 2. 启动跨端创作与追更工作台（PC / 手机 / iPad 通用 PWA）

```bash
# 编译全部工作区（核心引擎 + 服务端 + Web/PWA 前端 + 桌面主进程）
npm run build

# 一键启动统一服务（默认仅本机安全监听 127.0.0.1:3456）
npm start
```

启动后默认进入**仅本机安全模式**：
- 本机访问地址：`http://127.0.0.1:3456`
- **开启手机 / 平板局域网 PWA 追更**：在电脑端工作台右上角点击 **「手机扫码」→「开启局域网手机追更」**（无需重启服务即自动热切换监听局域网网卡，也可通过 `HOST=0.0.0.0 npm start` 启动），同一 Wi-Fi 下用手机相机扫描弹窗二维码（或打开局域网地址输入弹窗显示的 **6 位配对码**）即可完成安全配对；浏览器点「添加到主屏幕」即可以 PWA 形态追更阅读、AI 听书、审阅细纲、下达导演指令与远程启停生成，任务跑在电脑后台，手机锁屏不断线。

工作台内置四大视图：
- **创作控制台**：启停连载、**实时写作直播（Token Streaming 稿纸预览）**、实时 SSE 流水线日志、**动态追加新卷/扩容（最高 2000 章）**、**叙事节奏模式热切换**、初始化完成后的下一步创作引导、**二段式细纲审阅/编辑（Outline-Gate，支持直接修改开局承接/核心冲突/中段转折/爽点兑现）** 与 **分层导演指令面板**。
- **沉浸阅读器 / Novel IDE**：三栏写作与阅读工作区（左栏项目文档树、中栏多标签与 CodeMirror 6 编辑器内核、右栏 `AI 对话 | 实时态势` 常驻副驾驶）、**实时 0-Token 波浪线与正文内 Inline Diff**、**`⌘K` 行内改写 & `Alt+\` / `Tab` 灰色续写**、**划词 / 段落 AI 局部精修**、**一键离线缓存与断网追更/离线搜索**、**可收起目录栏（`⌘\`）**、**跨端阅读进度记忆与续读**、**多角色分声线 AI 神经语音听书（CosyVoice2 / Qwen3-TTS / OpenAI / 本地 Kokoro，旁白与角色对白自动切音色、逐段高亮/连播下章）**、**`⌘K` 全书跨章检索**、**LineEditor / 手改精修 Diff 视图**、**AI 章节插画**、审校与 Beat 详情检视、直接触发 **导演返工（精修/重写）** 与 **手改后记忆档案重同步**。
- **设定与档案**：**作家态势总览与跨角色物品总表**、**可视化分卷剧情板与伏笔生命周期时间轴（含 Eval 2.0 声线区分度与戏份分布体检）**、**全书质量仪表盘**（得分折线/字数情绪柱图/人物活跃度）、**可拖拽人物关系图谱**，以及角色档案（含 `coreFacts` 与归档物品）、活世界与势力格局、核心数值资源状态、**伏笔追踪**、**硬事实档案（Canonical Facts）**、时间线与卷中审计禁用套路。
- **设定与多模型路由**：编辑世界观、文风指南、**样章文风克隆（Style Reference）**与各角色模型/思考开关/`maxTokens`。

开发调试模式（前端热更新）：

```bash
npm run server   # 终端 1：启动 API + SSE 服务 (:3456)
npm run dev:web  # 终端 2：启动 Vite 前端 (:5173，自动代理 /api)
```

### 3. 启动 / 打包跨平台桌面客户端（Electron：macOS / Windows / Linux）

桌面客户端内置同一套 HTTP + SSE 引擎宿主，打开桌面应用的同时手机/iPad 可直接在书架点击「手机扫码」连入同步追更与听书。安装包已默认启用路线 A 体积瘦身（主进程 bundle 压缩且默认剥离 sourcemap、`compression: maximum`、`electronLanguages` 仅保留中英文语言包、macOS 采用 `ULFO` LZFSE 高压缩 DMG）：

```bash
npm run build         # 编译 core + server + web + desktop
npm run desktop:dev   # 本地启动 Electron 桌面窗口
npm run desktop:mac   # 打包 macOS (.dmg / .zip)
npm run desktop:win   # 打包 Windows (.exe 安装包)
npm run desktop:linux # 打包 Linux (AppImage)
```

> **从 GitHub Releases 下载安装包首次打开提示**：
> - **macOS**：当前安装包采用免费 `ad-hoc` 签名（未做 Apple 公证），通过浏览器下载并把 `Story Forge.app` 拖入「应用程序」后，若系统提示「已损坏，无法打开」，在终端执行一行解除隔离命令即可正常打开：
>   ```bash
>   xattr -cr "/Applications/Story Forge.app"
>   ```
> - **Windows**：若 SmartScreen 弹出「Windows 已保护你的电脑」，点击「更多信息」→「仍要运行」即可。

### 4. 桌面端与手机端（PWA）自动更新

- **桌面端自动更新（Electron）**：
  - 启动后自动静默检查 GitHub Releases（每 4 小时周期检查），也可在桌面菜单「检查更新…」或书架右上角版本号按钮手动触发。
  - **Windows 安装版（NSIS）与 Linux（AppImage）**：基于 `electron-updater` + `latest.yml` 发现新版后自动后台下载，支持勾选「下完自动重启更新」或一键「立即重启更新」。
  - **macOS（`ad-hoc` 签名）**：支持**原地自替换自动更新**——检测到新版本后自动在后台下载对应架构 `.zip` 更新包，强制比对 `latest-mac.yml` 的 **SHA-512 完整性摘要**、使用 `ditto` 解压并执行符号链接防越界与 `.app` Bundle ID / `codesign` 校验后清除隔离属性（`xattr -cr`），点击「立即重启更新」（或勾选「下完自动重启更新」）即可自动退出、原子替换 `/Applications/Story Forge.app`（含失败自动回滚）并重新启动新版，无需手动挂载 DMG 或再次执行终端命令。
- **手机端 / 平板自动更新（PWA）**：
  - 前端构建自动生成版本指纹 `version.json` 与预缓存了核心 `/assets/*.js`、`/assets/*.css` 的版本化 `sw.js`，服务端对 `sw.js` / `index.html` / `version.json` 返回 `no-store`、对 `/assets/*` 返回 `immutable`。
  - 手机主屏幕 PWA 每次切回前台、Wi-Fi 重连或点击书架右上角版本按钮时自动比对新版本；电脑端升级后，手机顶部即弹出「立即刷新更新」横幅，一键清理旧缓存并热刷新至最新版（无需重新添加到主屏幕）。

---

## 命令行（CLI）用法

### 1. 先头脑风暴多类别大纲，再初始化新小说

```bash
# 先给出大致方向，生成 3 个不同类别/切入点的大纲方案对比参考
npm run cli -- proposals \
  --idea "西幻乱世大陆，神明不亲自下场，只把各种超凡能力随机赋予各色人物" \
  --genre "西幻群像" \
  --count 3

# 初始化项目（可通过 --mode 指定 engaging_plot | high_payoff | literary_suspense）
npm run cli -- init \
  --slug fog-harbor \
  --title "雾港暗账" \
  --genre "都市悬疑" \
  --premise "海港调查员陈砚在追查三号泊位失窃箱单时，卷入一场横跨冷链走私与港口保护伞的连环暗账案" \
  --mode engaging_plot \
  --chapters 60 \
  -v
```

> 默认 `architect / critic / auditor` 使用 `deepseek-reasoner`，`outliner / writer / lineEditor / archivist` 使用 `deepseek-chat`；可通过 `--model-fast` / `--model-pro` 或编辑 `novels/<slug>/novel.config.yaml` 随时调整。

### 2. 自动连载与二段式共创（Outline-Gate）

```bash
# 自动连续生成 3 章
npm run cli -- run ./novels/fog-harbor --chapters 3 -v

# 临场注入单章导演指令并生成下一章
npm run cli -- run ./novels/fog-harbor --chapters 1 --note "本章加快节奏，结尾留人物反水悬念" -v

# 二段式共创：先只生成下一章 L3 细纲后暂停
npm run cli -- run ./novels/fog-harbor --outline-only -v
# 手动审阅或编辑 novels/fog-harbor/outlines/chapters/ch-XXX.json 后，继续起草并提交
npm run cli -- run ./novels/fog-harbor --chapters 1 --resume -v
```

### 3. 导演指令、定向返工与记忆档案同步

```bash
# 添加分层导演指令（支持 global / volume / chapter）
npm run cli -- director ./novels/fog-harbor --add "保持克制冷峻的叙事腔调，少说教多行动" --scope global
npm run cli -- director ./novels/fog-harbor --add "本章让配角先亮底牌" --scope chapter --chapter 4
npm run cli -- director ./novels/fog-harbor                  # 查看当前所有导演指令
npm run cli -- director ./novels/fog-harbor --remove <id>    # 删除指定导演指令

# 对已提交章节下达导演批注：定点精修（polish）或带意见重写（rewrite）
npm run cli -- revise ./novels/fog-harbor --chapter 4 --mode polish --note "强化对话潜台词，收紧结尾" -v
npm run cli -- revise ./novels/fog-harbor --chapter 4 --mode rewrite --note "补全物证交接链条并压精至 3000 字" -v

# 人工手改某章 Markdown 正文后，重跑 Archivist 幂等同步状态档案与全文索引
npm run cli -- resync ./novels/fog-harbor --chapter 4 -v

# 查看全书不可变硬事实档案
npm run cli -- facts ./novels/fog-harbor
```

### 4. 查看进度、本地质检、回滚与导出

```bash
# 动态追加新卷、扩展至 500–2000 章或切换开放长连载模式
npm run cli -- extend ./novels/fog-harbor --add-volumes 4 --serial ongoing --plan-now --hint "换地图进入帝国王都" -v

# 查看进度、缓存命中率、未回收伏笔与告警
npm run cli -- status ./novels/fog-harbor

# 0 Token 独立运行双向文风检测器（可测项目章节，也可测任意 .md/.txt）
npm run cli -- lint ./novels/fog-harbor --chapter 1

# 0 Token 全书自动化质量回归评估（支持 --json 输出结构化报告）
npm run eval -- ./novels/fog-harbor
npm run cli -- eval ./novels/fog-harbor --json

# 安全回滚到指定章节快照（自动恢复人物/伏笔/硬事实/时间线等状态档案）
npm run cli -- rollback ./novels/fog-harbor --to 1

# 导出整本 EPUB 3 / Word (.docx) / 网文投稿排版 / TXT / Markdown
npm run cli -- export ./novels/fog-harbor --format epub
npm run cli -- export ./novels/fog-harbor --format docx
npm run cli -- export ./novels/fog-harbor --format webnovel
npm run cli -- export ./novels/fog-harbor --format txt
```

---

## 目录结构

```text
packages/
  core/     # 7-Agent 流式流水线、Novel IDE 协作工具、划词精修、样章克隆、StyleLinter/Eval 2.0、状态合并、SQLite FTS5 混合检索与 EPUB/DOCX/投稿导出
  cli/      # story-forge 命令行工具（proposals/init/run/extend/director/revise/resync/facts/lint/eval/rollback/export）
apps/
  server/   # 模块化 Hono HTTP + SSE 服务宿主、IDE 对话流式接口、离线增量打包、局域网扫码/PIN 鉴权、AI 语音/生图网关与任务管理
  web/      # React + Vite + CodeMirror 6 跨端响应式 Web / PWA 小说 IDE（含剧情板/伏笔轴、离线阅读器与多角色分声线听书）
  desktop/  # Electron 跨平台桌面客户端壳层（含自动更新与 SHA-512/Bundle 校验）
scripts/    # 发版多处版本号与 Git Tag 一致性门禁、0-Token 质量评估脚本、E2E 前端产物自动刷新脚本
e2e/        # Playwright 端到端 UI 自动化测试（隔离临时书库与离线模拟服务）
docs/       # 架构、反重复文风规范、Schema/Prompt 与 v0.4–v0.14.0 演进路线图
AGENTS.md   # 本仓库 AI 编程助手项目级上下文规范（研发/PR/CI/发版流程）
novels/     # 本地小说数据仓库（已 gitignore，每本书独立目录与快照）
```

---

## 开发与测试

```bash
npm run verify:versions # 校验 desktop / server / update-check / lockfile 版本号一致性
npm run build           # 编译全部工作区（core / cli / server / web / desktop bundle）
npm run typecheck       # TypeScript 严格类型检查
npm test                # 运行 Vitest 单元与全链路 Mock 集成测试
npm run test:e2e        # 运行 Playwright 端到端 UI 自动化测试（零外部 API 依赖）
```

---

## 参与贡献与安全反馈

- 欢迎通过 Issue 反馈问题或通过 Pull Request 参与开发，请先阅读 [CONTRIBUTING.md](./CONTRIBUTING.md)（`main` 分支已启用强制 PR + `CI / build-and-test` 保护，禁止直推 `main`）。
- 若发现涉及 API 密钥或本地服务安全的漏洞，请遵循 [SECURITY.md](./SECURITY.md) 通过私密安全通告上报。

## 开源协议

本项目基于 [MIT License](./LICENSE) 开源。
