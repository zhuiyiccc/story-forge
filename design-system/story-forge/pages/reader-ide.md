# Page Override: Reader & Novel IDE（阅读与写作工作台）

> 继承自 [../MASTER.md](../MASTER.md)，覆盖 `ReaderView.tsx` 及 `apps/web/src/components/reader/*` 的专属布局、工具栏、面板协同与浮层规范。

---

## 1. 多栏布局与互斥避让契约

阅读与写作 IDE 包含最多 4 个辅助区域：左侧目录（TOC）、分屏对照（Split）、右侧副驾驶（Copilot Dock）、章节质检（Inspector）。为保障正文区在任何桌面视口下**不少于 `520px` 可读宽度**，强制执行以下规则：

1. **右侧单一容器原则（消除双抽屉挤压与双重 `<aside>`）**：
   - 取消独立的 `ReaderInspectorDrawer` 浮层并存形态，将其收编为右侧 `IdeRightCopilotDock` 的第 3 个标签页：**`AI 对话 | 实时态势 | 本章质检`**（或至少在状态层强制与右侧副驾驶互斥打开）；
   - `WriterStateSidebar` 嵌入 `IdeRightCopilotDock` 时，**移除自身的 `<aside>`、`lg:w-80 xl:w-96` 固定宽、`border-l` 与重复顶栏/关闭按钮**，改为 `h-full w-full` 自适应外层用户拖拽宽度（`300px–560px`），仅保留单行紧凑工具条（搜索 + 刷新 + 完整态势跳转）。
2. **窄桌面自适应（`1024px–1439px`）**：
   - 同时打开「分屏对照」与「右侧副驾驶」时，自动临时收起左侧目录（用户仍可通过 `⌘\` 手动再开）；
   - 开启「专注模式（`⌘⇧F`）」时同时隐藏左栏、右栏与分屏，仅保留精简工具栏与纯净阅读/写作区。
3. **精确吸顶对齐**：
   - `IdeSplitReferencePane` 的吸顶起点使用 `xl:top-[var(--sf-sticky-offset)]`（`100px`，对应 Header `56px` + Toolbar `44px`），高度为 `xl:h-[calc(100vh-var(--sf-sticky-offset))]`，消除顶部被工具栏压边问题。

---

## 2. 工具栏情境减负（`ReaderToolbar`）

避免在 `630px` 中栏宽度下退化成一排 9+ 个无文字图标，按**阅读态 vs 编辑态**进行情境聚焦：

- **常驻左区**：目录开关 + 章节计数（`第 X/Y 章`，`tabular-nums`）+ 阅读进度微进度条（底边 2px）。
- **核心主动作区（清晰带文字）**：
  - **阅读态**：`搜全书`、`听书`、`手改`（主切换）、统一后的 `质量诊断`（合并原「质检」与「冲突体检」，用红/黄/绿状态圆点实时反映 0-Token 诊断结果）、`AI 对话`、`外观 (Aa)`、`更多 (...)`；
  - **编辑态**：将「未保存圆点 + 实时字数（`tabular-nums`）+ **保存 (`⌘S`)** + 取消」**直接吸顶固定在工具栏右侧**，用户无需滚动数屏到章节最底端才能保存；同时隐藏阅读态专属的「听书」以释放空间。
- **低频/次级项归位**：
  - 「批注返工」「精修 Diff」「插画」「离线缓存」「态势总览」「快捷键」归入合理的二级菜单或仅在有上下文时高亮相显（如存在 Diff 时显示轻提示徽章）。

---

## 3. 阅读正文与编辑器体验（`ChapterProseContent` & `NovelCodeMirrorEditor`）

- **插画防布局跳动（CLS）**：
  - 章节插画 `<figure>` 内图像容器预留明确比例（如 `aspect-[4/3]` 或 `aspect-[16/10]`，最大高度 `max-h-[420px]`）及 `--sf-surface` 占位底色，防止图片延迟加载顶偏已恢复的滚动阅读位置。
- **暗黑模式完整适配**：
  - 段落悬停快捷胶囊（「@对话」「局部精修」）使用 `--sf-card` + `--sf-border` + `--sf-text`，不再硬编码 `bg-white/95` / `bg-amber-50/95`；
  - `IdeChatPanel` 与 `ChatMessageFeed` 的用户气泡在暗黑下采用 `--sf-surface-elevated`（`#2e2925`）+ 微妙边框 `border-amber-500/25`，发送按钮与激活 Tab 采用 `--sf-primary-fill` / `--sf-accent-fill`，彻底消灭黑底黑块；
  - `ChapterStatusBanners` 的一致性体检横幅、保存提示条、高亮检索条全部按三主题语义透明叠色渲染。
- **底部诊断栏（`IdeDiagnosticsBar`）**：
  - 作为 0-Token 诊断的统一结果面板，与工具栏「质量诊断」按钮联动展开/收起，点击问题段落直接定位并闪亮高亮。

---

## 4. 悬浮浮层避让规范（`ReaderAudioBar` & `ReaderModalsHost`）

- **背景玻璃类静态化**：`ReaderAudioBar` 与阅读进度恢复提示条统一使用 `bg-[var(--sf-card-glass)] backdrop-blur-md`（或 `palette.cardGlass` 静态类名），严禁 `${palette.card}/95`。
- **垂直位置避让**：
  - 移动端（`< sm`）：听书浮条出现时定位于 `bottom-[calc(var(--sf-mobile-nav-h)+env(safe-area-inset-bottom)+0.5rem)]`，绝不盖住底部 Studio 导航栏；
  - 桌面端（`>= sm`）：听书浮条打开时为底部预留 `pb-40` 内容留白，并避开底部 `IdeDiagnosticsBar` 触发条（或自动将其上移/收起），同时将播放栏内 `🎙` Emoji 替换为 `lucide-react` 的 `Mic` 图标。
- **触控热区**：移动端目录按钮、播放/暂停、上下段、关闭按钮触控区域不小于 `40×40px`。
