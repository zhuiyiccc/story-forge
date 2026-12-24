# 参与贡献（Contributing to Story Forge）

感谢你对 **Story Forge（墨工坊）** 的兴趣！欢迎通过 Issue 反馈问题、提出创意，或直接通过 Pull Request 参与开发。

---

## 1. 仓库结构（Monorepo）

```text
packages/
  core/      # 核心生成引擎（多角色 Agent、Novel IDE 工具、双向文风 Linter、Eval 2.0、状态档案、SQLite FTS5 混合检索、EPUB 3 / DOCX / 投稿导出）
  cli/       # 命令行工具（proposals / init / run / extend / director / revise / resync / facts / status / lint / eval / rollback / export）
apps/
  server/    # 本地 HTTP + SSE 服务（Hono，含 IDE 对话流、局域网扫码/PIN 配对鉴权、AI 语音/生图网关与任务管理）
  web/       # 跨端响应式 Web / PWA 小说 IDE 前端（React + Vite + Tailwind v4 + CodeMirror 6）
  desktop/   # Electron 桌面客户端（内置 Server + Web + SHA-512 校验自动更新）
scripts/     # 发版多处版本号与 Git Tag 一致性校验、0-Token 评估脚本、E2E 前端产物刷新脚本
e2e/         # Playwright 端到端 UI 自动化测试（隔离临时书库与离线模拟服务）
docs/        # 架构、反重复文风策略、Schema 规范与质量演进文档
AGENTS.md    # 本仓库 AI 编程助手（Antigravity / Cursor / Codex 等）项目级规范上下文
```

---

## 2. 本地开发环境

### 环境要求
- **Node.js >= 22**（推荐 Node 22 LTS 或更高版本）
- **npm >= 10**

### 初始化与常用命令

```bash
# 1. 安装依赖
npm ci

# 2. 复制环境变量模板（仅在需要实测真实 LLM 生成时填写 API Key）
cp .env.example .env

# 3. 编译全部工作区（含 TS 类型检查、Web 打包与桌面主进程 Bundle）
npm run build

# 4. 运行全部单元测试与 Mock 集成测试（无需真实 API Key）
npm test

# 5. 运行 Playwright 端到端 UI 自动化测试（首次在无 Chrome 环境需先执行 npx playwright install chromium）
npm run test:e2e
```

### 常用开发调试命令

```bash
npm run server        # 启动后端 API + SSE 服务 (:3456)
npm run dev:web       # 启动 Vite 前端热更新 (:5173，自动代理 /api)
npm run desktop:dev   # 启动 Electron 桌面端窗口
```

---

## 3. 开发与提交 PR 的标准流程

> **分支保护说明**：`main` 分支已启用强制分支保护（含管理员在内均不可绕过，即 `enforce_admins: true`）：**禁止直接向 `main` 推送代码**，任何改动都必须通过 PR 合入，且必须通过 `CI / build-and-test`（全仓构建 + Vitest 单测 + Playwright E2E）并基于最新 `main`（`strict: true`）。

1. **先讨论再大改**：如果是较大功能或架构调整，建议先提一个 [Feature Request](../../issues/new/choose) 同步思路，避免重复或方向偏差。
2. **基于最新 `main` 新建特性分支**（外部贡献者请先 Fork）：
   ```bash
   git checkout main && git pull origin main
   git checkout -b feat/your-feature-name   # 新功能
   # 或
   git checkout -b fix/your-bug-fix         # 问题修复
   # 或
   git checkout -b docs/your-doc-update     # 文档更新
   ```
   请不要直接在 `main` 分支上提交。
3. **保持改动聚焦**：一个 PR 尽量只解决一个明确的问题或新增一个独立能力；如涉及核心逻辑、文风 Linter 或服务端接口，请同步补充/更新 Vitest 测试；如涉及前端核心交互，请同步补充 Playwright E2E 测试。
4. **提交前本地自检**：
   ```bash
   npm run verify:versions
   npm run build
   npm test
   npm run test:e2e
   ```
   确保本地编译、单测与 E2E 全绿，并且 **不要提交 `.env`、个人 API Key 或 `novels/` 下的本地测试小说**。
5. **Commit 规范**：推荐使用 [Conventional Commits](https://www.conventionalcommits.org/)（例如 `feat:`、`fix:`、`docs:`、`refactor:`、`test:`、`ci:`、`chore:`），方便自动生成 Release Notes。
6. **发起 Pull Request 并等待 CI 通过**：按 PR 模板填写改动背景、自测情况（涉及 UI 改动请附前后截图），关联对应 Issue（如 `Closes #12`）。等待 GitHub Actions 的 `build-and-test` 全绿；若期间 `main` 有新提交，先同步最新 `main` 重跑 CI。

---

## 4. 合并与发版约定

- **合入方式**：`CI / build-and-test` 全绿后，默认采用 **Squash and merge** 合入 `main` 并删除特性分支。
- **标准发版流程（`v0.x.y`）**：
  1. 在发版分支 PR 中同步更新以下 4 处版本号（以及必要时的 `README.md` 与 `docs/`），并运行 `npm run verify:versions` 校验一致：
     - `apps/desktop/package.json`
     - `apps/server/package.json`
     - `apps/server/src/update-check.ts`（`APP_VERSION`）
     - `package-lock.json`（`apps/desktop` 与 `apps/server` 对应条目）
  2. 发起 PR 等待 `CI / build-and-test` 全绿后合入 `main`。
  3. 切回本地 `main` 拉取最新提交，在 `main` 上打标签并推送，由 `.github/workflows/release-desktop.yml` 自动构建并发布 Windows / macOS 桌面端安装包：
     ```bash
     git checkout main && git pull origin main
     git tag v0.x.y
     git push origin v0.x.y
     ```
