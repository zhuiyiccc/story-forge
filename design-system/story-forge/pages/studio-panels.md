# Page Override: Studio Panels & Data Viz（创作控制台 / 蓝本大纲 / 记忆档案）

> 继承自 [../MASTER.md](../MASTER.md)，覆盖顶栏 Studio 导航、`RunConsoleView`、`BibleEditorView`、`MemoryLedgerView`、`AnalyticsDashboard` 及 `RelationshipGraph` 的规范。

---

## 1. Studio 顶栏导航信息架构

解决原「设定大纲」与「设定与档案」命名重叠导致的认知混淆，4 个顶层视图采用职责边界清晰的命名与图标：

| Tab ID | 现用名 | 建议规范名 | 清晰职责边界 |
|---|---|---|---|
| `reader` | 阅读器 | **阅读写作** | 追更阅读、CodeMirror 手改、划词精修、AI 副驾驶、听书 |
| `run` | 自动创作 | **自动创作** | 批量/单章生成引擎、二段式细纲审批、导演指令、实时流预览 |
| `bible` | 设定大纲 | **蓝本大纲** | 开书静态蓝本：`world.md`、文风手册、样章克隆、总纲分卷、多模型路由、YAML |
| `memory` | 设定与档案 | **记忆档案** | 随连载动态演化的活档案：态势总览、剧情板、人物物品、势力、硬事实、伏笔、仪表盘、回滚 |

> **三主题全透传**：上述 4 个 Tab 均直接继承 `<html>` 的三主题语义 Token，不再在切离 `reader` 时强制重置回浅色。

---

## 2. 自动创作控制台（`RunConsoleView`）

- **0 章新书单一引导原则**：
  - 合并原本叠加出现的 `<PreWriteReviewCard />` 与绿色三步引导卡，整合为一个**可折叠的「开写前核对与三步起步」紧凑横幅**，保证「开始自动生成 / 先规划细纲」主操作栏在 800px 高度笔记本首屏内清晰可见。
- **KPI 指标条**：
  - 章节进度、累计万字、Prompt 缓存命中率、累计消耗数字全部使用 `tabular-nums`；
  - 实时流式预览卡片（`LiveStreamPreviewCard`）与日志流在暗黑主题下复用 `--sf-surface` 与高对比语义色，保证长时间盯屏不疲劳。

---

## 3. 蓝本大纲与多模型路由（`BibleEditorView`）

- 编辑器文本框（`world.md`、`style-guide.md`、`novel.config.yaml`）统一适配 `--sf-surface` / `--sf-card` 与清晰 `:focus-visible` 焦点框，不再写死 `bg-stone-50` / `bg-white`；
- 7 角色分路模型配置矩阵中的长模型名与 Base URL 使用 `min-w-0` + 等宽字体；
- 「保存修改」按钮在有未保存变更时以高对比 Accent 色高亮并展示未保存圆点，无变更时保持克制的禁用态，同时支持 `⌘S / Ctrl+S` 快捷保存。

---

## 4. 记忆档案导航（`MemoryLedgerView`）

- **桌面端（`>= lg`）**：保留 4 组分类左侧吸顶导航（创作编排 / 世界设定 / 脉络复盘 / 检索与安全），激活态采用 `--sf-primary-fill` / `--sf-primary-ink`；
- **移动端（`< lg`）**：横向滚动导航条左右边缘增加渐变遮罩（Scroll Fade Cue）提示可左右滑动，并自动将当前激活子标签滚动居中；
- **去重建议**：`全文检索` 子页应复用 `BookSearchModal` 的防抖高亮与命中次数体验（或提供直接唤起全书 `⌘K` 检索的快捷入口），搜索结果条目改为原生 `<button>` 支持键盘操作；
- **安全回滚**：移除 `window.confirm`，改为高危应用内 `<ConfirmDialog>`，醒目列出将被清除的章节范围（如「将清除第 16–22 章正文与状态变更」）。

---

## 5. 数据可视化与关系图谱（`AnalyticsDashboard` & `RelationshipGraph`）

依据 `ui-ux-pro-max` `--domain chart` 规范执行多通道无障碍编码：

1. **每章质量得分走势图（`AnalyticsDashboard.tsx`）**：
   - **禁止纯颜色区分 4 条曲线**：
     - 综合分：实线（`strokeWidth=2.5`）+ 圆形节点；
     - Linter：长虚线（`strokeDasharray="6 3"`）+ 菱形/方形节点；
     - 自然度：短虚线（`strokeDasharray="3 3"`）+ 三角/空心圆节点；
     - 追读拉力：点划线（`strokeDasharray="8 3 2 3"`）；
   - **键盘可达**：数据节点加 `tabIndex={0}`、`role="button"` 与清晰 `aria-label`（含章号、标题及各维度分数），`onFocus` 同步更新顶部读数条，`Enter` 直接跳转阅读该章；
   - **三主题配色**：网格线、坐标轴文字与综合分主线均读取 `--sf-border`、`--sf-muted`、`--sf-text`，防止深色模式下黑色主线消失。
2. **人物关系图谱（`RelationshipGraph.tsx`）**：
   - 每个节点同时具备颜色描边 + 明确角色文字角标（主角/反派/核心/配角/已故），不单靠底色传达阵营；
   - 节点支持键盘 Tab 切换选中并在右侧详情面板展示完整关系列表，作为拖拽交互的无障碍替代路径。
