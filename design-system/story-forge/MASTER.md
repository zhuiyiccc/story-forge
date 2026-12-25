# Story Forge（墨工坊）UI / UX Design System — MASTER

> **单一真相源（Source of Truth）**：本规范由 `ui-ux-pro-max` 与三层 Token 架构结合 Story Forge 实际产品形态校准而成，适用于 `apps/web`（React 19 + Tailwind CSS v4 + CodeMirror 6 + PWA）及 `apps/desktop`（Electron）。
>
> **层级检索规则（Master + Overrides）**：
> 1. 所有界面设计与前端开发默认严格遵循本文件（`MASTER.md`）；
> 2. 涉及特定工作区时，先查阅对应页面覆盖文档（有冲突时页面覆盖优先）：
>    - 书架页：[pages/bookshelf.md](./pages/bookshelf.md)
>    - 阅读与写作 IDE：[pages/reader-ide.md](./pages/reader-ide.md)
>    - 自动创作 / 蓝本大纲 / 记忆档案与图表：[pages/studio-panels.md](./pages/studio-panels.md)

---

## 1. 产品视觉定位与设计原则

- **产品定位**：本地优先（Local-First）、离线可用的中文中长篇 AI 小说创作台与跨端追更阅读器（Desktop Electron + Web / Mobile PWA）。
- **核心气质**：**温润纸墨 × 极简专业工作台**（融合 *Editorial / E-Ink Paper* 的长文沉浸感与 *Minimalism & Swiss Style* 的清晰层级与零干扰工具栏）。
- **设计拨盘（Design Dials）**：
  - **Variance（造型张力）：`3 / 10`** — 克制、秩序、内容为王；拒绝花哨渐变装饰与多主色混战。
  - **Motion（动效强度）：`3 / 10`** — 仅保留 150–250ms 的功能反馈微交互，不做滚动劫持，不使用重型动画库（不引入 GSAP）。
  - **Density（信息密度）：`6 / 10`** — 阅读区保持宽裕留白，工具栏/侧栏/控制台保持高可读的紧凑网格。
- **五大核心原则**：
  1. **内容优先，工具退后**：正文阅读区与 CodeMirror 写作区永远拥有视觉主权，外围面板按需显隐、互斥避让。
  2. **三主题全链路一致**：`纸白 (light)`、`护眼 (sepia)`、`夜间 (dark)` 必须贯通书架、全工作台、全部弹窗、系统滚动条、HTML `body` 回弹底色与 Electron 窗口启动色，杜绝切页白闪。
  3. **Token 驱动，零硬编码暗坑**：组件层禁止裸写未适配暗色的 `bg-white` / `bg-stone-900` / `text-amber-700` 或动态拼接 Tailwind 透明度（如 `${palette.card}/95`）。
  4. **WCAG 2.2 AA 硬达标**：正文、辅助字、主按钮及暗黑态全部满足 4.5:1（大字/图标边界 ≥ 3:1），键盘导航与屏幕阅读器完整可用。
  5. **零外网依赖**：所有字体、图标、主题资产均离线可用，不依赖外链 Google Fonts CDN。

---

## 2. 三层 Design Token 体系（Primitive → Semantic → Component）

### 2.1 Layer 1：Primitive 原始色阶

以 Tailwind `stone` 暖灰系作为纸墨骨架，`amber` 作为唯一品牌强调色，功能状态色严格收敛为 `emerald`（成功/通过/听书）、`rose`（危险/冲突/删减）、`sky`（信息/提示）、`violet`（AI 推理/追读升华）。

