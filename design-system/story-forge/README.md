# Story Forge Design System

本目录存放 Story Forge（墨工坊）的 UI / UX 设计规范（Master + Page Overrides 结构）：

- [MASTER.md](./MASTER.md) — 全局设计总规范（单一真相源）：设计原则、三层 Token（纸白 / 护眼 / 夜间）、中文长文排版、Z-Index 与响应式契约、核心组件规范、WCAG 2.2 AA 无障碍与交付自检表。
- [pages/bookshelf.md](./pages/bookshelf.md) — 书架页覆盖规范。
- [pages/reader-ide.md](./pages/reader-ide.md) — 阅读与写作 IDE 工作台覆盖规范。
- [pages/studio-panels.md](./pages/studio-panels.md) — 自动创作控制台、蓝本大纲、记忆档案与数据可视化覆盖规范。

## 使用方式

在修改或新增任何前端界面（`apps/web`）或桌面壳窗口样式（`apps/desktop`）前：
1. 先阅读 [MASTER.md](./MASTER.md)；
2. 若改动属于上述三大核心工作区之一，再阅读对应 `pages/*.md`（页面规则优先于总规范）；
3. 交付前按 [MASTER.md 第 9 节](./MASTER.md#9-交付前自检清单pre-delivery-checklist) 逐项核对，并遵循仓库根目录 [AGENTS.md](../../AGENTS.md) 跑完构建与测试门禁。
