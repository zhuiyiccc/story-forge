# Story Forge · 墨工坊

> 本地优先、核壳分离（`CLI` · `Web / PWA` · `Electron 桌面端`）的**中文中长篇小说创作与 AI 原生写作 IDE**。
> 支持 3–2000 章连载、边写边选边检查工作流、多模型混跑与局域网跨端追更。

---

## 核心特性

- **边写边选边检查创作流（v0.18.3 统一默认）**：每章遵循「挑走向 → 定细纲 → 写多稿（2–5 稿）→ 挑稿 → 事实对账 → 定稿归档」闭环，写手照作者确认的细纲写，每章都朝大纲定下的结局推进，人物性格与经历随剧情演进；支持全流程随时退回上一步（零重复消耗 Token）、带关键要求定向重写新稿或换一批走向、定稿阶段右侧 AI 多轮对话精修（段落级红绿 Diff 逐处勾选应用与撤销）以及随时主动重新对账。
- **剧情矛盾检查与文风质检**：归档前拿正文与记忆档案、可数道具台账逐章核对事实矛盾；内置 0-Token 双向文风 Linter、三档叙事模式（强剧情 / 强爽点 / 悬疑质感）、实时写作流式直播与前缀缓存省费。
- **AI 原生三栏小说 IDE**：基于 CodeMirror 6，提供多标签文档、双栏分屏对照、专注模式（`⌘⇧F`）、`⌘K` 行内改写、`Tab` 灰色续写、0-Token 实时波浪线、正文内 Inline Diff 逐块审批，以及右侧「`AI 对话 | 实时态势 | 审校`」三合一副驾驶与跨章联动改稿检查点。
- **长程防吃书与确定性记忆底座**：按卷物理防剧透、章间状态契约、`NumericLedger` 代码级数值守恒、角色/势力/物品/伏笔/读者期待/永驻硬事实分层档案、SQLite FTS5 混合检索与每章原子快照回滚。
- **纸墨三主题与无障碍工作台（v0.16.1）**：纸白 / 护眼米黄 / 夜间暗黑全局穿透书架与四大工作台视图（**阅读写作 / 章节创作 / 蓝本大纲 / 记忆档案**），统一无障碍弹窗与全键盘交互，内置剧情板与伏笔轴、质量仪表盘（Eval 2.0）与交互式人物关系图谱。
- **视听共创、真离线追更与出版级导出**：支持多角色分声线 AI 神经语音听书、AI 书封与章节插画、PWA 整书离线缓存与重连进度同步，以及一键导出 **EPUB 3（含插画）/ Word (`.docx`) / 网文投稿 TXT / Markdown**。
- **默认本地隔离与开箱即用**：默认仅监听 `127.0.0.1`，需要手机/平板追更时按需开启局域网扫码 / 6 位 PIN 配对；内置 10+ 厂商预设与任意 OpenAI 兼容接口热配置，支持桌面端（SHA-512 校验）与 PWA 自动更新。

---

## 快速开始

### 1. 使用桌面客户端（推荐）

