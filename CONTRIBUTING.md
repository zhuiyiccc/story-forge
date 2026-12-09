# 参与贡献（Contributing to Story Forge）

感谢你对 **Story Forge（墨工坊）** 的兴趣！欢迎通过 Issue 反馈问题、提出创意，或直接通过 Pull Request 参与开发。

---

## 1. 仓库结构（Monorepo）

```text
packages/
  core/      # 核心生成引擎（多角色 Agent、双向文风 Linter、状态账本、EPUB 3 导出）
  cli/       # 命令行工具（init / run / status / lint / rollback / export）
apps/
  server/    # 本地 HTTP + SSE 服务（Hono）
  web/       # 跨端响应式 Web / PWA 前端（React + Vite + Tailwind v4）
  desktop/   # Electron 桌面客户端（内置 Server + Web）
docs/        # 架构、反重复文风策略与 Schema 设计文档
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
```

### 常用开发调试命令

```bash
npm run server        # 启动后端 API + SSE 服务 (:3456)
npm run dev:web       # 启动 Vite 前端热更新 (:5173，自动代理 /api)
npm run desktop:dev   # 启动 Electron 桌面端窗口
```

---

## 3. 提交 PR 的标准流程

1. **先讨论再大改**：如果是较大功能或架构调整，建议先提一个 [Feature Request](../../issues/new/choose) 同步思路，避免重复或方向偏差。
2. **Fork 并新建特性分支**：
   ```bash
   git checkout -b feat/your-feature-name   # 新功能
   # 或
   git checkout -b fix/your-bug-fix         # 问题修复
   ```
   请不要直接在 `main` 分支上开发。
3. **保持改动聚焦**：一个 PR 尽量只解决一个明确的问题或新增一个独立能力；如涉及核心逻辑、文风 Linter 或服务端接口，请同步补充/更新 Vitest 测试。
4. **提交前本地自检**：
   ```bash
   npm run build
   npm test
   ```
   确保本地编译与测试全绿，并且 **不要提交 `.env`、个人 API Key 或 `novels/` 下的本地测试小说**。
5. **Commit 规范**：推荐使用 [Conventional Commits](https://www.conventionalcommits.org/)（例如 `feat:`、`fix:`、`docs:`、`refactor:`、`test:`、`ci:`、`chore:`），方便自动生成 Release Notes。
6. **发起 Pull Request**：按 PR 模板填写改动背景、自测情况（涉及 UI 改动请附前后截图），关联对应 Issue（如 `Closes #12`），等待 CI 通过与维护者 Review。

---

## 4. 合并与发版约定

- PR 经 Review 且 `CI / build-and-test` 全部通过后，默认采用 **Squash and merge** 合入 `main`。
- 维护者会在合适节点更新 `apps/desktop/package.json` 版本号并推送 `v*` 标签，由 GitHub Actions 自动构建并发布 Windows / macOS 桌面端安装包。