```css
:root {
  /* Paper & Warm Ink Neutrals */
  --sf-raw-paper-white: #faf8f4;
  --sf-raw-pure-white: #ffffff;
  --sf-raw-paper-surface: #f3efe7;
  --sf-raw-paper-border: #e7e1d7;

  --sf-raw-sepia-bg: #f4ecd8;
  --sf-raw-sepia-card: #fbf6ea;
  --sf-raw-sepia-surface: #eadec5;
  --sf-raw-sepia-border: #dfd0b2;
  --sf-raw-sepia-ink: #3a2e1f;
  --sf-raw-sepia-muted: #6b5943;

  --sf-raw-dark-bg: #141210;
  --sf-raw-dark-card: #1c1917;
  --sf-raw-dark-surface: #26221f;
  --sf-raw-dark-elevated: #2e2925;
  --sf-raw-dark-border: #342f2b;
  --sf-raw-dark-ink: #f5f5f4;
  --sf-raw-dark-muted: #a8a29e;

  --sf-raw-ink-950: #0c0a09;
  --sf-raw-ink-900: #1c1917;
  --sf-raw-ink-600: #57534e;

  /* Brand Amber Scale */
  --sf-raw-amber-900: #78350f;
  --sf-raw-amber-800: #92400e;
  --sf-raw-amber-700: #b45309;
  --sf-raw-amber-600: #d97706;
  --sf-raw-amber-500: #f59e0b;
  --sf-raw-amber-400: #fbbf24;
  --sf-raw-amber-300: #fcd34d;
  --sf-raw-amber-50: #fffbeb;
}
```

### 2.2 Layer 2：Semantic 语义 Token（三主题全量映射）

主题统一通过 `document.documentElement.dataset.studioTheme`（`light` | `sepia` | `dark`）驱动，同时同步更新 `<meta name="theme-color">` 与 Electron `BrowserWindow` 底色。

| 语义变量 | 纸白 `light` | 护眼 `sepia` | 夜间 `dark` | 对比度说明 |
|---|---|---|---|---|
| `--sf-bg`（页面底） | `#faf8f4` | `#f4ecd8` | `#141210` | 全局画布 & `body` 回弹色 |
| `--sf-card`（主卡片/弹窗） | `#ffffff` | `#fbf6ea` | `#1c1917` | 与 `--sf-bg` 保持一层清晰明暗差 |
| `--sf-card-glass`（悬浮条/Toast） | `rgba(255, 255, 255, 0.94)` | `rgba(251, 246, 234, 0.94)` | `rgba(28, 25, 23, 0.94)` | **替代禁用写法 `${palette.card}/95`** |
| `--sf-header-glass`（吸顶栏） | `rgba(250, 248, 244, 0.92)` | `rgba(244, 236, 216, 0.92)` | `rgba(20, 18, 16, 0.92)` | 配合 `backdrop-blur-md` |
| `--sf-surface`（次级底/分段槽） | `#f3efe7` | `#eadec5` | `#26221f` | 面板内嵌分组、输入框底 |
| `--sf-surface-elevated`（浮起块/用户气泡） | `#1c1917`（反色） | `#3a2e1f`（反色） | `#2e2925`（高一阶暖炭） | **避免暗黑下 `bg-stone-900` 融进 `#1c1917`** |
| `--sf-border`（常规边框） | `#e7e1d7` | `#dfd0b2` | `#342f2b` | 三主题均清晰可见，不消失 |
| `--sf-border-strong`（输入聚焦/强分隔） | `#d6cfc2` | `#cbb994` | `#4a433d` | — |
| `--sf-text`（主文本） | `#1c1917` | `#3a2e1f` | `#f5f5f4` | Light 16.5:1 / Sepia 11.4:1 / Dark 17.1:1 |
| `--sf-muted`（辅助文本） | `#57534e` | `#6b5943` | `#a8a29e` | Light 7.2:1 / Sepia 5.6:1 / Dark 7.3:1（均 ≥ 4.5:1） |
| `--sf-accent-fill`（强调 CTA 底） | `#b45309` (`amber-700`) | `#92400e` (`amber-800`) | `#f59e0b` (`amber-500`) | — |
| `--sf-accent-hover`（强调 CTA 悬停） | `#92400e` | `#78350f` | `#fbbf24` | — |
| `--sf-accent-ink`（强调 CTA 文字） | `#ffffff` | `#fbf6ea` | `#141210` | **Light 5.03:1 / Sepia 6.6:1 / Dark 8.5:1（禁用 `amber-600 + white` 3.19:1）** |
| `--sf-accent-text`（行内强调链接/数字） | `#b45309` | `#92400e` | `#fbbf24` | 均 ≥ 4.8:1 |
| `--sf-accent-soft-bg`（强调徽章底） | `rgba(180, 83, 9, 0.10)` | `rgba(146, 64, 14, 0.12)` | `rgba(245, 158, 11, 0.16)` | — |
| `--sf-primary-fill` / `--sf-primary-ink`（主操作/激活 Tab） | `#1c1917` / `#fffbeb` | `#3a2e1f` / `#fbf6ea` | `#f5f5f4` / `#141210` | 暗黑态高对比反转，绝不用黑底黑块 |
| `--sf-hover`（通用悬停底） | `rgba(28, 25, 23, 0.05)` | `rgba(58, 46, 31, 0.06)` | `rgba(255, 255, 255, 0.07)` | — |
| `--sf-scrim`（弹窗遮罩） | `rgba(12, 10, 9, 0.50)` | `rgba(28, 22, 14, 0.55)` | `rgba(0, 0, 0, 0.72)` | 暗黑下提高遮罩浓度确保前景隔离 |
| `--sf-focus-ring`（键盘焦点环） | `#b45309` | `#92400e` | `#fbbf24` | 2px outline + 2px offset |