前往 [GitHub Releases](https://github.com/zhuiyiccc/story-forge/releases) 下载对应平台安装包（macOS Apple Silicon `arm64.dmg` / Intel `x64.dmg` / Windows `.exe`）。

> 首次打开提示（未购买商业签名证书）：
> - **macOS**：将 `Story Forge.app` 拖入「应用程序」后，若提示「已损坏」，在终端执行 `xattr -cr "/Applications/Story Forge.app"` 即可正常打开；后续更新支持应用内一键原地自替换。
> - **Windows**：若弹出 SmartScreen 提示，点击「更多信息」→「仍要运行」。

### 2. 从源码运行 Web / PWA 工作台

需要 **Node.js >= 22.5.0**：

```bash
npm install
npm run build
npm start
```

启动后访问 **`http://127.0.0.1:3456`**：
- **配置模型**：点击书架右上角 **「模型与 API」**，选择 DeepSeek / OpenAI / Gemini / 通义千问 / Kimi / 智谱 / 硅基流动 / 本地 Ollama 或自定义 OpenAI 兼容接口，测试连通并保存即可热生效（也可复制 `.env.example` 为 `.env` 手动填写密钥）。
- **手机 / 平板追更**：点击书架右上角 **「手机扫码」** 热切换开启局域网共享，同一 Wi-Fi 下扫码或输入 6 位配对码即可添加到主屏幕以 PWA 形态追更与听书。

开发调试与桌面端打包：

```bash
npm run server        # 终端 1：启动 API + SSE 服务 (:3456)
npm run dev:web       # 终端 2：启动 Vite 前端热更新 (:5173)

npm run desktop:dev   # 本地启动 Electron 桌面端
npm run desktop:mac   # 打包 macOS (.dmg / .zip)
npm run desktop:win   # 打包 Windows (.exe)
npm run desktop:linux # 打包 Linux (AppImage)
```

---

## 常用 CLI 命令

```bash
# 1. 头脑风暴大纲并初始化新书（mode: engaging_plot | high_payoff | literary_suspense）
npm run cli -- proposals --idea "都市暗账悬疑" --genre "都市悬疑" --count 3
npm run cli -- init --slug fog-harbor --title "雾港暗账" --genre "都市悬疑" --premise "核心简介" --chapters 60 -v

# 2. 边写边选逐章推进（挑走向 / 挑稿 / 对账 / 退回 / 带要求重写 / 定稿）
npm run cli -- run ./novels/fog-harbor -v
npm run cli -- pick ./novels/fog-harbor 1                  # 选择走向或候选稿
npm run cli -- pick ./novels/fog-harbor --ok               # 确认细纲，照着写稿（--rebeat 重写细纲）
npm run cli -- pick ./novels/fog-harbor --redraft --guide "把结尾冲突收紧"
npm run cli -- pick ./novels/fog-harbor --back-drafts      # 退回挑稿（保留已有候选稿）
npm run cli -- pick ./novels/fog-harbor --ok               # 定稿归档（或 --recheck 主动重检）

# 3. 导演指令、定向返工、记忆同步与扩容
npm run cli -- director ./novels/fog-harbor --add "保持克制冷峻腔调" --scope global
npm run cli -- revise ./novels/fog-harbor --chapter 4 --mode polish --note "收紧结尾" -v
npm run cli -- resync ./novels/fog-harbor --chapter 4 -v
npm run cli -- extend ./novels/fog-harbor --add-volumes 4 --serial ongoing -v

# 4. 状态查看、0-Token 体检评估、回滚与导出
npm run cli -- status ./novels/fog-harbor
npm run cli -- lint ./novels/fog-harbor --chapter 1
npm run eval -- ./novels/fog-harbor
npm run cli -- rollback ./novels/fog-harbor --to 1
npm run cli -- rollback ./novels/fog-harbor --undo   # 恢复刚删掉的章节
npm run cli -- export ./novels/fog-harbor --format epub   # 支持 epub | docx | webnovel | txt
```

---

## 项目结构

```text
packages/
  core/          # 7-Agent 流水线、Novel IDE 协作工具、双向 Linter、Eval 2.0、状态档案、SQLite FTS5 与多格式导出
  cli/           # story-forge 命令行工具
apps/
  server/        # Hono HTTP + SSE 本地宿主、局域网扫码/PIN 鉴权、AI 语音/生图网关与并发锁任务管理
  web/           # React + Vite + Tailwind v4 + CodeMirror 6 跨端 Web / PWA 小说 IDE
  desktop/       # Electron 桌面客户端壳层与 SHA-512 自动更新
design-system/   # 墨工坊 UI/UX 设计系统规范（纸墨三主题、无障碍与页面规范）
docs/            # 架构设计、文风控制、Schema/Prompt 与 v0.4–v0.19.0 完整演进记录
e2e/             # Playwright 端到端 UI 自动化测试（隔离临时书库）
scripts/         # 版本号门禁、0-Token 质量评估与构建守卫脚本
```

---

## 开发与校验

```bash
npm run verify:versions # 校验全工作区 14 处版本号锚点一致性
npm run build           # 全仓构建（core / cli / server / web / desktop bundle）
npm run typecheck       # TypeScript 严格类型检查
npm test                # Vitest 单元测试与服务端集成测试
npm run test:e2e        # Playwright 端到端 UI 测试（零外部 API 依赖）
```

---

## 设计与演进文档

- [01-research-and-architecture.md](./docs/01-research-and-architecture.md) — 系统总体架构与跨端演进
- [02-anti-repetition-and-style.md](./docs/02-anti-repetition-and-style.md) — 反重复、去啰嗦与保人味双向文风设计
- [03-schemas-and-prompts.md](./docs/03-schemas-and-prompts.md) — Zod Schema 与前缀缓存 Prompt 规范
- [04-quality-optimization-roadmap.md](./docs/04-quality-optimization-roadmap.md) — `v0.4–v0.19.0` 完整版本演进与能力清单
- [design-system/story-forge/MASTER.md](./design-system/story-forge/MASTER.md) — 纸墨 UI/UX 设计系统主规范与页面规格

---

## 参与贡献、安全反馈与协议

- 参与开发与提交流程请参见 [CONTRIBUTING.md](./CONTRIBUTING.md)（`main` 分支启用强制 PR + CI 保护）。
- 安全漏洞上报请遵循 [SECURITY.md](./SECURITY.md)。
- 本项目基于 [MIT License](./LICENSE) 开源。
