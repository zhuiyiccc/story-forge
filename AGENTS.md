---
description: Story Forge (墨工坊) 项目专属研发、测试、PR 合入与发版规范（仅作用于本仓库）
---

# Story Forge（墨工坊）Agent 工作规范

本文件位于项目根目录，仅作用于当前仓库及其子目录，每次在本仓库开启会话时会自动注入 Agent 上下文。

## 1. 仓库结构与常用校验命令

- `packages/core`：多角色小说生成引擎、Novel IDE 协作工具、双向文风 Linter、Eval 2.0、状态档案、SQLite FTS5 混合检索、EPUB 3 / DOCX / 网文投稿导出
- `packages/cli`：命令行工具
- `apps/server`：本地 HTTP + SSE 服务（Hono，默认绑定 `127.0.0.1` + 局域网扫码/PIN 配对鉴权）
- `apps/web`：跨端响应式 Web / PWA 小说 IDE 前端（React + Vite + Tailwind v4 + CodeMirror 6）
- `apps/desktop`：Electron 桌面客户端（内置 Server + Web + SHA-512 自动更新校验）
- `scripts/`：发版版本号与 Git Tag 一致性门禁（`verify-versions.mjs`）、0-Token 质量评估脚本（`eval-novel.mjs`）、E2E 前端构建新鲜度守卫（`ensure-web-dist.mjs`）
- `e2e/`：Playwright 端到端 UI 自动化测试（隔离临时书库 + 离线模拟 TTS/Update）

提交前必须在本地完成校验：

```bash
npm run verify:versions # 校验 desktop / server / update-check / lockfile 版本号一致
npm run build           # 全仓 tsc -b、Web 打包（apps/web/dist）与 Desktop 主进程打包
npm test                # Vitest 单元测试与服务端集成测试
npm run test:e2e        # Playwright 端到端 UI 测试（涉及前端/服务端/阅读器改动时必跑）
```

## 2. 严格的 Git 分支与 PR 合入流程（强制生效）

本仓库 `main` 分支已启用严格保护（`enforce_admins: true`、`strict: true`、必需状态检查 `build-and-test`）：**包括管理员在内的任何人都禁止直接 `git push origin main`，也无法在 CI 未通过时合入代码。**

每次改动必须按以下流程执行：

1. **从最新 `main` 切出独立分支**：
   - 使用语义化分支名：`feat/<name>`、`fix/<name>`、`docs/<name>`、`refactor/<name>`、`test/<name>`、`chore/<name>`。
   - 严禁直接在 `main` 上提交并尝试直推。
2. **开发与本地全量自检**：
   - 涉及前端或服务端代码改动时，务必补齐或更新对应的单元测试（Vitest）及 E2E 测试（Playwright）。
   - 确保 `npm run build`、`npm test`、`npm run test:e2e` 全部通过。
3. **推送分支并发起 PR**：
   - 使用 [Conventional Commits](https://www.conventionalcommits.org/) 规范编写 commit message。
   - 推送特性分支至 `origin` 后，使用 `gh pr create` 向 `main` 发起 Pull Request，按模板填写改动说明与验证结果。
4. **等待 CI 全绿后合入**：
   - 必须等待 GitHub Actions `CI / build-and-test`（含全仓构建、Vitest 单测与 Playwright E2E）全部通过。
   - 若 `main` 有新提交导致分支落后，需先更新分支（rebase 或 merge `main`）重新跑绿 CI。
   - CI 通过后采用 **Squash and merge** 合入 `main` 并删除特性分支（如 `gh pr merge --squash --delete-branch`）。

## 3. 版本发布流程（Desktop Release）

当需要发布新版本 `v0.x.y` 时：

1. **在发版 PR 中同步更新版本号与文档**（必须保持全工作区版本号一致）：
   - `package.json`、`packages/core/package.json`、`packages/cli/package.json`、`apps/web/package.json`、`apps/desktop/package.json`、`apps/server/package.json`
   - `apps/server/src/update-check.ts`（`APP_VERSION`）
   - `package-lock.json`（根版本及全部工作区包对应条目）
   - 运行 `node scripts/verify-versions.mjs v0.x.y` 确认全部版本号锚点与目标 Tag 完全一致。
   - 如有重要用户可见能力变化，同步更新 `README.md` 与 `docs/`。
2. **先通过 PR 合入 `main`**：等 `CI / build-and-test` 全绿后将发版 PR 合入 `main`。
3. **在最新 `main` 上打 tag 并推送触发构建**：
   ```bash
   git checkout main && git pull origin main
   git tag v0.x.y
   git push origin v0.x.y
   ```
   推送 `v*` 标签后，`.github/workflows/release-desktop.yml` 会自动构建 Windows / macOS 安装包并发布 GitHub Release。

## 4. 安全与仓库卫生红线

- 严禁提交 `.env`、任何真实 API Key、`novels/` 下的本地小说数据、`test-results/` 或 `playwright-report/`。
- 不要在命令或日志中打印真实密钥内容。