**语义状态文本对照（防止暗黑低对比度）**：

| 状态 | 纸白 / 护眼文字色 | 夜间文字色 | 徽章背景 |
|---|---|---|---|
| Success（通过/已离线/听书） | `text-emerald-700` (`#047857`) | `dark:text-emerald-300` (`#6ee7b7`) | `bg-emerald-500/12` |
| Warning（警告/未保存/待审） | `text-amber-800` (`#92400e`) | `dark:text-amber-300` (`#fcd34d`) | `bg-amber-500/14` |
| Danger（冲突/删除/错误） | `text-rose-700` (`#be123c`) | `dark:text-rose-300` (`#fda4af`) | `bg-rose-500/14` |
| Info（过渡/提示） | `text-sky-700` (`#0369a1`) | `dark:text-sky-300` (`#7dd3fc`) | `bg-sky-500/14` |
| AI / Elevation（升华/图谱） | `text-violet-700` (`#6d28d9`) | `dark:text-violet-300` (`#c4b5fd`) | `bg-violet-500/14` |

> **硬性规则**：任何使用 `text-*-700` / `text-*-800` / `text-*-600` 的状态文案，必须成对提供 `dark:text-*-300`（或 `dark:text-*-400`），且状态容器在暗黑下使用透明叠色（如 `bg-emerald-500/12`）而非刺眼的 `bg-emerald-50` / `bg-white/90`。

### 2.3 Layer 3：Component 组件级 Token 映射

```css
:root {
  --sf-radius-control: 0.625rem;   /* 10px: 按钮、输入框、分段 Tab */
  --sf-radius-card: 1rem;          /* 16px: 卡片、浮层、抽屉内块 */
  --sf-radius-modal: 1.25rem;      /* 20px: 对话框、空态主卡 */
  --sf-radius-pill: 9999px;        /* 徽章、胶囊状态点 */

  --sf-header-h: 3.5rem;           /* 56px: Studio 顶栏 */
  --sf-toolbar-h: 2.75rem;         /* 44px: Reader 工具栏 */
  --sf-sticky-offset: 6.25rem;     /* 100px: 双吸顶栏总高，分屏/锚点基准 */
  --sf-mobile-nav-h: 3.75rem;      /* 60px: 移动端底部导航栏（不含 safe-area） */
}
```

---

## 3. 字体与中文长文排版规范

### 3.1 字体栈（离线零外链）

| 角色 | CSS 类 / 字体栈 | 用途 |
|---|---|---|
| **UI 无衬线** | `"PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif` | 导航、按钮、表单、卡片、控制台、对话框 |
| **正文衬线** | `.reader-serif`: `"Songti SC", "STSong", "Noto Serif SC", "Source Han Serif SC", "PingFang SC", Georgia, serif` | 书名、章节标题、小说正文、分屏对照正文、预览草稿 |
| **等宽字体** | `ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace` | 快捷键 `<kbd>`、章节段落标号 `P12`、模型名、YAML/JSON、费用、Token 计数 |

