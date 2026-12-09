# Story Forge (`my_gen_story`)

本地优先、核壳分离（`CLI → 本地 Server + Web/PWA → Electron`）的**中文中长篇小说全自动创作 Agent**，基于 TypeScript + DeepSeek API 构建。

详细设计见：
- [01-research-and-architecture.md](./docs/01-research-and-architecture.md)（总体架构与跨端演进）
- [02-anti-repetition-and-style.md](./docs/02-anti-repetition-and-style.md)（反重复、去啰嗦与保人味双向设计）
- [03-schemas-and-prompts.md](./docs/03-schemas-and-prompts.md)（Zod Schema 与 DeepSeek 前缀缓存规范）

---

## 快速开始

### 1. 配置 DeepSeek API Key

```bash
cp .env.example .env
# 编辑 .env，填入你的 DEEPSEEK_API_KEY
```

### 2. 启动跨端创作与追更工作台（PC / 手机 / iPad 通用 PWA）

```bash
# 编译全部工作区（核心引擎 + 服务端 + Web/PWA 前端）
npm run build

# 一键启动统一服务（默认监听 0.0.0.0:3456）
npm start
```

启动后终端会同时打印：
- 本机访问地址：`http://localhost:3456`
- 同一 Wi-Fi 下手机/平板访问地址：`http://<你的局域网IP>:3456`（浏览器点「添加到主屏幕」即可以 PWA 形态追更阅读、查看每章质检与精修对比、远程启停生成，且任务跑在电脑后台，手机锁屏不断线）。

开发调试模式（前端热更新）：
```bash
npm run server   # 终端 1：启动 API + SSE 服务 (:3456)
npm run dev:web  # 终端 2：启动 Vite 前端 (:5173，自动代理 /api)
```

### 3. 启动 / 打包跨平台桌面客户端（Electron：macOS / Windows / Linux）

桌面客户端内置同一套 HTTP + SSE 引擎宿主，打开桌面应用的同时手机/iPad 仍可通过菜单「工作台 → 复制手机/平板局域网追更地址 (PWA)」连入同步追更：

```bash
npm run build         # 编译 core + server + web + desktop
npm run desktop:dev   # 本地启动 Electron 桌面窗口
npm run desktop:mac   # 打包 macOS (.dmg / .zip)
npm run desktop:win   # 打包 Windows (.exe 安装包)
npm run desktop:linux # 打包 Linux (AppImage)
```

### 4. 多模型混跑 & EPUB 3 电子书导出

- **可视化多模型路由**：打开任意小说 →「设定大纲」→「多模型路由」，支持一键添加 **DeepSeek / 通义千问 Qwen / Kimi / 智谱 GLM / OpenRouter / 本地 Ollama**，并按角色独立分配（例如规划/审校用 `deepseek-reasoner`，正文 Writer 单独切其他模型对比文风）。
- **标准 EPUB 3 电子书**：可在阅读器侧边栏一键下载 `.epub`（兼容 Apple Books / Kindle / 微信读书），或通过命令行：
  ```bash
  npm run cli -- export ./novels/fog-harbor --format epub
  ```

---

## 命令行（CLI）快捷用法

### 初始化一部新小说

```bash
npm run cli -- init \
  --slug fog-harbor \
  --title "雾港暗账" \
  --genre "都市悬疑" \
  --premise "海港调查员陈砚在追查三号泊位失窃箱单时，卷入一场横跨冷链走私与港口保护伞的连环暗账案" \
  --chapters 60 \
  -v
```

> 默认 `architect / critic / auditor` 使用 `deepseek-reasoner`，`outliner / writer / lineEditor / archivist` 使用 `deepseek-chat`；可通过 `--model-fast` / `--model-pro` 或初始化后编辑 `novels/<slug>/novel.config.yaml` 随时调整。

### 3. 自动连续生成（支持断点续跑与预算熔断）

```bash
# 先试跑前 3 章观察文风、去重与角色声线
npm run cli -- run ./novels/fog-harbor --chapters 3 -v

# 若中途网络中断或按 Ctrl+C，精准从失败的原子阶段续跑
npm run cli -- run ./novels/fog-harbor --chapters 5 --resume -v
```

### 4. 查看进度、本地质检、回滚与导出

```bash
# 查看进度、缓存命中率、未回收伏笔与告警
npm run cli -- status ./novels/fog-harbor

# 0 Token 独立运行双向文风检测器（可测项目章节，也可测任意 .md/.txt）
npm run cli -- lint ./novels/fog-harbor --chapter 1

# 安全回滚到第 1 章快照（自动恢复人物/伏笔/时间线账本）
npm run cli -- rollback ./novels/fog-harbor --to 1

# 导出整本 TXT / Markdown
npm run cli -- export ./novels/fog-harbor --format txt
```

---

## 开发与测试

```bash
npm run build   # 编译全部工作区（core / cli / server / web / desktop bundle）
npm test        # 运行 Vitest 单元与全链路 Mock 集成测试
```

---

## 参与贡献与安全反馈

- 欢迎通过 Issue 反馈问题或通过 Pull Request 参与开发，请先阅读 [CONTRIBUTING.md](./CONTRIBUTING.md)。
- 若发现涉及 API 密钥或本地服务安全的漏洞，请遵循 [SECURITY.md](./SECURITY.md) 通过私密安全通告上报。

## 开源协议

本项目基于 [MIT License](./LICENSE) 开源。