### 3.2 字号与行距阶梯

- **UI 界面字阶**：
  - 辅助标签 / 徽章：`11px`（最小不低于 `10px`，且 `10px` 仅用于纯装饰性徽章/快捷键键帽，不用于长句阅读）
  - 常规控件 / 面板正文：`12px`–`13px`（`text-xs`）
  - 弹窗正文 / 表单主输入：`14px`（`text-sm`）
  - 卡片标题 / 区块标题：`16px`–`18px`（`text-base` / `text-lg`，`font-bold`）
  - 章节主标题：`24px`–`30px`（`.reader-serif`，配合 `text-balance` 避免孤字断行）
- **小说正文阅读排版**：
  - 字号档位：`sm = 16px` / `md = 18px`（默认）/ `lg = 20px`
  - 版宽档位：`narrow = 60ch` / `standard = 72ch`（默认）/ `wide = 86ch`（桌面端严禁通栏长段落）
  - 行距档位：`compact = 1.72` / `comfortable = 1.98`（默认）/ `relaxed = 2.22`
  - 中文段落规范：`text-indent: 2em`，`letter-spacing: 0.02em`
- **数字与长串排版硬规范**：
  - 所有动态更新的数字（字数、滚动 `%`、章节数 `12/100`、费用 `$0.123`、Token、流式字数、倒计时）**必须加 `tabular-nums`**，防止数字跳动造成横向抖动；
  - 所有多行标题（章名、空态标题、弹窗标题）加 `text-balance`；
  - 所有用户不可预测长文本（本地文件路径、Slug、API Base URL、模型 ID）父级加 `min-w-0`，文本加 `truncate` 或 `wrap-anywhere`，禁止撑爆 Flex 行。

---

## 4. 间距、Z-Index 分层与响应式契约

### 4.1 间距节奏（4px / 8px 基准）

- 控件内部紧凑间距：`4px / 6px / 8px`（`gap-1` / `gap-1.5` / `gap-2`）
- 卡片内边距：紧凑面板 `12px–16px`（`p-3` / `p-4`），标准内容卡 `20px–24px`（`p-5` / `p-6`）
- 页面区块垂直间距：`16px / 24px`（`space-y-4` / `space-y-6`）
- 阅读区水平留白：移动端 `20px`（`px-5`），平板/桌面 `32px`（`sm:px-8`）

### 4.2 Z-Index 分层契约（禁止随意写 `z-50` / `z-[999]`）

| 层级 | Token / Tailwind | 归属元素 |
|---|---|---|
| `z-10` | 局部吸顶 | 编辑器底部 `IdeDiagnosticsBar`、面板内吸顶工具头 |
| `z-20` | 工作区次级吸顶 | `ReaderToolbar`（`top-14`）、`BookshelfView` 顶栏 |
| `z-30` | 全局壳层导航 | `App` 顶部 Studio Header（`top-0`）、移动端底部 Tab 栏（`bottom-0`）、非阻断轻提示 Toast |
| `z-40` | 浮层 / 抽屉 / 菜单 | Popover 下拉菜单、划词浮条、`ReaderAudioBar`、窄屏侧滑抽屉 |
| `z-50` | 模态对话框 | `<ModalShell>`、`<ConfirmDialog>`、移动 TOC 抽屉 |
| `z-[60]` | 全局顶层提示 | `GlobalTooltipLayer`（唯一最高层，不阻断交互 `pointer-events-none`） |

### 4.3 响应式断点与移动端规则

必测视口：**`375px`（小屏手机） / `768px`（平板竖屏） / `1024px`（平板横屏/小笔电） / `1280px`（标准桌面） / `1440px`（宽屏 IDE）**。

- **移动端安全区**：底部固定栏必须包含 `padding-bottom: max(0.5rem, env(safe-area-inset-bottom))`；顶部固定栏在 PWA standalone 下遵守 `env(safe-area-inset-top)`。
- **触控热区**：`< 768px` 视口下，所有纯图标按钮视觉尺寸可为 `16–20px`，但可点击热区（含 padding 或 `min-h-10 min-w-10` / `min-h-11 min-w-11`）**不得小于 `40×40px`（核心操作 `44×44px`）**。
- **吸顶滚动补偿**：在根元素设置 `scroll-padding-top: calc(var(--sf-sticky-offset) + 1rem)`，避免键盘 Tab 导航或锚点跳转时焦点元素被双吸顶栏遮挡。

---

## 5. 核心组件规范与状态矩阵

### 5.1 按钮层级（Button Variants）

| 变体 | 用途 | Default | Hover | Disabled |
|---|---|---|---|---|
| **Primary（墨黑主按钮）** | 新建、开始自动生成、确认 | `bg-[var(--sf-primary-fill)] text-[var(--sf-primary-ink)]` | `opacity-90` | `opacity-45 cursor-not-allowed` |
| **Accent（琥珀强调按钮）** | 保存正文、继续阅读、采纳 AI 提案 | `bg-[var(--sf-accent-fill)] text-[var(--sf-accent-ink)]` | `bg-[var(--sf-accent-hover)]` | `opacity-45 cursor-not-allowed` |
| **Secondary（次级描边按钮）** | 取消、辅助工具、切换视角 | `border-[var(--sf-border)] bg-[var(--sf-card)] text-[var(--sf-text)]` | `bg-[var(--sf-hover)]` | `opacity-45` |
| **Ghost（轻图标/辅助项）** | 收起侧栏、关闭、刷新 | `bg-transparent text-[var(--sf-muted)]` | `bg-[var(--sf-hover)] text-[var(--sf-text)]` | `opacity-40` |
| **Danger（高危操作）** | 永久删除、安全停止、回滚快照 | `bg-rose-700 text-white dark:bg-rose-600` | `bg-rose-800 dark:bg-rose-500` | `opacity-45` |

> **按压反馈规则**：按钮状态变化仅使用颜色/透明度/边框/微弱阴影过渡（`transition-colors duration-150`），**禁止使用会改变布局尺寸或导致邻近元素抖动的变换**。

### 5.2 统一弹窗壳（`<ModalShell>`）

全仓所有 12+ 弹窗必须统一复用 `<ModalShell>`，硬性要求：
- 语义属性：`role="dialog"`、`aria-modal="true"`、`aria-labelledby`（指向弹窗标题 ID）；
- 键盘闭环：打开时自动聚焦首选控件，**Tab / Shift+Tab 焦点锁定在弹窗内（Focus Trap）**，按 `Esc` 关闭，关闭后**自动将焦点归还给打开前的触发按钮**；
- 主题适配：容器直接使用 `--sf-card`、`--sf-border`、`--sf-text` 与 `--sf-scrim`，三主题自动生效；
- 滚动控制：标题头与底部操作栏固定，仅中间正文区 `overflow-y-auto`，最大高度 `max-h-[88vh]`。

### 5.3 应用内确认框 & Toast（全面取代原生 `alert` / `confirm`）

- **禁止**在业务代码中新增或保留 `window.alert()` / `window.confirm()`；
- 未保存离开场景提供三态操作：**「保存并离开」 / 「暂存草稿离开」 / 「继续编辑」**；
- 高危不可逆操作（删除小说、回滚快照、清空离线缓存）统一使用 Danger 风格应用内确认弹窗，并明确列出影响范围；
- 短时操作反馈（已复制、离线缓存完成、同步成功、错误提示）统一走右上/底部自适应非阻断 Toast（支持 `aria-live="polite"`）。

### 5.4 图标与视觉元素规范

- 全仓统一使用 **`lucide-react`** 矢量图标，保持默认 `strokeWidth={2}`（或细线区统一 `1.75`）与阶梯尺寸：`h-3.5 w-3.5`（14px 紧凑按钮/徽章）、`h-4 w-4`（16px 标准控件）、`h-5 w-5`（20px 导航/头部）。
- **严禁使用系统 Emoji（如 `🎙`、`⚠`、`✓`、`🚀`）作为 UI 结构图标或状态指示器**。
- **语义化可访问属性**：
  - 图标旁有可见文字时，图标加 `aria-hidden="true"`；
  - 纯图标按钮**必须**有清晰中文 `aria-label`（同时供 `GlobalTooltipLayer` 悬停展示），可切换状态需暴露 `aria-pressed` 或 `aria-expanded`。

### 5.5 卡片与可交互条目语义

- **严禁**将主要跳转卡片或列表项写成裸 `<div onClick>`；必须使用原生 `<button>` / `<a>`，或采用 *Stretched Link* 模式（主标题为真实按钮/链接，内部次级按钮独立 `relative z-10`），确保键盘 Tab 可聚焦、`Enter`/`Space` 可触发。

### 5.6 数据可视化与图谱规范

- 折线图、柱状图、关系图谱**严禁仅靠颜色区分系列或分类**，必须同时叠加至少一种非颜色通道：
  - 折线图：实线 / 长虚线 / 短虚线 + 不同数据点形状 + 直接图例说明；
  - 柱状图 / 关系图谱：直接文字标签 / 角色徽章 + 边框样式区分；
- 所有交互节点必须支持键盘聚焦（`tabIndex={0}` + `onFocus` 展示悬浮数值 + `Enter` 跳转对应章节），并遵守三主题颜色变量。

### 5.7 加载态规范

- 首次加载书架卡片、章节正文、大纲设定、记忆档案时，**优先展示贴合目标几何骨架的轻量 Skeleton**（遵守 `prefers-reduced-motion`），替代单行居中「正在加载...」文字，减少内容就绪时的布局跳变（CLS）。

---

## 6. 动效与无障碍硬性红线（WCAG 2.2 AA）

### 6.1 动效时长与降级

- 微交互（hover / active / tab 切换）：`150ms` `ease-out`
- 浮层弹出（`.sf-pop-in` / Popover / Modal）：`140ms` `cubic-bezier(0.16, 1, 0.3, 1)`
- 面板/版宽过渡：`200ms` `ease-out`
- **强制降级规则**（写入 `apps/web/src/index.css`）：

```css
@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after {
    animation-duration: 0.01ms !important;
    animation-iteration-count: 1 !important;
    transition-duration: 0.01ms !important;
    scroll-behavior: auto !important;
  }
}
```

### 6.2 键盘焦点环全局规则

- 禁止写 `outline-none` / `focus:outline-none` 却不提供清晰替代焦点指示；
- 在 `@layer base` 建立全局高对比 `:focus-visible` 规则：

```css
:where(button, a[href], input, select, textarea, [tabindex]:not([tabindex="-1"])):focus-visible {
  outline: 2px solid var(--sf-focus-ring);
  outline-offset: 2px;
}
```

---

## 7. 跨端与 Electron 桌面壳规范

- **Electron 主窗口**（`apps/desktop/src/main.ts`）：
  - 启动 `backgroundColor` 与主题对齐（浅色 `#faf8f4`，夜间 `#141210`，不再使用 `#fafaf9`）；
  - macOS 桌面端后续升级建议采用 `titleBarStyle: "hiddenInset"`，并在 Web 顶栏左侧为交通灯预留 `pl-20` 安全拖拽区（`-webkit-app-region: drag`，按钮设为 `no-drag`），消除原生灰条割裂感。
- **PWA（iOS / Android）**：
  - 每次切换主题或进出阅读器时同步 `<meta name="theme-color">` 与 `document.documentElement.dataset.studioTheme`；
  - 底部悬浮播放条与底部导航栏必须互斥或上移错位，绝不互相遮挡。

---

## 8. 反模式清单（Anti-Patterns — 严禁出现）

- ❌ 动态拼接 Tailwind 透明度类（如 `${palette.card}/95`）导致 CSS 未编译、暗黑浮层全透明；
- ❌ 在 `bg-amber-600`（`#d97706`）底色上放纯白文字（对比度 3.19:1 不及格）；
- ❌ 在暗黑卡片（`#1c1917`）上复用 `bg-stone-900`（同样是 `#1c1917`）作为激活态、发送按钮或用户气泡；
- ❌ 仅对阅读器开放暗黑/护眼主题，切去其他 Tab 或打开弹窗瞬间全屏白闪；
- ❌ 侧栏嵌套第二个自带固定宽度和关闭按钮的 `<aside>`；
- ❌ 在 `< 1440px` 屏幕同时展开 3 个侧边栏把正文挤到 `< 480px`；
- ❌ 使用 `window.alert` / `window.confirm` 或系统 Emoji 充当 UI 图标；
- ❌ 章节插画/封面不预留宽高比导致加载跳动与阅读进度错位。

---

## 9. 交付前自检清单（Pre-Delivery Checklist）

每次 UI 改动提交 PR 前，必须逐项勾选验证：

- [ ] **三主题全检**：纸白 / 护眼 / 夜间三套主题下，页面、弹窗、浮条、徽章、输入态均无透明漏底、黑底黑块或低对比度文字（正文与主按钮 ≥ 4.5:1）
- [ ] **无动态断链类名**：无 `${var}/95` 类动态 Tailwind 拼接，打包后样式生效
- [ ] **图标与弹窗卫生**：无 Emoji 结构图标；所有弹窗走 `<ModalShell>` 且无新增 `window.alert/confirm`
- [ ] **面板与浮层不冲突**：左侧目录、分屏、右侧副驾驶、质检抽屉、底部诊断栏、听书条与移动端底栏无遮挡重叠
- [ ] **键盘与无障碍**：全流程仅靠键盘（Tab / Shift+Tab / Enter / Esc）可操作；焦点环清晰且不被吸顶栏遮挡；图表不单靠颜色区分
- [ ] **动效与稳定布局**：开启系统「减少动态效果」后无闪烁/异常；数字带 `tabular-nums`；插画预留比例无 CLS
- [ ] **多视口回归**：在 `375px`、`768px`、`1280px`、`1440px` 视口验证无横向滚动条、无文字裁切、移动端热区达标
- [ ] **仓库质量门禁**：按 `AGENTS.md` 跑通 `npm run build`、`npm test`、`npm run test:e2e`

---

## 10. 分期落地路线图（映射到当前代码库）

| 阶段 | 目标范围 | 涉及核心文件 |
|---|---|---|
| **Phase 1（P0 止血）** | 修补浮层透明 Bug、暗黑黑底黑块与状态字对比度、右侧栏去双重嵌套、右侧双抽屉互斥/整合、分屏吸顶与听书条避让 | `readerTheme.tsx`, `ReaderAudioBar.tsx`, `ReaderModalsHost.tsx`, `IdeRightCopilotDock.tsx`, `WriterStateSidebar.tsx`, `ReaderInspectorDrawer.tsx`, `IdeChatPanel.tsx`, `ChatMessageFeed.tsx`, `ChatComposer.tsx`, `ChapterStatusBanners.tsx`, `IdeSplitReferencePane.tsx`, `ReaderView.tsx` |
| **Phase 2（P1 体系化）** | 全站语义 Theme Token 上移至 `<html>`（贯通书架/控制台/蓝本/档案/Electron 底色）；31 处 `amber-600` CTA 对比度升级；顶栏 Tab 更名；工具栏减负 + 编辑态吸顶保存；书架卡片去重 + 0 章引导合并 | `index.css`, `index.html`, `App.tsx`, `BookshelfView.tsx`, `ReaderToolbar.tsx`, `RunConsoleView.tsx`, `BibleEditorView.tsx`, `MemoryLedgerView.tsx`, `apps/desktop/src/main.ts` |
| **Phase 3（P2 质感与无障碍）** | 抽象 `<ModalShell>` + 应用内 `<ConfirmDialog>` / Toast 替换全部 `alert/confirm`；清理 Emoji 图标；补齐 `prefers-reduced-motion` / `:focus-visible` / `tabular-nums` / 插画 `aspect-*`；图表与图谱多通道无障碍；轻量骨架屏 | 12 个 `*Modal.tsx`, `ChapterProseContent.tsx`, `AnalyticsDashboard.tsx`, `RelationshipGraph.tsx`, `WriterBriefingPanel.tsx` |
